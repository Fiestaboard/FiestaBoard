"""FastAPI router exposing the ``/auth/*`` endpoints."""

from __future__ import annotations

import logging
import os
import secrets
import threading
import time
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

from src.api_errors import errors

from .device_models import AuthFlowError, TVSignInCapability
from .device_service import DeviceService
from .middleware import _bearer_from
from .service import (
    SESSION_COOKIE_NAME,
    AlreadySetup,
    InvalidCredentials,
    SetupRequired,
    _auth_env_override,
    _remember_me_ttl_seconds,
    auth_mode,
    generate_mcp_token,
    get_auth_service,
    mcp_token_source,
    verify_mcp_bearer,
)
from .session_store import USER_AGENT_LIMIT, printable

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["auth"])


# --- Models ----------------------------------------------------------------


class StatusResponse(BaseModel):
    enabled: bool
    setup_required: bool
    authenticated: bool
    username: str | None = None
    # Tri-state mode + ``first_run`` so the UI can show the opt-in /
    # opt-out picker on a brand-new install. ``first_run`` is true iff
    # the admin hasn't recorded a preference and the env var is unset.
    mode: str = "disabled"
    first_run: bool = False
    session_management_supported: bool = True
    auth_kind: str | None = None
    tv_sign_in: TVSignInCapability


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=1, max_length=1024)
    # "Keep me logged in". When true the session is persisted across browser
    # restarts (long-lived cookie); when false a session cookie is issued that
    # the browser drops on close. Defaults to false for API clients.
    remember_me: bool = False


class SetupRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=8, max_length=1024)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=1024)
    new_password: str = Field(..., min_length=8, max_length=1024)


class ChangeUsernameRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=1024)
    new_username: str = Field(..., min_length=1, max_length=64)


class DisableAuthRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=1024)


class PreferenceRequest(BaseModel):
    # ``True`` -> persist "enabled" (admin must then call /setup).
    # ``False`` -> persist "disabled" (auth becomes a no-op).
    enabled: bool


class SimpleResponse(BaseModel):
    status: str
    username: str | None = None


class McpTokenStatusResponse(BaseModel):
    # Whether the MCP endpoint will accept *any* bearer token right now.
    configured: bool
    # ``"env"``  -> ``FIESTABOARD_MCP_TOKEN`` is set; the UI must show
    #               "managed by ops" and hide rotate/clear controls.
    # ``"stored"`` -> token lives in ``auth.json`` and is UI-managed.
    # ``"none"`` -> nothing configured; ``/mcp`` still requires the
    #               session cookie (legacy behaviour).
    source: str


class McpTokenRotateResponse(BaseModel):
    # Returned ONCE on rotation. The plaintext token is never readable
    # again after this response — the client must show it to the user
    # immediately. The server stores it verbatim (auth.json is 0600) so
    # ``verify_mcp_bearer`` can constant-time-compare future requests.
    token: str


# --- Cookie helpers --------------------------------------------------------


def _is_secure_request(request: Request) -> bool:
    """Decide whether to set the ``Secure`` cookie flag.

    We trust the ``X-Forwarded-Proto`` header set by nginx, falling back to
    the request scheme. Setting Secure on an http connection would prevent
    the cookie from ever being sent back, breaking pure-local installs.
    """
    fwd = request.headers.get("x-forwarded-proto", "").lower()
    if fwd == "https":
        return True
    return request.url.scheme == "https"


def _set_session_cookie(response: Response, request: Request, token: str, *, persistent: bool = True) -> None:
    """Write the session cookie.

    When *persistent* is true the cookie gets a ``Max-Age`` (the "Keep me
    logged in" window) so it survives browser restarts. When false we omit
    ``Max-Age``/``Expires`` entirely, yielding a session cookie that the
    browser discards when it closes. The token's own ``expires_at`` still caps
    the server-side lifetime in either case.
    """
    agent = request.headers.get("user-agent", "")
    browser = "Mozilla/" in agent
    get_auth_service().sessions.update_metadata(
        token,
        device_name=printable(agent, USER_AGENT_LIMIT) if browser else "Legacy client (may retain your password)",
        kind="browser" if browser else "legacy",
    )
    response.headers["Cache-Control"] = "no-store"
    max_age = _remember_me_ttl_seconds() if persistent else None
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        httponly=True,
        secure=_is_secure_request(request),
        samesite="lax",
        path="/",
        max_age=max_age,
    )


def _clear_session_cookie(response: Response) -> None:
    response.delete_cookie(SESSION_COOKIE_NAME, path="/")


# --- Brute-force throttle --------------------------------------------------

