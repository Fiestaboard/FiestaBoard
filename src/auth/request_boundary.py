"""Shared request-address policy for browser, REST and MCP traffic.

One policy runs before every API handler and mounted transport (MCP, the
service API): the request's ``Host`` must be an address this hub answers to,
and a browser ``Origin`` must be this hub's own or one the operator listed.

``FIESTABOARD_REQUEST_ADDRESS_POLICY`` gates it, so an upgrade cannot lock out
an install whose proxy or custom hostname was never declared:

* ``off``: no check at all.
* ``warn`` (the default): a request that ``enforce`` would reject is still
  served, and logged once per address per :data:`WARN_WINDOW_SECONDS` with the
  setting that would allow it. :class:`WarningLimiter` caps how many addresses
  it remembers, so a caller cycling ``Host`` values cannot flood the log or
  grow memory.
* ``enforce``: such requests are rejected (400 for the host, 403 for the
  origin) before any handler runs.
"""

from __future__ import annotations

import ipaddress
import logging
import os
import re
import socket
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import urlsplit

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

logger = logging.getLogger(__name__)

POLICY_ENV = "FIESTABOARD_REQUEST_ADDRESS_POLICY"
MODES = ("off", "warn", "enforce")
DEFAULT_MODE = "warn"

#: How long one address stays quiet in warn mode after it was logged.
WARN_WINDOW_SECONDS = 3600.0
#: How many distinct addresses warn mode remembers within a window.
WARN_MAX_ADDRESSES = 256
#: Longest header value repeated in a log line.
_SHOWN_LIMIT = 120

_FIND_ORIGIN = "https://fiestaboard.app"
_HOST_LABELS = re.compile(r"[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\Z", re.ASCII)

Origin = tuple[str, str, int]

_clock: Callable[[], float] = time.monotonic
_reported_modes: set[str] = set()


def policy_mode() -> str:
    """The configured mode; an unknown value means ``warn`` (logged once per value)."""
    raw = os.environ.get(POLICY_ENV, "")
    mode = raw.strip().lower() or DEFAULT_MODE
    if mode in MODES:
        return mode
    if raw not in _reported_modes and len(_reported_modes) < 16:
        _reported_modes.add(raw)
        logger.warning("%s=%r is not one of off, warn, enforce; using %s.", POLICY_ENV, _shown(raw), DEFAULT_MODE)
    return DEFAULT_MODE


def _origin(value: str) -> Origin | None:
    """Parse an exact HTTP origin, never a URL containing credentials or a path."""
    if not value or any(c.isspace() or ord(c) < 32 for c in value):
        return None
    try:
        parsed = urlsplit(value)
        host = parsed.hostname
        if (
            parsed.scheme not in {"http", "https"}
            or not host
            or parsed.username is not None
            or parsed.password is not None
            or parsed.path not in {"", "/"}
            or parsed.query
            or parsed.fragment
            or "\\" in value
            or "?" in value
            or "#" in value
            or parsed.netloc.endswith(":")
            or "%" in host
        ):
            return None
        port = parsed.port
        if port == 0:
            return None
        host = host.lower()
        try:
            ipaddress.ip_address(host)
        except ValueError:
            if not _HOST_LABELS.fullmatch(host) or ".." in host:
                return None
        return parsed.scheme, host, port if port is not None else (443 if parsed.scheme == "https" else 80)
    except ValueError:
        return None


def configured_origins() -> list[str]:
    """Only exact, valid origins grant cross-origin browser access."""
    return [
        value.strip().rstrip("/")
        for value in os.environ.get("FIESTABOARD_CORS_ORIGINS", "").split(",")
        if _origin(value.strip()) is not None
    ]


def _trusted_origins() -> set[Origin]:
    values = [*configured_origins(), os.environ.get("FIESTABOARD_EXTERNAL_URL", "")]
    return {origin for value in values if (origin := _origin(value.strip())) is not None}


def _trusted_host(host: str, origins: set[Origin]) -> bool:
    # IP literals do not depend on DNS. Never resolve an untrusted hostname
    # to decide whether to trust it: that would accept a changed DNS answer.
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        pass
    mdns = os.environ.get("MDNS_HOSTNAME", "fiestaboard").strip().lower().removesuffix(".local")
    known = {
        "localhost",
        "fiestaboard",
        "fiestaboard.local",
        "fiestapi",
        "fiestapi.local",
        socket.gethostname().lower(),
    }
    known.update({mdns, f"{mdns}.local"})
    known.update(origin[1] for origin in origins)
    for value in os.environ.get("FIESTABOARD_ALLOWED_HOSTS", "").split(","):
        parsed = _origin(f"http://{value.strip()}")
        if parsed is not None:
            known.add(parsed[1])
    return host in known


@dataclass(frozen=True)
class Rejection:
    """Why ``enforce`` would refuse a request, and what would allow it."""

    status: int
    reason: str
    hint: str
    host: str
    origin: str


def _header_values(scope, name: bytes) -> list[str]:
    return [v.decode("latin-1") for k, v in scope["headers"] if k.lower() == name]


