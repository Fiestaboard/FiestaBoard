"""ASGI middleware that gates the API behind a session cookie.

Activated only when ``FIESTABOARD_AUTH_ENABLED`` is truthy — otherwise it
short-circuits to a no-op so existing local-only installs are unaffected.

Public paths (no auth required):
    * ``/``, ``/health`` and ``/v1/health`` — liveness probes / nginx
      upstream checks / the web UI's pre-session boot gate
    * ``/auth/*`` — login / setup / status itself
    * ``/openapi.json``, ``/docs``, ``/redoc`` — API docs (still useful)
    * ``/internal/openapi.json`` — the full schema, public for the same
      reason ``/openapi.json`` is and because it is exactly what
      ``/openapi.json`` published before the internal surface was hidden.
      Gating it now would be a new restriction dressed up as a refactor.
    * ``/oauth/callback`` — the OAuth relay's return leg, authenticated by
      its signed ``state`` rather than a cookie
    * CORS preflight (``OPTIONS``) requests

Native sign-ins (``fb_tv_`` and ``fb_mob_`` Bearer tokens):
    Issued by ``/auth/device/*`` to the TV and phone apps and checked first,
    in every auth mode. A TV token (scope ``tv_panels``) reaches the panel
    routes only; a phone token (scope ``control``) reaches ``/v1`` and the
    listed control routes. The lists live in ``src/auth/scopes.py``; anything
    else is 403. A phone's tier-2 routes also need a live step-up (H21s,
    ``src/auth/step_up.py``), else ``403 step_up_required``. A revoked or
    expired native token is 401 everywhere.

Bearer-token paths (``/mcp/*`` and ``/v1/*``):
    If an API token is configured (``FIESTABOARD_MCP_TOKEN`` or the value
    stored via Settings), the MCP endpoint requires an
    ``Authorization: Bearer <token>`` header instead of the session
    cookie. This lets external MCP clients (Claude Desktop, Claude Code)
    connect — and lets any script drive ``/v1`` — without needing to
    drive a browser login flow. A 401 from the MCP endpoint includes
    ``WWW-Authenticate: Bearer`` so the client knows to send a pre-shared
    token rather than attempting OAuth. On ``/v1`` a request with no
    Authorization header falls through to the ordinary session-cookie
    check instead, so a token does not lock the browser out.

    That check runs in **every** auth mode, ``disabled`` included — a
    configured token is a credential the operator asked for, not a
    formality that the UI login toggle can switch off. With no token
    configured, nothing changes for anyone.

The AI chat route (``/pages/ai/chat``):
    It runs the same tools as ``/mcp`` on the caller's behalf, so with
    sign-in off and a token configured it is covered by that token too: it
    takes the bearer, a valid session cookie, or a same-origin browser
    request (the web UI's drawer cannot hold the token), and refuses anyone
    else (401 for a wrong bearer, 403 ``chat_requires_api_token`` for none,
    503 when the token store cannot be read). With sign-in on it keeps the
    ordinary session check; with sign-in off and no token the whole API is
    open by the operator's choice, and so is the chat.
"""

from __future__ import annotations

import logging
import sqlite3
from collections.abc import Iterable

from starlette.concurrency import run_in_threadpool
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

from .device_models import AuthFlowError
from .device_service import MOBILE_TOKEN_PREFIX, TV_TOKEN_PREFIX, DeviceService
from .origins import is_portal_origin
from .scopes import CONTROL, TV_PANELS, permits, requires_step_up
from .service import (
    SESSION_COOKIE_NAME,
    _auth_env_override,
    auth_mode,
    configured_mcp_token,
    get_auth_service,
    mcp_token,
    mcp_token_source,
    verify_mcp_bearer,
)
from .session_store import SessionLimit
from .step_up import STEP_UP_REQUIRED_BODY, is_elevated

logger = logging.getLogger(__name__)

# A TV may change only how its own screen presents the board.
_TV_PATCH_FIELDS = frozenset(
    {
        "screen_diagonal_inches",
        "screen_aspect_w",
        "screen_aspect_h",
        "calibration_scale",
        "animations_enabled",
        "render_style",
    }
)

# Native session kind -> (scope, words used in the refusal).
_NATIVE = {"tv": (TV_PANELS, "TV"), "mobile": (CONTROL, "phone")}

# Path prefixes that never require authentication.
_PUBLIC_PREFIXES: tuple = (
    "/auth/",
    "/health",
    "/openapi.json",
    "/internal/openapi.json",
    "/docs",
    "/redoc",
)

