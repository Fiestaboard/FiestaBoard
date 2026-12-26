"""36 of the 37 routes sunset on 2026-12-01 answer ``410 Gone`` (#1941, #1915).

Two cohorts carried ``Deprecation``, ``Sunset: Tue, 01 Dec 2026`` and a
``successor-version`` link for a quarter:

* the 26 internal operations ``/v1`` supersedes (#1941);
* the 11 plugin-specific platform routes the generic remote-options endpoint
  replaced (#1915).

The date has passed. Each route now answers ``410`` with the same ``Link``
it used to send, so a caller still using one is told where to go rather than
getting a bare ``404``. This file pins that contract over the wire, the
table both ways, and the routes that share a path with a retired one but were
deliberately *not* retired.

The expected table is spelled out here rather than imported, so the test
cannot agree with a wrong table by construction.
"""

from __future__ import annotations

import re

import pytest
from fastapi.testclient import TestClient

from src.api_server import app
from src.v1.visibility import iter_api_routes

#: ``"<METHOD> <path>"`` -> ``(successor method, successor URI)`` or ``None``.
#: Successor URIs are what the old ``Link`` header carried: the ``/api``
#: prefix nginx strips, and a URI Template where the successor is
#: parameterised.
EXPECTED: dict[str, tuple[str, str] | None] = {
    # #1941 — superseded by /v1
    "POST /pages": ("POST", "/api/v1/pages"),
    "GET /pages/{page_id}": ("GET", "/api/v1/pages/{page_id}"),
    "PUT /pages/{page_id}": ("PUT", "/api/v1/pages/{page_id}"),
    "DELETE /pages/{page_id}": ("DELETE", "/api/v1/pages/{page_id}"),
    "GET /schedules": ("GET", "/api/v1/schedules"),
    "POST /schedules": ("POST", "/api/v1/schedules"),
    "GET /schedules/{schedule_id}": ("GET", "/api/v1/schedules/{schedule_id}"),
    "PUT /schedules/{schedule_id}": ("PUT", "/api/v1/schedules/{schedule_id}"),
    "DELETE /schedules/{schedule_id}": ("DELETE", "/api/v1/schedules/{schedule_id}"),
    "GET /collections": ("GET", "/api/v1/collections"),
    "POST /collections": ("POST", "/api/v1/collections"),
    "GET /collections/{collection_id}": ("GET", "/api/v1/collections/{collection_id}"),
    "PUT /collections/{collection_id}": ("PUT", "/api/v1/collections/{collection_id}"),
    "DELETE /collections/{collection_id}": ("DELETE", "/api/v1/collections/{collection_id}"),
    "GET /plugins/{plugin_id}": ("GET", "/api/v1/plugins/{plugin_id}"),
    "PUT /plugins/{plugin_id}/config": ("PATCH", "/api/v1/plugins/{plugin_id}"),
    "POST /plugins/{plugin_id}/enable": ("PATCH", "/api/v1/plugins/{plugin_id}"),
    "POST /plugins/{plugin_id}/disable": ("PATCH", "/api/v1/plugins/{plugin_id}"),
    "GET /plugins/{plugin_id}/data": ("GET", "/api/v1/plugins/{plugin_id}/data"),
    "GET /displays/{display_type}": ("GET", "/api/v1/plugins/{plugin_id}/data"),
    "GET /displays/{display_type}/raw": ("GET", "/api/v1/plugins/{plugin_id}/data"),
    "GET /plugins/variables/all": ("GET", "/api/v1/variables"),
    "GET /templates/variables": ("GET", "/api/v1/variables"),
    "GET /templates/formula-functions": ("GET", "/api/v1/functions"),
    "GET /status": ("GET", "/api/v1/status"),
    # #1915 — replaced by the plugin's remote-options endpoint
    "GET /baywheels/stations": ("POST", "/api/plugins/lyft_bike_share/options/{options_id}"),
    "GET /baywheels/stations/nearby": ("POST", "/api/plugins/lyft_bike_share/options/{options_id}"),
    "GET /baywheels/stations/search": ("POST", "/api/plugins/lyft_bike_share/options/{options_id}"),
    "GET /muni/stops": ("POST", "/api/plugins/muni/options/{options_id}"),
    "GET /muni/stops/nearby": ("POST", "/api/plugins/muni/options/{options_id}"),
    "GET /muni/stops/search": ("POST", "/api/plugins/muni/options/{options_id}"),
    "GET /stocks/search": ("POST", "/api/plugins/stocks/options/{options_id}"),
    "POST /stocks/validate": ("POST", "/api/plugins/stocks/options/{options_id}"),
    # No successor: the traffic plugin declares no options provider, and a
    # cache-status read has nothing in the options mechanism that answers the
    # same question.
    "POST /traffic/routes/geocode": None,
    "POST /traffic/routes/validate": None,
    "GET /transit/cache/status": None,
}


