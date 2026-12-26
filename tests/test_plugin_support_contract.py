"""Value-level contract goldens for the plugin-support endpoints.

Phase 2 §2, Task 8. Thirteen platform routes exist that serve *individual
plugins* — the shape ``CLAUDE.md`` says must not live in ``src/`` at all.
This slice audited each one for a live consumer instead of converting them by
reflex:

============================================  ==========================================
route                                         verdict
============================================  ==========================================
``GET /home-assistant/entities``              **converted** — ``web/src/components/
                                              home-assistant-entity-picker.tsx``
``POST /generic-data/test-fetch``             **converted** — ``web/src/components/
                                              plugin-settings/json-path-mapper-field.tsx``
``GET /baywheels/stations{,/nearby,/search}`` retired in v11 — no UI consumer
``GET /muni/stops{,/nearby,/search}``         retired in v11 — no UI consumer
``GET /stocks/search``                        retired in v11 — no UI consumer
``POST /stocks/validate``                     retired in v11 — no UI consumer
``POST /traffic/routes/{geocode,validate}``   retired in v11 — no UI consumer
``GET /transit/cache/status``                 retired in v11 — no client of any kind
============================================  ==========================================

The eleven were deprecated with a ``Sunset`` of 1 Dec 2026 (#1915) and retired
in v11: each answers ``410 Gone`` now (``tests/test_retired_routes.py``).

This file is the pre-conversion recording of the two converted routes.
"""

from __future__ import annotations

import socket
from unittest.mock import Mock, patch

import pytest
from fastapi.testclient import TestClient

from src.api_server import app

HA_SOURCE = "src.utils.home_assistant.get_home_assistant_source"
#: The generic-data host allowlist moved to src/plugin_support/url_guard.py
#: with its one caller; the router binds it by that name.
ALLOWED_HOSTS = "src.plugin_support.routes._get_generic_data_allowed_hosts"


@pytest.fixture
def client(monkeypatch):
    # HTTP is already mocked below; DNS must be deterministic too. Keep the
    # real URL/allowlist guards, supplying only the fixture host's public IP.
    def fixture_dns(host, port, *args, **kwargs):
        assert host == "example.com", f"Unexpected DNS request in contract test: {host}"
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", port))]

    monkeypatch.setattr(socket, "getaddrinfo", fixture_dns)
    return TestClient(app)


def _ha_source() -> Mock:
    source = Mock()
    source.base_url = "http://ha.example.com:8123"
    source.headers = {"Authorization": "Bearer test_token"}
    source.timeout = 10
    return source


# ===========================================================================
# GET /home-assistant/entities
# ===========================================================================


def test_entities_flattens_each_state_into_id_state_attributes_and_friendly_name(client):
    upstream = Mock()
    upstream.raise_for_status = Mock()
    upstream.json.return_value = [
        {
            "entity_id": "light.kitchen",
            "state": "on",
            "attributes": {"friendly_name": "Kitchen Light", "brightness": 180},
        }
    ]
    with patch(HA_SOURCE, return_value=_ha_source()), patch("requests.get", return_value=upstream):
        resp = client.get("/home-assistant/entities")
    assert resp.status_code == 200
    assert resp.json() == {
        "entities": [
            {
                "entity_id": "light.kitchen",
                "state": "on",
                "attributes": {"friendly_name": "Kitchen Light", "brightness": 180},
                "friendly_name": "Kitchen Light",
            }
        ]
    }


def test_entities_falls_back_to_the_entity_id_when_home_assistant_omits_attributes(client):
    """HA may send ``attributes: null``; the picker still needs a label."""
    upstream = Mock()
    upstream.raise_for_status = Mock()
    upstream.json.return_value = [{"entity_id": "sensor.bare", "state": "42", "attributes": None}]
    with patch(HA_SOURCE, return_value=_ha_source()), patch("requests.get", return_value=upstream):
        body = client.get("/home-assistant/entities").json()
    assert body["entities"] == [
        {"entity_id": "sensor.bare", "state": "42", "attributes": {}, "friendly_name": "sensor.bare"}
    ]


def test_entities_is_503_when_home_assistant_is_not_configured(client):
    with patch(HA_SOURCE, return_value=None):
        resp = client.get("/home-assistant/entities")
    assert resp.status_code == 503
    assert resp.json()["detail"] == "Home Assistant not configured"


def test_entities_is_503_when_home_assistant_cannot_be_reached(client):
    with patch(HA_SOURCE, return_value=_ha_source()), patch("requests.get", side_effect=OSError("refused")):
        resp = client.get("/home-assistant/entities")
    assert resp.status_code == 503
    # CHANGED (QA C2): was "Failed to fetch entities: <exception text>"; the
    # exception (which can quote the Home Assistant URL) now goes to the log
    # under the reference instead of into the body.
    detail = resp.json()["detail"]
    assert detail.startswith("Fetching Home Assistant entities failed (ref ")
    assert "refused" not in detail