# Tiny in-memory throttle. Not a substitute for a real WAF / fail2ban, but
# stops casual password-guessing without adding any infrastructure. Keyed
# on the remote client address.
_FAILED_ATTEMPTS: dict = {}
_LOCKOUT_THRESHOLD = 10
_LOCKOUT_WINDOW_SECONDS = 60
_ATTEMPTS_LOCK = threading.Lock()


def _client_ip(request: Request) -> str:
    # Uvicorn resolves forwarded addresses only from configured trusted peers.
    # Reading the raw X-Forwarded-For header would let callers evade lockout.
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def _check_lockout(ip: str) -> float:
    """Reserve one sign-in attempt for ``ip``, or answer 429 if the window is full.

    The check and the reservation happen together under one lock, *before*
    the slow password hash. Checking first and recording the failure after
    the hash let concurrent wrong passwords all pass the check while the count
    was still zero (QA C5: 48 of 60 reached the hash against a limit of 10).

    The reservation counts as a failed attempt. A caller whose attempt
    succeeds calls :func:`_clear_failures`; one whose request turned out not
    to be a credential attempt at all calls :func:`_release_attempt` with the
    returned stamp.
    """
    now = time.time()
    with _ATTEMPTS_LOCK:
        attempts = [t for t in _FAILED_ATTEMPTS.get(ip, []) if now - t < _LOCKOUT_WINDOW_SECONDS]
        if len(attempts) >= _LOCKOUT_THRESHOLD:
            _FAILED_ATTEMPTS[ip] = attempts
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many failed login attempts. Try again later.",
                headers={"Retry-After": "60"},
            )
        attempts.append(now)
        _FAILED_ATTEMPTS[ip] = attempts
    return now


def _release_attempt(ip: str, stamp: float) -> None:
    """Give back a reservation from :func:`_check_lockout` that was not a failed attempt."""
    with _ATTEMPTS_LOCK:
        attempts = _FAILED_ATTEMPTS.get(ip)
        if attempts and stamp in attempts:
            attempts.remove(stamp)


def _clear_failures(ip: str) -> None:
    with _ATTEMPTS_LOCK:
        _FAILED_ATTEMPTS.pop(ip, None)


# --- Stored-MCP-token possession gate --------------------------------------


def _bearer_token(request: Request) -> str | None:
    """Return the token from an ``Authorization: Bearer <token>`` header, else None."""
    header = request.headers.get("authorization", "")
    scheme, _, value = header.partition(" ")
    if scheme.lower() == "bearer" and value.strip():
        return value.strip()
    return None


def _guard_stored_mcp_token(request: Request, svc) -> None:
    """Refuse to adopt an unclaimed install while a stored MCP token exists.

    On a login-disabled install, provisioning the first admin
    (``POST /auth/setup``) or flipping the preference back on
    (``POST /auth/preference {"enabled": true}``) both hand the caller a
    session that can rotate or revoke the stored MCP token — hijacking a
    credential the operator deliberately configured. Two unauthenticated
    requests from anyone who can reach the port would otherwise be enough.

    When a stored token is present, require the caller to prove possession of
    it (``Authorization: Bearer <token>``) before either provisioning path
    succeeds, so the stored token also guards the takeover path. Installs with
    no stored token — the common first-run case — are unaffected.

    An env-pinned token (``FIESTABOARD_MCP_TOKEN``) is *not* a stored token:
    it cannot be rotated or revoked from the UI (those endpoints 409), so
    there is nothing to hijack and it is not gated here.
    """
    stored = svc.get_stored_mcp_token()
    if stored is None:
        return
    supplied = _bearer_token(request)
    if not supplied or not secrets.compare_digest(stored, supplied):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "This install has a stored MCP token. Present it as a Bearer "
                "token to enable login, or clear the token first."
            ),
        )


def _guard_env_mcp_token_when_pinned_off(request: Request) -> None:
    """Refuse an anonymous first-user setup while ops pin sign-in off and a token.

    With ``FIESTABOARD_AUTH_ENABLED`` pinned off, creating the first user can
    never turn sign-in on; what it does hand back is a session, and a session
    is one of the two credentials the AI chat accepts while an API token is
    configured. So when ``FIESTABOARD_MCP_TOKEN`` is also set, provisioning
    needs that token as a Bearer, as a stored token already does.

    Not applied when sign-in is off only by preference: there the web UI's
    "add a login" flow runs ``/auth/setup`` from a browser that cannot hold
    an env-pinned token, and gating it would leave no way to enable login
    short of changing the environment.
    """
    if _auth_env_override() != "disabled":
        return
    pinned = os.environ.get("FIESTABOARD_MCP_TOKEN", "").strip()
    if not pinned:
        return
    supplied = _bearer_token(request)
    if not supplied or not secrets.compare_digest(pinned, supplied):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Sign-in is pinned off and an API token is set. Present the token as a Bearer token to create a user."
            ),
        )


