"""Shared error-response declarations for the domain routers.

Phase 2, spec §2: every converted domain serves **one** error contract —
FastAPI's ``{"detail": <string>}`` — and *declares* the failure codes it can
return so they appear in the OpenAPI schema and in the CI conventions ratchet
(``tests/test_api_conventions_ratchet.py``).

Usage in a router::

    from src.api_errors import errors

    @router.get("/things/{thing_id}", response_model=ThingResponse, responses=errors(404))
    async def get_thing(thing_id: str): ...

Declare only the codes a route can actually return. A route with no failure
path declares nothing and carries a checked-in exception in
``tests/conventions_manifest.json`` saying why.

Every declared code publishes :class:`ErrorResponse` except **422**, which is
FastAPI's own schema-validation failure and publishes
:class:`HTTPValidationError` (a list body) instead — see ``_model_for``.
"""

from __future__ import annotations

import logging
import re
import traceback
import uuid
from collections.abc import Iterable
from typing import Any

from fastapi import HTTPException, Request
from fastapi.exception_handlers import http_exception_handler as _fastapi_http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel
from starlette.exceptions import HTTPException as StarletteHTTPException


class ErrorResponse(BaseModel):
    """The single error body the API serves."""

    detail: str


class ValidationError(BaseModel):
    """One entry in FastAPI's request-validation error list.

    Mirrors the ``ValidationError`` component FastAPI generates for schema
    rejections (same field names, so the two describe one component rather
    than two).
    """

    loc: list[str | int]
    msg: str
    type: str


class HTTPValidationError(BaseModel):
    """FastAPI's 422 body: a *list* of per-field validation errors.

    422 is not the ``{"detail": <string>}`` contract the rest of the API
    serves — it is the code FastAPI raises for request-schema rejection, whose
    ``detail`` is a list of ``{loc, msg, type}`` objects (see
    ``docs/internal/reference/API_CONVENTIONS.md`` §"422 belongs to FastAPI").
    Declaring ``errors(422)`` therefore has to publish *this* shape, not
    :class:`ErrorResponse`, so the schema matches what the endpoint sends.
    """

    detail: list[ValidationError]


#: Canonical description per status code, so sibling endpoints across domains
#: document the same failure the same way.
_DESCRIPTIONS: dict[int, str] = {
    400: "Invalid request — the payload references something that does not exist or violates a rule.",
    401: "Not authenticated — no valid session cookie or bearer token was presented, or the credentials were wrong.",
    403: "Forbidden.",
    404: "Resource not found.",
    405: "The resource exists but does not implement this operation.",
    409: "Conflict — duplicate id, or a resource pinned by the environment.",
    412: "Precondition failed — the resource changed since it was loaded. Reload before editing.",
    413: "Request body exceeds the size limit.",
    422: "Request body failed validation.",
    429: "Rate-limited — the request arrived inside a minimum interval; see Retry-After.",
    500: "The server could not complete the operation. Deliberately raised, not an unhandled error.",
    501: "The resource declares this capability but does not implement it.",
    502: "An upstream the server called on your behalf failed.",
    503: "A required dependency is unavailable.",
    504: "An upstream the server called on your behalf did not answer in time.",
}


def _model_for(code: int) -> type[BaseModel]:
    """The response model a given status code publishes.

    Everything the API hand-raises is the ``{"detail": <string>}``
    :class:`ErrorResponse`. 422 is the one exception: it belongs to FastAPI's
    schema validation and carries a list body, so it publishes
    :class:`HTTPValidationError` instead. Attaching ``ErrorResponse`` to 422
    overrode FastAPI's own model with one that lies about the shape.
    """
    return HTTPValidationError if code == 422 else ErrorResponse


def errors(*status_codes: int, models: dict[int, type[BaseModel]] | None = None) -> dict[int | str, dict[str, Any]]:
    """Build the ``responses=`` block for the given failure codes.

    ``models`` overrides the body model of a code whose ``detail`` is
    structured — an object with a ``message`` string plus named fields
    (API_CONVENTIONS.md, "Error contract") — instead of the plain string.
    """
    unknown = [code for code in status_codes if code not in _DESCRIPTIONS]
    if unknown:
        raise ValueError(f"No canonical description for status code(s) {unknown}; add one to src/api_errors.py")
    overrides = models or {}
    stray = sorted(set(overrides) - set(status_codes))
    if stray:
        raise ValueError(f"Model override(s) for undeclared status code(s) {stray}")
    return {
        code: {"model": overrides.get(code, _model_for(code)), "description": _DESCRIPTIONS[code]}
        for code in status_codes
    }


# ---------------------------------------------------------------------------
# 422 handler
# ---------------------------------------------------------------------------

#: Cap on how many per-field errors one 422 reports, and on the length of each
#: string in it. A hostile body can produce thousands of errors, and a
#: validator's message (or a dict key in ``loc``) can carry submitted text.
_MAX_VALIDATION_ERRORS = 50
_MAX_ERROR_TEXT = 200


