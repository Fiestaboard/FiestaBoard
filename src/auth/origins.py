"""Strict origin parsing for browser approval and session management."""

import os
from typing import Any
from urllib.parse import urlsplit


def normalized_origin(value: str) -> tuple[str, str, int] | None:
    try:
        parsed = urlsplit(value)
        if (
            parsed.scheme not in ("http", "https")
            or not parsed.hostname
            or parsed.username
            or parsed.password
            or parsed.path not in ("", "/")
            or parsed.query
            or parsed.fragment
        ):
            return None
        return parsed.scheme, parsed.hostname.lower(), parsed.port or (443 if parsed.scheme == "https" else 80)
    except ValueError:
        return None


def portal_origins(request: Any) -> set[tuple[str, str, int]]:
    """The origins the web portal is served from, for *request*.

    ``request.url`` uses the ASGI scheme set by Uvicorn's trusted proxy
    handling; arbitrary ``X-Forwarded-*`` headers are never read here.
    Explicit operator CORS origins support an upstream TLS terminator
    without guessing its authority.
    """
    expected = normalized_origin(f"{request.url.scheme}://{request.url.netloc}")
    allowed = {expected} if expected else set()
    allowed.update(
        filter(None, (normalized_origin(x.strip()) for x in os.environ.get("FIESTABOARD_CORS_ORIGINS", "").split(",")))
    )
    # FIESTABOARD_EXTERNAL_URL is the operator's public origin behind a TLS
    # terminator; the request-address policy trusts it for the same reason.
    from .request_boundary import trusted_origins  # lazy: avoids an import cycle

    allowed.update(trusted_origins())
    return allowed


def is_portal_origin(request: Any) -> bool:
    """True when *request* says it comes from the web portal's own origin."""
    supplied = normalized_origin(request.headers.get("origin", ""))
    return bool(supplied) and supplied in portal_origins(request)