def _request_identity(request: Request, svc) -> tuple[str | None, str | None]:
    cookie = request.cookies.get(SESSION_COOKIE_NAME)
    username = svc.verify_session(cookie) if cookie else None
    kind = "browser" if username else None
    bearer = _bearer_from(request)
    if bearer and bearer.startswith(("fb_tv_", "fb_mob_")):
        session = DeviceService(svc).authenticate_native(bearer)
        username = session.username if session else None
        kind = session.kind if session else None
    return username, kind


# --- Endpoints -------------------------------------------------------------


@router.get("/status", response_model=StatusResponse)
def auth_status(request: Request) -> StatusResponse:
    """Report whether auth is enabled, set-up, and whether the caller is logged in.

    Always public so the web UI can decide whether to redirect to /login.
    """
    svc = get_auth_service()
    mode = auth_mode()
    enabled = mode in ("enabled", "undecided")
    has_user = svc.has_user()
    username, kind = _request_identity(request, svc)
    return StatusResponse(
        enabled=enabled,
        setup_required=enabled and not has_user,
        authenticated=bool(username),
        username=username,
        mode=mode,
        first_run=mode == "undecided" and not has_user,
        auth_kind=kind,
        tv_sign_in=TVSignInCapability(enabled=mode == "enabled" and has_user and svc.sessions.enrollment_enabled),
    )


@router.post("/preference", response_model=SimpleResponse, responses=errors(403, 409))
def auth_preference(payload: PreferenceRequest, request: Request) -> SimpleResponse:
    """Record the admin's first-run auth on/off choice.

    Only valid when:

    * The env var ``FIESTABOARD_AUTH_ENABLED`` is unset (it always wins).
    * No user has been provisioned yet — once an account exists the
      decision is "enabled" and disabling must go through a future
      password-gated endpoint to avoid drive-by lockouts.

    Enabling is additionally gated by possession of any stored MCP token —
    see :func:`_guard_stored_mcp_token` — so a drive-by can't flip the
    install on and then hijack that token.
    """
    env_raw = _auth_env_override()
    if env_raw is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Auth mode is pinned by FIESTABOARD_AUTH_ENABLED.",
        )
    svc = get_auth_service()
    if svc.has_user():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=("A user already exists. Sign in and use the account settings to change preferences."),
        )
    # Only the enable direction opens the install up; disabling can't be a
    # takeover, so it stays ungated.
    if payload.enabled:
        _guard_stored_mcp_token(request, svc)
    svc.set_auth_preference("enabled" if payload.enabled else "disabled")
    return SimpleResponse(status="ok")


@router.post("/setup", response_model=SimpleResponse, status_code=201, responses=errors(400, 403, 409))
def auth_setup(payload: SetupRequest, request: Request, response: Response) -> SimpleResponse:
    """Create the first user. Only callable when no user exists yet."""
    svc = get_auth_service()
    if svc.has_user():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A user has already been created. Use /auth/login.",
        )
    # Creating the first admin flips a disabled install to "enabled" and hands
    # back a session — the same takeover /auth/preference guards. Provisioning
    # is an independent path to it, so gate it on the same stored-MCP-token
    # possession check rather than leaving a bypass open.
    _guard_stored_mcp_token(request, svc)
    _guard_env_mcp_token_when_pinned_off(request)
    try:
        svc.create_initial_user(payload.username, payload.password)
    except AlreadySetup:
        # Race with another setup call.
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Already set up") from None
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    # Log them in straight away so the UI can hand control to the dashboard.
    # New admins get a persistent session (matches the prior setup behavior).
    token = svc.authenticate(payload.username, payload.password, remember=True)
    _set_session_cookie(response, request, token, persistent=True)
    logger.info("Initial user '%s' created", payload.username)
    return SimpleResponse(status="ok", username=payload.username)


@router.post("/login", response_model=SimpleResponse, responses=errors(401, 409, 429))
def auth_login(payload: LoginRequest, request: Request, response: Response) -> SimpleResponse:
    """Verify credentials and issue a session cookie."""
    ip = _client_ip(request)
    reservation = _check_lockout(ip)
    svc = get_auth_service()
    try:
        token = svc.authenticate(payload.username, payload.password, remember=payload.remember_me)
    except SetupRequired:
        _release_attempt(ip, reservation)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="No user has been created. Call /auth/setup first.",
        ) from None
    except InvalidCredentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
        ) from None
    _clear_failures(ip)
    _set_session_cookie(response, request, token, persistent=payload.remember_me)
    return SimpleResponse(status="ok", username=payload.username)