@pytest.fixture
def client() -> TestClient:
    """A client without the app lifespan: a 410 needs nothing it starts."""
    return TestClient(app)


def _concrete(path: str) -> str:
    """*path* with each ``{param}`` filled by a plausible value."""
    return (
        path.replace("{page_id}", "some-page")
        .replace("{schedule_id}", "some-schedule")
        .replace("{collection_id}", "some-collection")
        .replace("{plugin_id}", "date_time")
        .replace("{display_type}", "date_time")
    )


@pytest.mark.parametrize("operation", sorted(EXPECTED))
def test_each_retired_route_answers_410_and_names_its_successor(client, operation):
    method, path = operation.split(" ", 1)
    response = client.request(method, _concrete(path))

    assert response.status_code == 410, f"{operation}: {response.status_code} {response.text[:200]}"
    body = response.json()
    successor = EXPECTED[operation]
    assert operation in body["detail"]
    if successor is None:
        assert body["successor"] is None
        assert "Link" not in response.headers
    else:
        succ_method, succ_uri = successor
        assert body["successor"] == succ_uri
        assert f"{succ_method} {succ_uri}" in body["detail"]
        assert response.headers["Link"] == f'<{succ_uri}>; rel="successor-version"'


@pytest.mark.parametrize("operation", sorted(EXPECTED))
def test_a_retired_route_no_longer_announces_a_sunset(client, operation):
    """The countdown is over: ``Deprecation``/``Sunset`` describe a live route."""
    method, path = operation.split(" ", 1)
    response = client.request(method, _concrete(path))
    assert "Deprecation" not in response.headers
    assert "Sunset" not in response.headers


def test_a_retired_write_is_refused_before_its_body_is_read(client):
    """The old handler is gone, so a valid-looking body changes nothing.

    ``POST /pages`` used to create a page. Now it must not — and the v1 list
    proves nothing was saved.
    """
    before = client.get("/v1/pages").json()["total"]
    response = client.post("/pages", json={"name": "ghost", "type": "template", "template": ["HELLO"]})
    assert response.status_code == 410
    assert client.get("/v1/pages").json()["total"] == before


def test_the_served_retired_routes_are_exactly_the_table():
    """Pinned both ways against the live route table."""
    from src.api_retired import RETIRED_ROUTES

    served = set()
    for route in app.routes:
        operation = getattr(getattr(route, "endpoint", None), "retired_operation", None)
        if operation is None:
            continue
        methods = set(route.methods or ()) - {"HEAD", "OPTIONS"}
        assert {f"{method} {route.path}" for method in methods} == {operation}
        served.add(operation)
    assert served == set(EXPECTED)
    assert {op: (s.method, s.uri) if s else None for op, s in RETIRED_ROUTES.items()} == EXPECTED


def test_retired_routes_are_absent_from_both_published_schemas(client):
    """A 410 is for a caller who already knows the path; it is not documentation."""
    for document in ("/internal/openapi.json", "/openapi.json"):
        schema = client.get(document).json()
        for operation in EXPECTED:
            method, path = operation.split(" ", 1)
            assert method.lower() not in schema["paths"].get(path, {}), (document, operation)


