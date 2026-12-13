"""Tests for safe header forwarding, static/browser video detection, DRM guards & extension CORS."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from neon_sync.adapters import (
    AdapterError,
    Aria2Adapter,
    DirectHttpAdapter,
    NM3u8DlReAdapter,
    StreamlinkAdapter,
    UrlContext,
    YtDlpAdapter,
)
from neon_sync.adapters.browser_fallback import (
    classify_sniffed_body,
    classify_sniffed_request,
    is_drm_platform_domain,
    rank_sniffed_candidates,
)
from neon_sync.adapters.direct_http import _extract_html_metadata
from neon_sync.api.app import create_app
from neon_sync.api.branding import brand_job_record
from neon_sync.config import Settings
from neon_sync.models import (
    ContentType,
    DownloadInfo,
    DownloadPlan,
    DownloadRequest,
    DownloadStatus,
    EngineProvenance,
    ErrorCode,
    JobRecord,
    NormalizedMediaOutput,
    ProbeOptions,
    ProbeRequest,
    SourceInfo,
)
from neon_sync.pipeline.router import UrlRouter
from neon_sync.registry import EngineRegistry
from neon_sync.security import (
    has_sensitive_headers,
    redact_sensitive_headers,
    sanitize_request_headers,
    validate_and_canonicalize_url,
)


def test_request_header_sanitization_and_redaction() -> None:
    cleaned = sanitize_request_headers(
        {
            "referer": "https://player.example.com/watch",
            "User-Agent": "Mozilla/5.0 Test",
            "cookie": "sid=secret123",
            "authorization": "Bearer tok_abc",
        },
        strict=True,
    )
    assert cleaned == {
        "Referer": "https://player.example.com/watch",
        "User-Agent": "Mozilla/5.0 Test",
        "Cookie": "sid=secret123",
        "Authorization": "Bearer tok_abc",
    }
    assert has_sensitive_headers(cleaned) is True
    assert redact_sensitive_headers(cleaned) == {
        "Referer": "https://player.example.com/watch",
        "User-Agent": "Mozilla/5.0 Test",
    }

    # Disallowed header rejected in strict mode, dropped in non-strict mode
    with pytest.raises(ValueError, match="not allowed"):
        sanitize_request_headers({"X-Injected": "1"}, strict=True)
    assert sanitize_request_headers({"X-Injected": "1", "Origin": "https://a.example"}, strict=False) == {
        "Origin": "https://a.example"
    }

    # CRLF header injection rejected
    with pytest.raises(ValueError, match="control characters"):
        sanitize_request_headers({"Referer": "https://a.example\r\nX-Evil: 1"}, strict=True)


def test_job_request_and_branding_redact_sensitive_headers() -> None:
    req = DownloadRequest(
        url="https://cdn.example.com/video.m3u8",
        mode="video",
        request_headers={
            "Referer": "https://site.example.com/page",
            "Cookie": "session=supersecret",
            "Authorization": "Bearer topsecret",
        },
    )
    assert req.request_headers["Cookie"] == "session=supersecret"

    branded = brand_job_record(JobRecord(job_id="job_1", url=req.url, request=req))
    assert branded.request.request_headers == {"Referer": "https://site.example.com/page"}
    assert "Cookie" not in branded.request.request_headers
    assert "Authorization" not in branded.request.request_headers

    probe_req = ProbeRequest(
        url="https://cdn.example.com/video.m3u8",
        request_headers={"origin": "https://site.example.com"},
    )
    assert probe_req.request_headers == {"Origin": "https://site.example.com"}


def test_adapters_forward_sanitized_headers_in_argv(tmp_path: Path) -> None:
    settings = Settings(egress_proxy_url="http://127.0.0.1:3128")
    hdrs = {
        "Referer": "https://embed.example.com/",
        "User-Agent": "NeonTest/1.0",
    }

    aria_argv = Aria2Adapter(settings).build_download_argv(
        "https://cdn.example.com/movie.mp4",
        tmp_path,
        "movie.mp4",
        request_headers=hdrs,
    )
    assert "--header=Referer: https://embed.example.com/" in aria_argv
    assert "--header=User-Agent: NeonTest/1.0" in aria_argv

    nm_argv = NM3u8DlReAdapter(settings).build_download_argv(
        "https://cdn.example.com/master.m3u8",
        tmp_path,
        "stream_1",
        request_headers=hdrs,
    )
    assert "-H" in nm_argv
    assert "Referer: https://embed.example.com/" in nm_argv

    yt_probe = YtDlpAdapter(settings).build_probe_argv(
        "https://cdn.example.com/master.m3u8",
        ProbeOptions(request_headers=hdrs),
    )
    assert "--add-headers" in yt_probe
    assert "Referer:https://embed.example.com/" in yt_probe

    plan = DownloadPlan(job_id="j1", output_dir=tmp_path, mode="video", request_headers=hdrs)
    yt_dl = YtDlpAdapter(settings).build_download_argv("https://cdn.example.com/master.m3u8", plan)
    assert "Referer:https://embed.example.com/" in yt_dl

    sl_probe = StreamlinkAdapter(settings).build_probe_argv(
        "https://twitch.tv/example", request_headers=hdrs
    )
    assert "--http-header" in sl_probe
    assert "Referer=https://embed.example.com/" in sl_probe


def test_static_html_discovers_iframe_embeds_and_inline_script_streams() -> None:
    html = """
    <html>
      <head><title>Course Lesson</title></head>
      <body>
        <iframe data-src="https://player.vimeo.com/video/123456789"></iframe>
        <iframe src="https://doubleclick.net/embed/video/ad"></iframe>
        <script id="__NEXT_DATA__" type="application/json">
          {"props":{"stream":"https:\\/\\/cdn.example.com\\/hls\\/master.m3u8?token=abc\\u0026exp=999",
          "mp4":"https://cdn.example.com/fallback/clip.mp4"}}
        </script>
      </body>
    </html>
    """
    parsed = _extract_html_metadata(html, "https://learn.example.com/lesson-1")
    urls = [u for u, _kind in parsed["embedded_media"]]
    assert "https://player.vimeo.com/video/123456789" in urls
    assert "https://cdn.example.com/hls/master.m3u8?token=abc&exp=999" in urls
    assert "https://cdn.example.com/fallback/clip.mp4" in urls
    assert all("doubleclick.net" not in u for u in urls)


def test_browser_sniffer_captures_headers_and_detects_extensionless_streams() -> None:
    cand = classify_sniffed_request(
        "https://cdn.example.com/live/index.m3u8",
        "application/vnd.apple.mpegurl",
        None,
        request_headers={"referer": "https://embed.example.com/", "x-ignored": "nope"},
    )
    assert cand is not None
    assert dict(cand.request_headers) == {"Referer": "https://embed.example.com/"}

    # Extensionless HLS disguised as text/plain
    hls_cand, is_drm = classify_sniffed_body(
        "https://cdn.example.com/api/stream?id=42",
        b"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2500000\n720p.m3u8\n",
        request_headers={"Origin": "https://player.example.com"},
    )
    assert is_drm is False
    assert hls_cand is not None
    assert hls_cand.kind == "hls"
    assert dict(hls_cand.request_headers) == {"Origin": "https://player.example.com"}

    # Extensionless DASH disguised as application/octet-stream
    dash_cand, is_drm = classify_sniffed_body(
        "https://cdn.example.com/api/manifest?id=99",
        b'<?xml version="1.0"?><MPD type="static"><Period></Period></MPD>',
    )
    assert is_drm is False
    assert dash_cand is not None
    assert dash_cand.kind == "dash"

    # DRM manifest detected & rejected cleanly
    drm_cand, is_drm = classify_sniffed_body(
        "https://cdn.example.com/api/protected",
        b"#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI=\"skd://key\"\n",
    )
    assert drm_cand is None
    assert is_drm is True

    # Candidate with captured headers wins tie-break on same URL
    bare = classify_sniffed_request("https://cdn.example.com/live/index.m3u8")
    assert bare is not None
    ranked = rank_sniffed_candidates([bare, cand])
    assert len(ranked) == 1
    assert dict(ranked[0].request_headers) == {"Referer": "https://embed.example.com/"}


@pytest.mark.asyncio
async def test_router_blocks_drm_platforms_and_reranks_handoff_urls() -> None:
    assert is_drm_platform_domain("www.netflix.com") is True
    assert is_drm_platform_domain("primevideo.com") is True
    assert is_drm_platform_domain("youtube.com") is False

    settings = Settings()
    reg = EngineRegistry()
    reg.register_extractor(DirectHttpAdapter(settings))
    reg.register_extractor(YtDlpAdapter(settings))
    router = UrlRouter(reg)

    netflix_ctx = UrlContext(
        validated=validate_and_canonicalize_url("https://www.netflix.com/watch/12345"),
        job_id="job_drm",
    )
    with pytest.raises(AdapterError) as exc_info:
        await router.probe_with_fallback(netflix_ctx, ProbeOptions())
    assert exc_info.value.code == ErrorCode.ERR_DRM_PROTECTED

    # Handoff from static HTML page -> discovered .m3u8 stream should select yt-dlp (not direct-http)
    probe_result = NormalizedMediaOutput(
        job_id="job_handoff",
        original_url="https://blog.example.com/post",
        url="https://blog.example.com/post",
        source=SourceInfo(domain="blog.example.com"),
        content_type=ContentType.VIDEO,
        download=DownloadInfo(status=DownloadStatus.NOT_REQUESTED),
        engine=EngineProvenance(engine_used="direct-http", engine_version="0.1.0"),
    )
    handoff_ctx = UrlContext(
        validated=validate_and_canonicalize_url("https://cdn.example.com/video/master.m3u8"),
        job_id="job_handoff",
        mode="video",
        head_content_type="application/vnd.apple.mpegurl",
    )
    downloader = router.select_downloader(handoff_ctx, probe_result=probe_result)
    assert downloader is not None
    assert downloader.id == "yt-dlp"


def test_loopback_extension_cors_allows_extension_and_blocks_web_origins(tmp_path: Path) -> None:
    settings = Settings(
        api_host="127.0.0.1",
        environment="development",
        storage_dir=tmp_path / "artifacts",
        scratch_dir=tmp_path / "scratch",
        allow_extension_origins=True,
        basic_auth_username=None,
        basic_auth_password=None,
    )
    app = create_app(settings)
    with TestClient(app) as client:
        ext_origin = "chrome-extension://abcdefghijklmnop"
        preflight = client.options(
            "/v1/jobs",
            headers={
                "Origin": ext_origin,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type,authorization",
            },
        )
        assert preflight.status_code == 200
        assert preflight.headers.get("access-control-allow-origin") == ext_origin

        web_resp = client.get("/v1/health", headers={"Origin": "https://evil.example"})
        assert web_resp.status_code == 200
        assert "access-control-allow-origin" not in web_resp.headers
