"""Security foundation: SSRF protection, safe egress proxy, subprocess & file guards."""

from .egress_proxy import ProxyDeniedError, SafeEgressProxy
from .file_guard import (
    DiskQuotaError,
    FileValidationError,
    build_content_disposition,
    check_free_disk_floor,
    detect_magic_mime,
    ensure_safe_path,
    sanitize_filename,
)
from .headers import (
    ALLOWED_REQUEST_HEADERS,
    SENSITIVE_REQUEST_HEADERS,
    has_sensitive_headers,
    redact_sensitive_headers,
    sanitize_request_headers,
)
from .subprocess_guard import (
    CancellationToken,
    SubprocessCancelledError,
    SubprocessResult,
    SubprocessTimeoutError,
    find_binary,
    run_safe_subprocess,
)
from .url_validator import (
    UrlValidationError,
    ValidatedUrl,
    is_public_ip,
    validate_and_canonicalize_url,
)

__all__ = [
    "ALLOWED_REQUEST_HEADERS",
    "SENSITIVE_REQUEST_HEADERS",
    "CancellationToken",
    "DiskQuotaError",
    "FileValidationError",
    "ProxyDeniedError",
    "SafeEgressProxy",
    "SubprocessCancelledError",
    "SubprocessResult",
    "SubprocessTimeoutError",
    "UrlValidationError",
    "ValidatedUrl",
    "build_content_disposition",
    "check_free_disk_floor",
    "detect_magic_mime",
    "ensure_safe_path",
    "find_binary",
    "has_sensitive_headers",
    "is_public_ip",
    "redact_sensitive_headers",
    "run_safe_subprocess",
    "sanitize_filename",
    "sanitize_request_headers",
    "validate_and_canonicalize_url",
]
