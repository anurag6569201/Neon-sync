"""Safe HTTP request header sanitization and sensitive-header redaction."""

from __future__ import annotations

from collections.abc import Mapping

ALLOWED_REQUEST_HEADERS: dict[str, str] = {
    "referer": "Referer",
    "origin": "Origin",
    "user-agent": "User-Agent",
    "accept": "Accept",
    "accept-language": "Accept-Language",
    "cookie": "Cookie",
    "authorization": "Authorization",
}

SENSITIVE_REQUEST_HEADERS: frozenset[str] = frozenset({"Cookie", "Authorization"})

MAX_REQUEST_HEADERS = 8
MAX_HEADER_VALUE_LENGTH = 4096


def sanitize_request_headers(
    raw: Mapping[str, str] | None,
    *,
    strict: bool = True,
) -> dict[str, str]:
    """Validate and normalize optional upstream HTTP headers against an allowlist.

    Blocks CRLF / NUL control characters to prevent HTTP header injection and CLI argument
    smuggling when forwarded to httpx, yt-dlp, N_m3u8DL-RE, aria2c, or streamlink.
    """
    if not raw:
        return {}
    if len(raw) > MAX_REQUEST_HEADERS:
        if strict:
            raise ValueError(f"At most {MAX_REQUEST_HEADERS} custom request headers are allowed.")
        items = list(raw.items())[:MAX_REQUEST_HEADERS]
    else:
        items = list(raw.items())

    cleaned: dict[str, str] = {}
    for raw_key, raw_val in items:
        key_norm = str(raw_key).strip().lower()
        canonical = ALLOWED_REQUEST_HEADERS.get(key_norm)
        if canonical is None:
            if strict:
                raise ValueError(
                    f"Header '{raw_key}' is not allowed. Allowed headers: "
                    f"{', '.join(ALLOWED_REQUEST_HEADERS.values())}."
                )
            continue

        val = str(raw_val).strip()
        if not val:
            continue
        if len(val) > MAX_HEADER_VALUE_LENGTH:
            if strict:
                raise ValueError(
                    f"Header '{canonical}' exceeds maximum length ({MAX_HEADER_VALUE_LENGTH} chars)."
                )
            continue
        if any(ord(ch) < 32 or ord(ch) == 127 for ch in val):
            if strict:
                raise ValueError(f"Header '{canonical}' contains forbidden control characters.")
            continue

        cleaned[canonical] = val

    return cleaned


def has_sensitive_headers(headers: Mapping[str, str] | None) -> bool:
    """Return True if headers contain session credentials that must not be cached or persisted."""
    if not headers:
        return False
    return any(k.strip().lower() in {"cookie", "authorization"} for k in headers)


def redact_sensitive_headers(headers: Mapping[str, str] | None) -> dict[str, str]:
    """Return a copy of headers with Cookie and Authorization stripped."""
    if not headers:
        return {}
    return {
        k: v
        for k, v in headers.items()
        if k.strip().lower() not in {"cookie", "authorization"}
    }
