"""Personal deployment must reject unauthenticated traffic before routing."""

import base64

import httpx
import pytest

from neon_sync.api import create_app
from neon_sync.config import Settings


@pytest.mark.asyncio
async def test_basic_auth_protects_ui_api_and_static_assets(tmp_path):
    password = "a-unique-password-longer-than-24-characters"
    app = create_app(Settings(
        _env_file=None,
        storage_dir=tmp_path / "artifacts",
        job_db_path=None,
        basic_auth_username="neon",
        basic_auth_password=password,
    ))
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        for path in ("/", "/v1/capabilities", "/static/app.js"):
            response = await client.get(path)
            assert response.status_code == 401
            assert response.headers["www-authenticate"].startswith("Basic ")
            assert response.headers["cache-control"] == "no-store"

        assert (await client.get("/", headers={"Authorization": "Basic invalid!"})).status_code == 401
        wrong = base64.b64encode(b"neon:wrong-password").decode()
        assert (await client.get("/", headers={"Authorization": f"Basic {wrong}"})).status_code == 401

        credential = base64.b64encode(f"neon:{password}".encode()).decode()
        assert (await client.get("/", headers={"Authorization": f"Basic {credential}"})).status_code == 200
        assert (await client.get("/static/app.js", headers={"Authorization": f"Basic {credential}"})).status_code == 200
        assert (await client.get("/v1/health")).status_code == 200


def test_basic_auth_rejects_incomplete_or_weak_configuration(tmp_path):
    for username, password in (("neon", None), (None, "x" * 32), ("neon", "short"), ("no:neon", "x" * 32)):
        with pytest.raises(ValueError, match="Basic auth|Both basic auth"):
            create_app(Settings(
                _env_file=None,
                storage_dir=tmp_path / "artifacts",
                job_db_path=None,
                basic_auth_username=username,
                basic_auth_password=password,
            ))


@pytest.mark.asyncio
async def test_lite_profile_disables_live_routes_and_reports_limit(tmp_path):
    app = create_app(Settings(
        _env_file=None,
        storage_dir=tmp_path / "artifacts",
        job_db_path=None,
        enable_stream_routes=False,
        max_job_bytes=20 * 1024 * 1024,
    ))
    assert not any(getattr(route, "path", "").startswith("/v1/stream/") for route in app.routes)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        response = await client.get("/v1/capabilities")
    assert response.status_code == 200
    data = response.json()
    assert data["limits"]["max_file_bytes"] == 20 * 1024 * 1024
    assert data["limits"]["live_streaming"] is False
    assert next(c for c in data["capabilities"] if c["id"] == "neon-adaptive-streams")["status"] == "standby"
