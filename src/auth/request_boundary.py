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
from typing import Any
from urllib.parse import urlsplit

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
# Underscores are not valid in DNS hostnames but are common on LANs and in
# Docker service names (``fiesta_board``), so they are accepted.
_HOST_LABELS = re.compile(r"[a-z0-9_](?:[a-z0-9_.-]*[a-z0-9_])?\Z", re.ASCII)
_REJECTED_BODY = b'{"detail":"Request address is not allowed."}'

# Raw ASGI types: this module stays framework-free (tests/test_layering_ratchet.py).
Scope = dict[str, Any]
ASGIApp = Callable[..., Any]

Origin = tuple[str, str, int]

_clock: Callable[[], float] = time.monotonic
_reported_modes: set[str] = set()
_check_failed = False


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


def trusted_origins() -> set[Origin]:
    """The listed CORS origins and ``FIESTABOARD_EXTERNAL_URL``, parsed."""
    values = [*configured_origins(), os.environ.get("FIESTABOARD_EXTERNAL_URL", "")]
    return {origin for value in values if (origin := _origin(value.strip())) is not None}


def _allowed_host(value: str) -> str | None:
    """One ``FIESTABOARD_ALLOWED_HOSTS`` entry as a hostname, or ``None`` if it is not one."""
    parsed = _origin(f"http://{value.strip()}")
    return parsed[1] if parsed is not None else None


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
        if (parsed := _allowed_host(value)) is not None:
            known.add(parsed)
    return host in known


def report_discarded_settings() -> None:
    """Log each address-setting entry the policy cannot use (call once, at startup)."""
    for value in os.environ.get("FIESTABOARD_ALLOWED_HOSTS", "").split(","):
        if value.strip() and _allowed_host(value) is None:
            logger.warning(
                "FIESTABOARD_ALLOWED_HOSTS entry %r is ignored: use an exact hostname such as "
                "board.example (no scheme, no path, no wildcards).",
                _shown(value.strip()),
            )
    for value in os.environ.get("FIESTABOARD_CORS_ORIGINS", "").split(","):
        if value.strip() and _origin(value.strip()) is None:
            logger.warning(
                "FIESTABOARD_CORS_ORIGINS entry %r grants nothing under the request-address policy: "
                "use an exact origin such as https://dashboard.example (scheme, host and optional "
                "port; no path, no wildcards).",
                _shown(value.strip()),
            )
    external = os.environ.get("FIESTABOARD_EXTERNAL_URL", "").strip()
    if external and _origin(external) is None:
        logger.warning(
            "FIESTABOARD_EXTERNAL_URL=%r is not used by the request-address policy: it must be "
            "scheme://host[:port] with no path.",
            _shown(external),
        )


@dataclass(frozen=True)
class Rejection:
    """Why ``enforce`` would refuse a request (every check it fails), and what would allow it."""

    status: int
    reason: str
    hint: str
    host: str
    origin: str


def _header_values(scope: Scope, name: bytes) -> list[str]:
    return [v.decode("latin-1") for k, v in scope.get("headers", []) if k.lower() == name]


_CROSS_SITE_HINT = (
    "no setting can allow this, because there is no Origin to match: under enforce, links and embeds "
    "from other sites into the API are refused (the OAuth sign-in return excepted); open FiestaBoard "
    "itself instead"
)