def _bounded_text(value: Any) -> str:
    text = str(value)
    return text if len(text) <= _MAX_ERROR_TEXT else text[: _MAX_ERROR_TEXT - 1] + "\u2026"


def _safe_loc(loc: Iterable[Any]) -> list[str | int]:
    return [part if isinstance(part, int) and not isinstance(part, bool) else _bounded_text(part) for part in loc]


def _safe_ctx(ctx: Any) -> dict[str, Any] | None:
    """The scalar entries of a pydantic ``ctx`` (schema facts such as
    ``max_length``, or ``canvas_field``'s ``field``/``label`` the canvas
    editor places its message with). Anything else, such as the exception
    object a ``value_error`` carries, is dropped."""
    if not isinstance(ctx, dict):
        return None
    safe: dict[str, Any] = {}
    for key, value in ctx.items():
        if isinstance(value, bool | int | float) or value is None:
            safe[str(key)] = value
        elif isinstance(value, str):
            safe[str(key)] = _bounded_text(value)
    return safe or None


def validation_error_detail(errors: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    """Reduce pydantic error dicts to ``{loc, msg, type}`` plus a scalar ``ctx``.

    Deliberately drops ``input``: it is the submitted value (a password, a
    900 KB string, a structure nested thousands of levels deep), and
    re-encoding it is what made FastAPI's default handler recurse into a 500
    (QA C3) and reflect secrets back to the caller (QA C9).
    """
    detail: list[dict[str, Any]] = []
    for error in errors:
        if len(detail) >= _MAX_VALIDATION_ERRORS:
            break
        entry: dict[str, Any] = {
            "loc": _safe_loc(error.get("loc", ())),
            "msg": _bounded_text(error.get("msg", "")),
            "type": _bounded_text(error.get("type", "")),
        }
        ctx = _safe_ctx(error.get("ctx"))
        if ctx is not None:
            entry["ctx"] = ctx
        detail.append(entry)
    return detail


async def request_validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    """App-wide replacement for FastAPI's default 422 handler.

    Same list-shaped body the web client and :class:`HTTPValidationError`
    describe, built without touching the raw input.
    """
    return JSONResponse(status_code=422, content={"detail": validation_error_detail(exc.errors())})


#: The 422 entry for a JSON body too deeply nested for the interpreter's
#: parser. Same shape as FastAPI's own ``json_invalid`` entry.
_JSON_TOO_DEEP = {"loc": ["body"], "msg": "JSON nested too deeply", "type": "json_invalid"}


async def http_exception_handler(request: Request, exc: StarletteHTTPException) -> Response:
    """FastAPI's HTTPException handler, except for a body too deep to parse.

    On Python < 3.12 ``json.loads`` raises ``RecursionError`` on a body nested
    about 1000 levels deep (3.12+ parses it, and validation then 422s). FastAPI
    turns that into a bare 400 "There was an error parsing the body", so the
    same request answered 400 or 422 depending on the interpreter. Answer the
    422 list body :func:`request_validation_exception_handler` serves, on every
    supported Python (QA C3).
    """
    if exc.status_code == 400 and isinstance(exc.__cause__, RecursionError):
        return JSONResponse(status_code=422, content={"detail": [dict(_JSON_TOO_DEEP)]})
    return await _fastapi_http_exception_handler(request, exc)


# ---------------------------------------------------------------------------
# 5xx without str(e)
# ---------------------------------------------------------------------------

_logger = logging.getLogger(__name__)

#: Query parameters whose value is a credential. Upstream ``requests`` errors
#: quote the full URL, query string included.
_SECRET_PARAMS = ("api_key", "apikey", "key", "token", "access_token", "client_secret", "secret", "password")
_SECRET_QUERY = re.compile(
    r"(?P<name>[?&;](?:" + "|".join(_SECRET_PARAMS) + r")=)[^&;#\s'\"<>)]*",
    re.IGNORECASE,
)


def redact_secrets(text: str) -> str:
    """``text`` with the value of every credential query parameter masked."""
    return _SECRET_QUERY.sub(r"\g<name>***", text)


def internal_error(
    exc: BaseException, what: str, *, status_code: int = 500, logger: logging.Logger | None = None
) -> HTTPException:
    """The HTTPException a handler raises for an unexpected failure.

    The body names the operation and a short reference, never ``str(exc)``:
    an upstream error message carries the URL it called, API key and all
    (QA C2). The full error, traceback included, goes to the log under the
    same reference with credential query parameters redacted.

    An ``HTTPException`` (a deliberate 4xx raised inside the handler's
    ``try``) is returned unchanged, so ``raise internal_error(e, ...)`` in a
    broad ``except`` never re-wraps it as ``"500: 400: ..."`` (QA C7).
    """
    if isinstance(exc, HTTPException):
        return exc
    ref = uuid.uuid4().hex[:12]
    detail = redact_secrets("".join(traceback.format_exception(exc)).rstrip())
    (logger or _logger).error("%s failed (ref %s): %s", what, ref, detail)
    return HTTPException(status_code=status_code, detail=f"{what} failed (ref {ref})")
