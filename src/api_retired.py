"""Routes that were deprecated, sunset, and now answer ``410 Gone``.

Two cohorts carried ``Deprecation: true``, ``Sunset: Tue, 01 Dec 2026
00:00:00 GMT`` and, where one existed, a ``Link: rel="successor-version"`` on
every response for a quarter:

* the 26 internal operations ``/v1`` supersedes (#1941) — #1934 moved every
  web-client call onto ``/v1``, and an exactness audit confirmed each
  successor answers every fact the legacy route did. 25 are retired here.
  ``GET /pages`` is not: the shipped tvOS app reads it for FiestaBot when it
  has no device token, so it stays live (deprecated, no ``Sunset``) until a
  tvOS build that reads ``/v1/pages`` has shipped;
* the 11 plugin-specific platform routes (#1915) that the generic
  remote-options endpoint ``POST /plugins/{plugin_id}/options/{options_id}``
  replaced, and that ``CLAUDE.md`` says should never have lived in ``src/``.

The date passed and FiestaBoard 11 retires both cohorts together, as #1941
required. Their handlers are gone. Each path is still routed, to one generic
handler that answers ``410`` with the successor named twice: in the JSON body
(``detail`` and ``successor``) and in the same ``Link`` header the route sent
while it was deprecated. A caller that missed the notice therefore learns
where to go, rather than getting a bare ``404`` that reads like a typo.

The eight endpoints #1941 deliberately left out (``POST /pages/{id}/send``,
``GET|PUT /schedules/enabled`` and the rest) are not here: ``/v1`` still drops
something each one carries. They stay live.

Retired routes are registered after every domain router and just before
``/v1`` (see :func:`mount_retired_routes`), so a live route on the same path
shape — ``GET /pages/drafts`` beside ``GET /pages/{page_id}`` — keeps
matching first. No retired path can match a ``/v1/...`` path, and
``tests/test_retired_routes.py`` checks that no live route is shadowed.
They are plain Starlette routes rather than ``APIRoute``s, so they appear in
neither published schema — not even ``/internal/openapi.json``, which
documents every ``APIRoute`` whatever its ``include_in_schema``. A ``410`` is
for a caller who already knows the path, not documentation.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from .api_deprecation import successor_link

#: The release that removed them, as the 410 body names it.
RETIRED_IN = "FiestaBoard 11"


@dataclass(frozen=True)
class Successor:
    """The operation that replaced a retired one."""

    method: str
    #: What a caller uses: ``/api``-prefixed (nginx strips it), and a URI
    #: Template (RFC 6570) where the successor is parameterised.
    uri: str


def _v1(method: str, path: str) -> Successor:
    return Successor(method, f"/api/v1{path}")


def _options(plugin_id: str) -> Successor:
    # ``options_id`` is declared by the plugin's own manifest and is not
    # knowable here, so it stays a template variable.
    return Successor("POST", f"/api/plugins/{plugin_id}/options/{{options_id}}")


#: ``"<METHOD> <path>"`` -> its successor, or ``None`` where there is none.
#: ``tests/test_retired_routes.py`` pins this table by value and against the
#: live route table.
RETIRED_ROUTES: dict[str, Successor | None] = {
    # ── #1941: superseded by /v1 ────────────────────────────────────────────
    "POST /pages": _v1("POST", "/pages"),
    "GET /pages/{page_id}": _v1("GET", "/pages/{page_id}"),
    "PUT /pages/{page_id}": _v1("PUT", "/pages/{page_id}"),
    "DELETE /pages/{page_id}": _v1("DELETE", "/pages/{page_id}"),
    "GET /schedules": _v1("GET", "/schedules"),
    "POST /schedules": _v1("POST", "/schedules"),
    "GET /schedules/{schedule_id}": _v1("GET", "/schedules/{schedule_id}"),
    "PUT /schedules/{schedule_id}": _v1("PUT", "/schedules/{schedule_id}"),
    "DELETE /schedules/{schedule_id}": _v1("DELETE", "/schedules/{schedule_id}"),
    "GET /collections": _v1("GET", "/collections"),
    "POST /collections": _v1("POST", "/collections"),
    "GET /collections/{collection_id}": _v1("GET", "/collections/{collection_id}"),
    "PUT /collections/{collection_id}": _v1("PUT", "/collections/{collection_id}"),
    "DELETE /collections/{collection_id}": _v1("DELETE", "/collections/{collection_id}"),
    "GET /plugins/{plugin_id}": _v1("GET", "/plugins/{plugin_id}"),
    # The three plugin writes collapse into one PATCH taking `config` and/or
    # `enabled`, which answers the full PluginDetail.
    "PUT /plugins/{plugin_id}/config": _v1("PATCH", "/plugins/{plugin_id}"),
    "POST /plugins/{plugin_id}/enable": _v1("PATCH", "/plugins/{plugin_id}"),
    "POST /plugins/{plugin_id}/disable": _v1("PATCH", "/plugins/{plugin_id}"),
    "GET /plugins/{plugin_id}/data": _v1("GET", "/plugins/{plugin_id}/data"),
    # The formatted and the raw half of one fetch: v1 serves both together.
    "GET /displays/{display_type}": _v1("GET", "/plugins/{plugin_id}/data"),
    "GET /displays/{display_type}/raw": _v1("GET", "/plugins/{plugin_id}/data"),
    # GET /v1/variables is the merge of both vocabulary reads.
    "GET /plugins/variables/all": _v1("GET", "/variables"),
    "GET /templates/variables": _v1("GET", "/variables"),
    "GET /templates/formula-functions": _v1("GET", "/functions"),
    "GET /status": _v1("GET", "/status"),
    # ── #1915: plugin-specific routes, replaced by remote options ───────────
    "GET /baywheels/stations": _options("lyft_bike_share"),
    "GET /baywheels/stations/nearby": _options("lyft_bike_share"),
    "GET /baywheels/stations/search": _options("lyft_bike_share"),
    "GET /muni/stops": _options("muni"),
    "GET /muni/stops/nearby": _options("muni"),
    "GET /muni/stops/search": _options("muni"),
    "GET /stocks/search": _options("stocks"),
    "POST /stocks/validate": _options("stocks"),
    # No successor, and no Link: a link to something that cannot answer is
    # worse than none. The traffic plugin declares no options provider, and
    # a cache-status read has nothing in the options mechanism that answers
    # the same question.
    "POST /traffic/routes/geocode": None,
    "POST /traffic/routes/validate": None,
    "GET /transit/cache/status": None,
}


def _gone_response(operation: str) -> JSONResponse:
    """The ``410`` for *operation*, naming its successor in body and ``Link``."""
    successor = RETIRED_ROUTES[operation]
    if successor is None:
        detail = f"{operation} was removed in {RETIRED_IN} and has no replacement."
        return JSONResponse(status_code=410, content={"detail": detail, "successor": None})
    detail = f"{operation} was removed in {RETIRED_IN}. Use {successor.method} {successor.uri}."
    return JSONResponse(
        status_code=410,
        content={"detail": detail, "successor": successor.uri},
        headers={"Link": successor_link(successor.uri)},
    )


def _gone(operation: str) -> Callable[[Request], Awaitable[JSONResponse]]:
    """The endpoint every retired route shares, bound to its table key.

    The request body is never read: nothing a retired write sends can change
    anything.
    """

    async def gone(request: Request) -> JSONResponse:
        return _gone_response(operation)

    # Read by tests/test_retired_routes.py to find the retired routes on the
    # live route table rather than trusting this module's own table.
    gone.retired_operation = operation  # type: ignore[attr-defined]
    return gone


def mount_retired_routes(app: FastAPI) -> None:
    """Route every :data:`RETIRED_ROUTES` operation to :func:`_gone`.

    Call after every domain router has been included: Starlette matches in
    registration order, and a retired ``GET /pages/{page_id}`` registered
    first would swallow ``GET /pages/drafts``.
    """
    for operation in RETIRED_ROUTES:
        method, path = operation.split(" ", 1)
        app.add_route(path, _gone(operation), methods=[method], name=f"retired {operation}", include_in_schema=False)