# ===========================================================================
# POST /generic-data/test-fetch
# ===========================================================================


def _remote(payload, *, content: bytes = b"{}") -> Mock:
    resp = Mock()
    resp.raise_for_status = Mock()
    resp.json.return_value = payload
    resp.content = content
    return resp


def test_test_fetch_returns_the_parsed_json_document(client):
    with (
        patch(ALLOWED_HOSTS, return_value=["example.com"]),
        patch("requests.request", return_value=_remote({"temp": 21})) as request,
    ):
        resp = client.post("/generic-data/test-fetch", json={"url": "https://example.com/api", "format": "json"})
    assert resp.status_code == 200
    assert resp.json() == {"ok": True, "data": {"temp": 21}}
    assert request.call_args.args[0] == "GET"
    assert request.call_args.kwargs["allow_redirects"] is False


def test_test_fetch_refuses_a_private_address_with_a_400_that_explains_itself(client):
    resp = client.post("/generic-data/test-fetch", json={"url": "http://192.168.1.10/api"})
    assert resp.status_code == 400
    assert "local or private network addresses" in resp.json()["detail"]


def test_test_fetch_refuses_a_host_outside_the_allowlist(client):
    with patch(ALLOWED_HOSTS, return_value=["myapi.com"]):
        resp = client.post("/generic-data/test-fetch", json={"url": "https://example.com/api"})
    assert resp.status_code == 400
    assert resp.json()["detail"] == "URL host is not in the allowlist"


def test_test_fetch_caps_the_response_body_at_one_megabyte(client):
    oversized = _remote({"x": 1}, content=b"x" * 1_048_577)
    with (
        patch(ALLOWED_HOSTS, return_value=["example.com"]),
        patch("requests.request", return_value=oversized),
    ):
        resp = client.post("/generic-data/test-fetch", json={"url": "https://example.com/api"})
    assert resp.status_code == 400
    assert resp.json()["detail"] == "Response too large (exceeds 1 MB)"


def test_test_fetch_reports_an_upstream_timeout_as_504(client):
    import requests as req

    with (
        patch(ALLOWED_HOSTS, return_value=["example.com"]),
        patch("requests.request", side_effect=req.exceptions.Timeout()),
    ):
        resp = client.post("/generic-data/test-fetch", json={"url": "https://example.com/api"})
    assert resp.status_code == 504
    assert resp.json()["detail"] == "Request timed out"


def test_test_fetch_reports_an_upstream_connection_failure_as_502(client):
    import requests as req

    with (
        patch(ALLOWED_HOSTS, return_value=["example.com"]),
        patch("requests.request", side_effect=req.exceptions.ConnectionError()),
    ):
        resp = client.post("/generic-data/test-fetch", json={"url": "https://example.com/api"})
    assert resp.status_code == 502
    assert resp.json()["detail"] == "Connection error — check the URL"


def test_test_fetch_never_echoes_the_upstream_error_back_to_the_caller(client):
    import requests as req

    with (
        patch(ALLOWED_HOSTS, return_value=["example.com"]),
        patch("requests.request", side_effect=req.exceptions.HTTPError("403 for https://example.com?key=SECRET")),
    ):
        resp = client.post("/generic-data/test-fetch", json={"url": "https://example.com/api"})
    assert resp.status_code == 502
    assert resp.json()["detail"] == "HTTP error from remote service"


def test_test_fetch_sends_the_interpolated_headers_the_caller_asked_for(client):
    with (
        patch(ALLOWED_HOSTS, return_value=["example.com"]),
        patch("requests.request", return_value=_remote({})) as request,
    ):
        client.post(
            "/generic-data/test-fetch",
            json={"url": "https://example.com/api", "headers": [{"name": "X-Key", "value": "abc"}]},
        )
    assert request.call_args.kwargs["headers"]["X-Key"] == "abc"


# ===========================================================================
# The eleven plugin-specific routes were retired in v11 (#1915): each now
# answers 410 Gone, pinned in tests/test_retired_routes.py. The two converted
# routes above stay live and undeprecated.
# ===========================================================================


def _legacy_records():
    from tests.test_route_inventory import build_route_metadata

    return {(m, r["path"]): r for r in build_route_metadata() for m in r["methods"]}


def test_the_two_converted_routes_are_not_marked_deprecated():
    """A checker that flags everything is as useless as one that flags nothing."""
    records = _legacy_records()
    for key in [("GET", "/home-assistant/entities"), ("POST", "/generic-data/test-fetch")]:
        assert records[key]["route"].deprecated is not True, key