@router.post("/logout", response_model=SimpleResponse)
def auth_logout(request: Request, response: Response) -> SimpleResponse:
    """Revoke the session before clearing its browser cookie."""
    svc = get_auth_service()
    session = svc.resolve_browser_session(request.cookies.get(SESSION_COOKIE_NAME))
    if session:
        svc.sessions.revoke_session(session.username, session.id)
    _clear_session_cookie(response)
    return SimpleResponse(status="ok")


@router.post("/change-password", response_model=SimpleResponse, responses=errors(400, 401))
def auth_change_password(payload: ChangePasswordRequest, request: Request, response: Response) -> SimpleResponse:
    """Change the logged-in user's password."""
    svc = get_auth_service()
    cookie = request.cookies.get(SESSION_COOKIE_NAME)
    username = svc.verify_session(cookie) if cookie else None
    if not username:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    try:
        svc.change_password(username, payload.current_password, payload.new_password)
    except InvalidCredentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Current password is incorrect",
        ) from None
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    # Mint a fresh session under the bumped sessions_valid_after watermark
    # so the user stays signed in and any previously-issued cookies are
    # implicitly revoked.
    new_token = svc.authenticate(username, payload.new_password)
    _set_session_cookie(response, request, new_token)
    return SimpleResponse(status="ok", username=username)


class PasswordResetRequest(BaseModel):
    """``POST /auth/password-reset``: a code from ``python -m src.auth.password_reset``."""

    model_config = {"extra": "forbid"}

    code: str = Field(..., min_length=1, max_length=256)
    new_password: str = Field(..., min_length=8, max_length=1024)


class PasswordResetResponse(BaseModel):
    status: Literal["ok"] = "ok"


@router.post("/password-reset", response_model=PasswordResetResponse, responses=errors(400, 422, 429))
def auth_password_reset(payload: PasswordResetRequest, request: Request) -> PasswordResetResponse:
    """Set a new password with a one-time reset code (H17). Public: the owner has no session.

    Only the CLI inside the container mints codes (no route does). A code
    works once, for 15 minutes. Every miss is the same 400 and counts toward
    the sign-in lockout. Success signs out every browser, TV and phone, and
    signs nobody in.
    """
    from .password_reset import redeem

    ip = _client_ip(request)
    _check_lockout(ip)
    if redeem(payload.code, payload.new_password) is None:
        raise AuthFlowError("invalid_grant", "That reset code is invalid or has expired. Run the reset command again.")
    return PasswordResetResponse()


@router.post("/change-username", response_model=SimpleResponse, responses=errors(400, 401))
def auth_change_username(payload: ChangeUsernameRequest, request: Request, response: Response) -> SimpleResponse:
    """Rename the logged-in user, gated by their current password."""
    svc = get_auth_service()
    cookie = request.cookies.get(SESSION_COOKIE_NAME)
    username = svc.verify_session(cookie) if cookie else None
    if not username:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    try:
        new_username = svc.change_username(username, payload.current_password, payload.new_username)
    except InvalidCredentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Password is incorrect",
        ) from None
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    # The username rename bumped ``sessions_valid_after_ms``, so the old
    # cookie is now invalid. Issue a fresh session under the new name.
    new_token = svc.authenticate(new_username, payload.current_password)
    _set_session_cookie(response, request, new_token)
    return SimpleResponse(status="ok", username=new_username)


@router.post("/disable", response_model=SimpleResponse, responses=errors(401, 409))
def auth_disable(payload: DisableAuthRequest, request: Request, response: Response) -> SimpleResponse:
    """Turn off auth enforcement after a password check.

    Requires both a valid session cookie *and* the current password.
    The cookie alone isn't enough — that would let a stolen-cookie
    attacker silently open the install up. The user record is
    deleted at the same time and the session cookie cleared.
    """
    if _auth_env_override() is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Auth mode is pinned by FIESTABOARD_AUTH_ENABLED.",
        )
    svc = get_auth_service()
    cookie = request.cookies.get(SESSION_COOKIE_NAME)
    username = svc.verify_session(cookie) if cookie else None
    if not username:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    try:
        svc.disable_auth_for_user(username, payload.current_password)
    except InvalidCredentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Password is incorrect",
        ) from None
    _clear_session_cookie(response)
    logger.info("Auth disabled by user '%s'", username)
    return SimpleResponse(status="ok")