def _segments_match(template: str, concrete: str) -> bool:
    """True when two route templates name the same shape (``{x}`` = any segment)."""
    a, b = template.strip("/").split("/"), concrete.strip("/").split("/")
    return len(a) == len(b) and all(x == y or x.startswith("{") or y.startswith("{") for x, y in zip(a, b, strict=True))


@pytest.mark.parametrize("operation", sorted(op for op, s in EXPECTED.items() if s))
def test_each_successor_resolves_to_a_live_route_and_method(operation):
    """A ``successor-version`` link to nothing is worse than no link.

    ``/api`` is stripped by nginx, so the served path is the link minus that
    prefix. Whether an external plugin actually provides the named
    ``options_id`` is checked against its published manifest by hand (muni,
    lyft_bike_share and stocks declare ``get_options``; traffic does not and
    has no successor).
    """
    method, uri = EXPECTED[operation]
    served = uri.removeprefix("/api")
    matches = [
        route
        for path, route in iter_api_routes(app.routes)
        if method in (route.methods or ()) and _segments_match(path, served)
    ]
    assert matches, f"{operation} -> {method} {uri} names no live route"


def test_no_live_route_is_shadowed_by_a_retired_one():
    """Structural, not hand-picked: every live route still reaches its own handler.

    Fills each live route's parameters with a sample and asks the router which
    route matches first. If it is a retired one, the retirement swallowed it.
    """
    from starlette.routing import Match

    for path, route in iter_api_routes(app.routes):
        concrete = re.sub(r"\{[^}]+\}", "sample", path)
        for method in set(route.methods or ()) - {"HEAD"}:
            scope = {"type": "http", "path": concrete, "method": method, "root_path": ""}
            for candidate in app.routes:
                match, _ = candidate.matches(scope)
                if match == Match.FULL:
                    retired = getattr(getattr(candidate, "endpoint", None), "retired_operation", None)
                    assert retired is None, f"{method} {path} is shadowed by retired {retired}"
                    break


def test_get_pages_stays_live_for_the_shipped_tvos_app(client):
    """The one route of #1941's cohort kept: tvOS FiestaBot reads it without a device token.

    Still deprecated (``Deprecation`` plus the successor ``Link``) but with no
    ``Sunset``: it goes once a tvOS build that reads ``/v1/pages`` has shipped,
    and no date for that is agreed.
    """
    response = client.get("/pages")

    assert response.status_code == 200, response.text
    assert set(response.json()) == {"pages", "total"}
    assert response.headers["Deprecation"] == "true"
    assert response.headers["Link"] == '</api/v1/pages>; rel="successor-version"'
    assert "Sunset" not in response.headers
    from src.api_retired import RETIRED_ROUTES

    assert "GET /pages" not in RETIRED_ROUTES


#: Share a path (or a path shape) with a retired route and were *not*
#: retired: v1 still drops something each of them carries (#1941's eight), or
#: they were never in either cohort. Each must still be answered by its own
#: handler, not swallowed by a retired route registered on the same shape.
STILL_SERVED = [
    ("GET", "/pages/drafts"),
    ("GET", "/pages/tags"),
    ("GET", "/schedules/enabled"),
    ("GET", "/schedules/default-page"),
    ("GET", "/schedules/settings"),
    ("GET", "/displays"),
    ("GET", "/plugins"),
    ("GET", "/plugins/errors"),
    ("GET", "/plugins/date_time/manifest"),
    ("GET", "/plugins/date_time/variables"),
]


@pytest.mark.parametrize("method,path", STILL_SERVED)
def test_a_live_neighbour_of_a_retired_route_is_still_served(client, method, path):
    response = client.request(method, path)
    assert response.status_code != 410, f"{method} {path} was swallowed by a retired route"
    assert response.status_code < 500, response.text[:200]