# Exact paths that never require authentication.
#
# ``/v1/health`` is here for the same two reasons ``/health`` is, and it is
# the same handler: a container liveness probe has no session to present, and
# the web UI polls it *before* it has one to decide whether the API is up. A
# health endpoint that answers 401 can serve neither purpose, which made the
# whole ``/v1`` surface unusable as the one a consumer is pointed at. Both
# nginx regimes are listed because ``/api`` is stripped from most traffic and
# left intact on some paths — the same double form ``_is_v1_path`` handles.
#
# ``/oauth/callback`` is where the OAuth relay page sends the browser after a
# provider sign-in. It arrives by cross-site navigation, so it cannot rely on
# the session cookie; what authenticates it is the signed, single-use
# ``state`` of a flow that an authenticated user started (src/oauth/state.py).
# Only the callback is public — every other ``/oauth`` route needs a session.
#
# ``/discover`` is how fiestaboard.app/find recognises a board on the
# visitor's network. The person using it has no session on the board yet;
# the response is the version ``/health`` already gives out, plus the
# install's name only when sign-in is off.
_PUBLIC_EXACT: frozenset = frozenset(
    {
        "/",
        "/auth",
        "/health",
        "/v1/health",
        "/api/v1/health",
        "/oauth/callback",
        "/api/oauth/callback",
        "/discover",
    }
)


def _is_public_path(path: str) -> bool:
    if path in _PUBLIC_EXACT:
        return True
    return any(path == prefix.rstrip("/") or path.startswith(prefix) for prefix in _PUBLIC_PREFIXES)


def _is_mcp_path(path: str) -> bool:
    """True for any path that lands on the MCP sub-app.

    The MCP server is mounted at ``/mcp`` inside FastAPI. Behind nginx we
    have two regimes:

    * Most ``/api/*`` traffic is rewritten to drop the prefix, so the
      middleware sees ``/mcp/...`` here.
    * ``/api/mcp/*`` is proxied WITHOUT the rewrite (otherwise Starlette
      can't compute Mount root_path correctly against FastAPI's
      ``root_path="/api"``) — so for that path we see ``/api/mcp/...``.

    Both forms point at the same endpoint and should accept the same
    bearer token.
    """
    return path == "/mcp" or path.startswith(("/mcp/", "/api/mcp/")) or path == "/api/mcp"


def _is_v1_path(path: str) -> bool:
    """True for the consumer-facing ``/v1`` surface.

    The same nginx double-regime as MCP: usually the ``/api`` prefix is
    stripped before we see it, but a path arriving with the prefix intact
    must resolve identically.
    """
    return path == "/v1" or path.startswith(("/v1/", "/api/v1/")) or path == "/api/v1"


def _accepts_bearer(path: str) -> bool:
    """Paths on which an ``Authorization: Bearer`` token is a valid credential.

    Bearer acceptance used to stop at ``/mcp*``, which is the mechanical
    reason a script could not authenticate against the REST API at all: the
    token existed, ``verify_mcp_bearer`` existed, and no HTTP path would take
    it. ``/v1`` is the surface a script is meant to use, so it takes it too.
    """
    return _is_mcp_path(path) or _is_v1_path(path)


def _is_chat_agent_path(path: str) -> bool:
    """The AI chat route, which runs MCP tools for the caller (both nginx regimes)."""
    return path in ("/pages/ai/chat", "/api/pages/ai/chat")


def _is_same_origin_browser(request: Request) -> bool:
    """A browser request from the web portal's own origin.

    The Origin must be the portal's, and fetch metadata, when the browser
    sends it, must agree (a page elsewhere cannot set either).
    """
    site = request.headers.get("sec-fetch-site")
    if site is not None and site != "same-origin":
        return False
    return is_portal_origin(request)


def _chat_token_detail() -> str:
    """What the chat's 403 tells the caller, given what this install can change."""
    signin_pinned_off = _auth_env_override() == "disabled"
    token_pinned = mcp_token_source() == "env"
    fixes = []
    if not signin_pinned_off:
        fixes.append("turn on sign-in")
    if not token_pinned:
        fixes.append("clear the API token in Settings → AI")
    advice = ", or ".join(fixes)
    detail = (
        "AI chat from outside the FiestaBoard web app needs the API token while one is configured. "
        "Send it as a Bearer token"
    )
    detail += f", {advice}." if advice else "."
    if signin_pinned_off:
        detail += " Sign-in is turned off by FIESTABOARD_AUTH_ENABLED."
    if token_pinned:
        detail += " The token is set by FIESTABOARD_MCP_TOKEN."
    return detail