# --- MCP bearer-token management ------------------------------------------
#
# These endpoints let an authenticated admin generate / rotate / revoke the
# pre-shared bearer token that external MCP clients (Claude Desktop, Claude
# Code) use to authenticate. The plaintext token is only returned by
# ``POST /auth/mcp-token`` and never read back — the UI is responsible for
# showing it to the user at rotation time. When auth is disabled there is
# no session; once a token is configured, every management route (status
# included — it leaks the token's source) requires presenting the *current*
# token as a Bearer (possession is the credential — #1825). Only the first
# mint stays open, so Settings → AI can still bootstrap a token
# on an install with the login off.


def _require_admin(request: Request) -> str:
    """Return the logged-in username or raise 401. Shared 1-line gate.

    When auth is explicitly *disabled* (``FIESTABOARD_AUTH_ENABLED=0`` or the
    persisted preference is ``disabled``) there is no admin concept and no
    session cookie ever gets issued — return a sentinel instead of a 401.
    Without this the Settings → AI page hits a 401, the web client
    redirects to ``/login``, the login page sees auth is disabled and bounces
    back, and the user is stuck in an infinite reload loop. The MCP token
    routes reach this only through :func:`_require_admin_or_mcp_token`, which
    limits the sentinel to the no-token-configured case — once a token
    exists, management demands it (#1825). ``undecided`` mode (first-run,
    secure-by-default) still requires a session.
    """
    if auth_mode() == "disabled":
        return "anonymous"
    svc = get_auth_service()
    cookie = request.cookies.get(SESSION_COOKIE_NAME)
    username = svc.verify_session(cookie) if cookie else None
    if not username:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    return username


def _require_admin_or_mcp_token(request: Request) -> str:
    """Gate for MCP-token management.

    In ``enabled`` / ``undecided`` modes this is :func:`_require_admin`.
    When auth is disabled there is no session concept, so possession of
    the *current* token is the credential: if a token is configured
    (stored or env-pinned), the caller must present it as a Bearer; if
    none is configured yet, management stays open — with auth disabled the
    whole REST surface is open, so gating the first mint would protect
    nothing (#1825).
    """
    if auth_mode() != "disabled":
        return _require_admin(request)
    if mcp_token_source() == "none":
        return "anonymous"
    supplied = _bearer_from(request)
    if supplied and verify_mcp_bearer(supplied):
        return "mcp-token-holder"
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="MCP token management requires the current token when auth is disabled",
        headers={"WWW-Authenticate": 'Bearer realm="FiestaBoard MCP token management"'},
    )


@router.get("/mcp-token", response_model=McpTokenStatusResponse, responses=errors(401))
def auth_mcp_token_status(request: Request) -> McpTokenStatusResponse:
    """Report whether an MCP bearer token is configured, and from where."""
    _require_admin_or_mcp_token(request)
    source = mcp_token_source()
    return McpTokenStatusResponse(configured=source != "none", source=source)


@router.post(
    "/mcp-token",
    response_model=McpTokenRotateResponse,
    status_code=status.HTTP_201_CREATED,
    responses=errors(401, 409),
)
def auth_mcp_token_rotate(request: Request) -> McpTokenRotateResponse:
    """Generate a fresh MCP bearer token, persist it, and return it ONCE.

    Refuses if ``FIESTABOARD_MCP_TOKEN`` is set, because the env var wins
    in :func:`~src.auth.service.mcp_token` resolution — a UI rotation
    would silently have no effect and confuse the admin.
    """
    username = _require_admin_or_mcp_token(request)
    if mcp_token_source() == "env":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "MCP token is pinned by FIESTABOARD_MCP_TOKEN environment "
                "variable. Unset it before managing the token from the UI."
            ),
        )
    token = generate_mcp_token()
    get_auth_service().set_stored_mcp_token(token)
    logger.info("MCP token rotated by user '%s'", username)
    return McpTokenRotateResponse(token=token)


@router.delete("/mcp-token", response_model=SimpleResponse, responses=errors(401, 409))
def auth_mcp_token_clear(request: Request) -> SimpleResponse:
    """Revoke the stored MCP bearer token.

    External MCP clients will start receiving 401 + Bearer challenge on
    their next request. (If ``FIESTABOARD_MCP_TOKEN`` is set, this only
    clears the stored fallback — the env var continues to be active.)
    """
    username = _require_admin_or_mcp_token(request)
    if mcp_token_source() == "env":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "MCP token is pinned by FIESTABOARD_MCP_TOKEN environment "
                "variable. Unset it before managing the token from the UI."
            ),
        )
    get_auth_service().set_stored_mcp_token(None)
    logger.info("MCP token revoked by user '%s'", username)
    return SimpleResponse(status="ok")