def evaluate(scope) -> Rejection | None:
    """The policy's verdict on one HTTP or WebSocket request; ``None`` means allowed."""
    hosts = _header_values(scope, b"host")
    origins = _header_values(scope, b"origin")
    host_shown = hosts[0] if len(hosts) == 1 else ", ".join(hosts)
    origin_shown = origins[0] if len(origins) == 1 else ", ".join(origins)
    scheme = {"ws": "http", "wss": "https"}.get(scope["scheme"], scope["scheme"])
    address = _origin(f"{scheme}://{hosts[0]}") if len(hosts) == 1 and "/" not in hosts[0] else None
    allowed = _trusted_origins()

    def reject(status: int, reason: str, hint: str) -> Rejection:
        return Rejection(status, reason, hint, host_shown, origin_shown)

    if address is None:
        return reject(
            400,
            "the Host header is missing, repeated or malformed",
            "make sure any reverse proxy forwards the browser's original Host header",
        )
    if not _trusted_host(address[1], allowed):
        return reject(
            400,
            "the hostname is not one this hub knows",
            f"set FIESTABOARD_ALLOWED_HOSTS={_shown(address[1])} (comma-separated, exact names), "
            "or set FIESTABOARD_EXTERNAL_URL to the public address",
        )
    if origins:
        origin = _origin(origins[0]) if len(origins) == 1 else None
        discovery = (
            scope["type"] == "http"
            and scope["method"] == "GET"
            and scope["path"] in {"/discover", "/api/discover"}
            and origins == [_FIND_ORIGIN]
        )
        if discovery:
            return None
        if origin is None:
            return reject(
                403,
                "the browser Origin is missing a scheme, repeated or malformed",
                "only pages served from a plain http(s) origin can be allowed",
            )
        if origin not in allowed | {address}:
            return reject(
                403,
                "the browser page's origin is not listed",
                f"add {_shown(origins[0].strip().rstrip('/'))} to FIESTABOARD_CORS_ORIGINS",
            )
        return None
    if any(k.lower() == b"sec-fetch-site" and v == b"cross-site" for k, v in scope["headers"]):
        # The OAuth relay returns by cross-site navigation. Its handler
        # authenticates the signed, single-use state; Host is still checked.
        callback = (
            scope["type"] == "http"
            and scope["method"] == "GET"
            and scope["path"] in {"/oauth/callback", "/api/oauth/callback"}
        )
        if not callback:
            return reject(
                403,
                "a cross-site browser request carried no Origin",
                "serve the calling page from an origin listed in FIESTABOARD_CORS_ORIGINS",
            )
    return None


def _shown(value: str) -> str:
    """A header value safe to log: escaped by ``repr`` and truncated."""
    if len(value) > _SHOWN_LIMIT:
        value = value[:_SHOWN_LIMIT] + "..."
    return value


class WarningLimiter:
    """Admit one log line per address per window, remembering a bounded number of addresses.

    When the table is full of addresses still inside their window, a new
    address is not remembered or logged; a single "suppressed" notice is
    admitted per window instead.
    """

    def __init__(self, window: float = WARN_WINDOW_SECONDS, capacity: int = WARN_MAX_ADDRESSES) -> None:
        self.window = window
        self.capacity = capacity
        self._seen: dict[tuple[str, str, str], float] = {}
        self._overflow_at: float | None = None
        self._lock = threading.Lock()

    def admit(self, key: tuple[str, str, str], now: float) -> str | None:
        """``"log"``, ``"overflow"`` (log the suppression notice) or ``None`` (stay quiet)."""
        with self._lock:
            last = self._seen.get(key)
            if last is not None:
                if now - last < self.window:
                    return None
                self._seen[key] = now
                return "log"
            if len(self._seen) >= self.capacity:
                self._seen = {k: t for k, t in self._seen.items() if now - t < self.window}
            if len(self._seen) >= self.capacity:
                if self._overflow_at is None or now - self._overflow_at >= self.window:
                    self._overflow_at = now
                    return "overflow"
                return None
            self._seen[key] = now
            return "log"


_warnings = WarningLimiter()


def warn(rejection: Rejection) -> None:
    """Log a request ``warn`` mode served but ``enforce`` would reject, rate-limited."""
    key = (rejection.reason, rejection.host[:_SHOWN_LIMIT], rejection.origin[:_SHOWN_LIMIT])
    verdict = _warnings.admit(key, _clock())
    if verdict == "log":
        logger.warning(
            "Request address policy: served a request from Host %r%s that %s=enforce would reject (%s). "
            "To allow it, %s. To reject requests like this, set %s=enforce; to stop these checks, set it to off. "
            "This address is not logged again for %d minutes.",
            _shown(rejection.host),
            f" with Origin {_shown(rejection.origin)!r}" if rejection.origin else "",
            POLICY_ENV,
            rejection.reason,
            rejection.hint,
            POLICY_ENV,
            int(_warnings.window // 60),
        )
    elif verdict == "overflow":
        logger.warning(
            "Request address policy: more than %d different addresses would be rejected under %s=enforce; "
            "further warnings are suppressed for %d minutes. Requests are still being served.",
            _warnings.capacity,
            POLICY_ENV,
            int(_warnings.window // 60),
        )


class RequestBoundaryMiddleware:
    """Apply the request-address policy before any API handler or mounted transport.

    ``off`` passes everything through; ``warn`` serves what ``enforce`` would
    reject and logs it (rate-limited); ``enforce`` rejects it here.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] not in {"http", "websocket"}:
            await self.app(scope, receive, send)
            return
        mode = policy_mode()
        rejection = None if mode == "off" else evaluate(scope)
        if rejection is None:
            await self.app(scope, receive, send)
            return
        if mode == "warn":
            warn(rejection)
            await self.app(scope, receive, send)
            return
        if scope["type"] == "websocket":
            await send({"type": "websocket.close", "code": 1008})
            return
        response = JSONResponse({"detail": "Request address is not allowed."}, status_code=rejection.status)
        await response(scope, receive, send)