def _bearer_from(request: Request) -> str | None:
    """Pull the token from an ``Authorization: Bearer <token>`` header."""
    header = request.headers.get("authorization", "")
    scheme, _, token = header.partition(" ")
    if scheme.lower() == "bearer" and token:
        return token.strip()
    return None


def _mcp_unauthorized() -> JSONResponse:
    """401 with a plain Bearer challenge.

    The ``WWW-Authenticate: Bearer`` header signals to MCP clients that
    this endpoint takes a pre-shared token, not an OAuth flow. We
    deliberately omit a ``resource_metadata=`` parameter so spec-compliant
    clients don't attempt OAuth 2.1 dynamic client registration here.
    """
    return JSONResponse(
        {"detail": "Not authenticated"},
        status_code=401,
        headers={"WWW-Authenticate": 'Bearer realm="FiestaBoard MCP"'},
    )


class AuthMiddleware(BaseHTTPMiddleware):
    """Enforce a valid session cookie on non-public requests."""

    def __init__(self, app, extra_public_paths: Iterable[str] = ()) -> None:
        super().__init__(app)
        # Allow callers to extend the allow-list (e.g. for embedded board
        # image endpoints that must work without a cookie).
        self._extra_public = tuple(extra_public_paths)

    async def dispatch(self, request: Request, call_next):
        try:
            response = await self._dispatch(request, call_next)
        except AuthFlowError as exc:
            response = JSONResponse({"error": exc.error, "detail": exc.detail}, status_code=exc.status)
            if exc.retry_after:
                response.headers["Retry-After"] = str(exc.retry_after)
        except SessionLimit as exc:
            response = JSONResponse({"error": "session_limit", "detail": str(exc)}, status_code=429)
        except (sqlite3.Error, OSError):
            # Credential storage failures must never become anonymous access.
            response = JSONResponse(
                {
                    "error": "temporarily_unavailable",
                    "detail": "Authentication storage is unavailable. Try again shortly.",
                },
                status_code=503,
            )
        if request.url.path.startswith("/auth/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    async def _dispatch(self, request: Request, call_next):
        mode = await run_in_threadpool(auth_mode)

        # Always allow CORS preflight (browsers never attach credentials
        # to it, so there is nothing to check).
        if request.method == "OPTIONS":
            return await call_next(request)

        path = request.url.path
        supplied = _bearer_from(request)
        if supplied and supplied.startswith((TV_TOKEN_PREFIX, MOBILE_TOKEN_PREFIX)):
            return await self._dispatch_native(request, call_next, supplied)

        # MCP endpoint: a *configured* bearer token is enforced in every
        # auth mode, including "disabled". Auth mode governs the browser
        # login flow; setting FIESTABOARD_MCP_TOKEN (or storing one via
        # Settings) is a separate, deliberate act that must not be undone
        # by opting out of the UI login. Without this, every mutating MCP
        # tool is open to anything that can reach the port.
        #
        # When no token is configured there is nothing to enforce, so we
        # fall through: auth-disabled installs stay open and cookie-auth
        # installs keep using the session cookie.
        if _accepts_bearer(path) and await run_in_threadpool(mcp_token) is not None:
            supplied = _bearer_from(request)
            if supplied is not None:
                if not await run_in_threadpool(verify_mcp_bearer, supplied):
                    return _mcp_unauthorized()
                request.scope["auth_user"] = "mcp-client" if _is_mcp_path(path) else "api-token"
                return await call_next(request)
            # A bearer path with no Authorization header. On /mcp that is a
            # challenge — Claude/etc. will never have a cookie, and a 401
            # with WWW-Authenticate is exactly the signal such a client
            # needs. On /v1 it falls through to the ordinary cookie check
            # instead, because the browser is a legitimate v1 caller once
            # the web UI migrates onto it (Wave 2), and refusing a valid
            # session there would be a regression the token merely enables.
            if _is_mcp_path(path):
                return _mcp_unauthorized()

        if mode == "disabled" and _is_chat_agent_path(path):
            response = await self._chat_token_gate(request)
            if response is not None:
                return response
            return await call_next(request)

        if mode == "disabled":
            return await call_next(request)

        if _is_public_path(path):
            return await call_next(request)
        for extra in self._extra_public:
            if path == extra or path.startswith(extra.rstrip("/") + "/"):
                return await call_next(request)

        svc = await run_in_threadpool(get_auth_service)

        # If no user has been provisioned, every protected endpoint should
        # nudge the client toward /auth/setup rather than silently 401ing.
        # ``first_run`` distinguishes "we haven't asked the admin yet" from
        # "the admin has explicitly enabled auth but not finished setup".
        if not await run_in_threadpool(svc.has_user):
            return JSONResponse(
                {
                    "detail": "Setup required",
                    "setup_required": True,
                    "first_run": mode == "undecided",
                },
                status_code=409,
            )

        cookie = request.cookies.get(SESSION_COOKIE_NAME)
        username = await run_in_threadpool(svc.verify_session, cookie) if cookie else None
        if not username:
            return JSONResponse(
                {"detail": "Not authenticated"},
                status_code=401,
            )

        # Stash the authenticated user on the request scope for downstream
        # handlers that want to know who's calling.
        request.scope["auth_user"] = username
        return await call_next(request)

    async def _chat_token_gate(self, request: Request) -> JSONResponse | None:
        """The AI chat with sign-in off: a refusal, or ``None`` to let it through.

        With a token configured the chat reaches the tool surface the token
        protects, so it takes the token, or a session that is still valid,
        as /mcp does. The web UI's own drawer cannot send the token, so a
        same-origin browser request is let through too: that keeps the
        chat closed to other sites' pages, not to a script that sets its own
        Origin, which on such an install could call the open REST API anyway.
        Every approval and tool rule still applies inside the chat.
        """
        try:
            token = await run_in_threadpool(configured_mcp_token)
        except Exception:
            # Cannot tell whether a token is set: stay shut.
            logger.exception("AI chat: the API token store is unreadable")
            return JSONResponse(
                {
                    "error": "temporarily_unavailable",
                    "detail": "Authentication storage is unavailable. Try again shortly.",
                },
                status_code=503,
            )
        if token is None:
            return None
        supplied = _bearer_from(request)
        if supplied is not None:
            if not await run_in_threadpool(verify_mcp_bearer, supplied):
                return _mcp_unauthorized()
            # Its own kind: an account may be called "api-token" too.
            request.scope["auth_kind"] = "token"
            request.scope["auth_user"] = "api-token"
            return None
        cookie = request.cookies.get(SESSION_COOKIE_NAME)
        svc = await run_in_threadpool(get_auth_service)
        username = await run_in_threadpool(svc.verify_session, cookie) if cookie else None
        if username:
            request.scope["auth_user"] = username
            return None
        if _is_same_origin_browser(request):
            return None
        # 403, not 401: with sign-in off the web UI's 401 handler would send
        # the browser to /login, which bounces straight back.
        return JSONResponse({"error": "chat_requires_api_token", "detail": _chat_token_detail()}, status_code=403)

    async def _dispatch_native(self, request: Request, call_next, token: str):
        """A TV or phone Bearer. Checked in every auth mode, before any public path.

        Such a token is never anonymous: an expired or revoked one is a 401 even
        on a public path, and a valid one reaches only its scope's routes
        (src/auth/scopes.py), whatever cookie comes with it.
        """
        path, method = request.url.path, request.method
        svc = await run_in_threadpool(get_auth_service)
        session = await run_in_threadpool(DeviceService(svc).authenticate_native, token)
        if session is None:
            device = "phone" if token.startswith(MOBILE_TOKEN_PREFIX) else "TV"
            return JSONResponse(
                {"error": "unauthorized", "detail": f"This {device} sign-in expired or was revoked."}, status_code=401
            )
        scope, device = _NATIVE[session.kind]
        if not permits(scope, method, path):
            return JSONResponse(
                {"error": "forbidden", "detail": f"This {device} sign-in does not permit that operation."},
                status_code=403,
            )
        if requires_step_up(scope, method, path) and not await run_in_threadpool(is_elevated, svc, session.id):
            return JSONResponse(dict(STEP_UP_REQUIRED_BODY), status_code=403)
        if scope == TV_PANELS and method == "PATCH":
            try:
                body = await request.json()
            except (ValueError, UnicodeDecodeError):
                return JSONResponse({"detail": "Invalid JSON"}, status_code=400)
            if not isinstance(body, dict) or not body or not set(body).issubset(_TV_PATCH_FIELDS):
                return JSONResponse(
                    {"error": "forbidden", "detail": "This TV can only update screen presentation settings."},
                    status_code=403,
                )
        request.scope["auth_kind"] = session.kind
        request.scope["auth_scope"] = scope
        request.scope["auth_user"] = session.username
        request.scope["auth_session_id"] = session.id
        return await call_next(request)