def evaluate(scope: Scope) -> Rejection | None:
    """The policy's verdict on one HTTP or WebSocket request; ``None`` means allowed.

    Every failed check is reported, not just the first, so that following
    the hint in warn mode is enough for enforce to serve the request.
    """
    hosts = _header_values(scope, b"host")
    origins = _header_values(scope, b"origin")
    host_shown = hosts[0] if len(hosts) == 1 else ", ".join(hosts)
    origin_shown = origins[0] if len(origins) == 1 else ", ".join(origins)
    raw_scheme = scope.get("scheme", "http")
    scheme = {"ws": "http", "wss": "https"}.get(raw_scheme, raw_scheme)
    address = _origin(f"{scheme}://{hosts[0]}") if len(hosts) == 1 and "/" not in hosts[0] else None
    allowed = trusted_origins()
    is_get = scope.get("type") == "http" and scope.get("method") == "GET"
    path = scope.get("path", "")

    host_problem: tuple[str, str] | None = None
    host_unknown = False
    if address is None:
        host_problem = (
            "the Host header is missing, repeated or malformed",
            "make sure any reverse proxy forwards the browser's original Host header",
        )
    elif not _trusted_host(address[1], allowed):
        host_unknown = True
        host_problem = (
            "the hostname is not one this hub knows",
            f"set FIESTABOARD_ALLOWED_HOSTS={_shown(address[1])} (comma-separated, exact names), "
            "or set FIESTABOARD_EXTERNAL_URL to the public address",
        )

    origin_problem: tuple[str, str] | None = None
    origin: Origin | None = None
    if origins:
        origin = _origin(origins[0]) if len(origins) == 1 else None
        discovery = is_get and path in {"/discover", "/api/discover"} and origins == [_FIND_ORIGIN]
        if discovery:
            pass
        elif origin is None:
            origin_problem = (
                "the browser Origin is missing a scheme, repeated or malformed",
                "only pages served from a plain http(s) origin can be allowed",
            )
        elif origin not in allowed and origin != address:
            origin_problem = (
                "the browser page's origin is not listed",
                f"add {_shown(origins[0].strip().rstrip('/'))} to FIESTABOARD_CORS_ORIGINS",
            )
    elif any(k.lower() == b"sec-fetch-site" and v == b"cross-site" for k, v in scope.get("headers", [])) and not (
        # The OAuth relay returns by cross-site navigation. Its handler
        # authenticates the signed, single-use state; Host is still checked.
        is_get and path in {"/oauth/callback", "/api/oauth/callback"}
    ):
        origin_problem = ("a cross-site browser request carried no Origin", _CROSS_SITE_HINT)

    problems = [p for p in (host_problem, origin_problem) if p is not None]
    if not problems:
        return None
    if host_unknown and origin_problem and origin is not None and address is not None and origin[1] == address[1]:
        # A TLS-terminating proxy: the hub sees http://board.example while the
        # browser is on https://board.example. One setting allows both.
        hint = (
            f"set FIESTABOARD_EXTERNAL_URL={_shown(origins[0].strip().rstrip('/'))} "
            "(the hub's public address; this one setting allows both the hostname and the origin)"
        )
    else:
        hint = "; and ".join(p[1] for p in problems)
    return Rejection(
        400 if host_problem else 403,
        "; ".join(p[0] for p in problems),
        hint,
        host_shown,
        origin_shown,
    )


def _shown(value: str) -> str:
    """A value truncated for logging. Callers format it with ``%r``, which escapes it."""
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

    Raw ASGI. ``off`` passes everything through; ``warn`` serves what
    ``enforce`` would reject and logs it (rate-limited); ``enforce`` rejects
    it here. If the check itself raises, ``warn`` logs that once and serves
    the request: the default mode must never fail a request.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Callable[..., Any], send: Callable[..., Any]) -> None:
        if scope["type"] not in {"http", "websocket"}:
            await self.app(scope, receive, send)
            return
        mode = policy_mode()
        if mode == "off":
            await self.app(scope, receive, send)
            return
        try:
            rejection = evaluate(scope)
        except Exception:
            if mode == "enforce":
                raise
            _report_check_failure()
            rejection = None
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
        await send(
            {
                "type": "http.response.start",
                "status": rejection.status,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(_REJECTED_BODY)).encode()),
                ],
            }
        )
        await send({"type": "http.response.body", "body": _REJECTED_BODY})


def _report_check_failure() -> None:
    global _check_failed
    if _check_failed:
        return
    _check_failed = True
    logger.exception(
        "Request address policy: the check failed unexpectedly; requests are being served "
        "unchecked (%s=warn). Please report this.",
        POLICY_ENV,
    )
