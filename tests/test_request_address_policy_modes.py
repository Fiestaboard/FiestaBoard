"""The request-address policy's upgrade gate: ``off``, ``warn`` (the default) and ``enforce``.

``enforce`` is covered in depth by ``test_request_boundary.py``. These tests pin
what keeps an upgrade from locking anyone out: ``warn`` serves every request
that ``enforce`` would reject, logs it once per address and window with the
setting that would allow it, and cannot be made to log without bound.
"""

import logging

import pytest
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient
from starlette.middleware import Middleware

from src.api_server import app, cors_settings
from src.auth import request_boundary

LOGGER = "src.auth.request_boundary"
UNLISTED = {"Origin": "https://unlisted.example"}
INGRESS = {"X-Ingress-Path": "/api/hassio_ingress/test-token", "X-Forwarded-Proto": "http"}


@pytest.fixture(autouse=True)
def _fresh_limiter(monkeypatch):
    for name in ("FIESTABOARD_CORS_ORIGINS", "FIESTABOARD_ALLOWED_HOSTS", "FIESTABOARD_EXTERNAL_URL"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("FIESTABOARD_AUTH_ENABLED", "false")
    monkeypatch.setattr(request_boundary, "_warnings", request_boundary.WarningLimiter())
    monkeypatch.setattr(request_boundary, "_reported_modes", set())
    monkeypatch.setattr(request_boundary, "_check_failed", False)


@pytest.fixture
def probe():
    reached = []

    def client(host="http://localhost:4420"):
        middleware = [
            Middleware(CORSMiddleware, **cors_settings()) if entry.cls is CORSMiddleware else entry
            for entry in app.user_middleware
        ]
        built = FastAPI(middleware=middleware)

        @built.api_route("/{path:path}", methods=["GET", "POST"])
        async def handle(request: Request, path: str):
            reached.append((request.method, path))
            return {"ok": True}

        return TestClient(built, base_url=host)

    return client, reached


def _warnings(caplog):
    return [r for r in caplog.records if r.name == LOGGER and r.levelno == logging.WARNING]


# --- mode selection ---------------------------------------------------------------------------


def test_the_default_mode_is_warn(monkeypatch):
    monkeypatch.delenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", raising=False)
    assert request_boundary.policy_mode() == "warn"


@pytest.mark.parametrize("raw, mode", [("OFF", "off"), (" Enforce ", "enforce"), ("warn", "warn"), ("", "warn")])
def test_mode_values_are_case_and_space_insensitive(monkeypatch, raw, mode):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", raw)
    assert request_boundary.policy_mode() == mode


def test_an_unknown_mode_falls_back_to_warn_and_says_so_once(monkeypatch, caplog):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "strict")
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        assert request_boundary.policy_mode() == "warn"
        assert request_boundary.policy_mode() == "warn"
    messages = [r.getMessage() for r in _warnings(caplog)]
    assert len(messages) == 1
    assert "'strict'" in messages[0] and "off, warn, enforce" in messages[0]


# --- off --------------------------------------------------------------------------------------


def test_off_serves_everything_and_logs_nothing(probe, monkeypatch, caplog):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "off")
    factory, reached = probe
    with caplog.at_level(logging.INFO, logger=LOGGER):
        assert factory().post("/start", headers=UNLISTED).status_code == 200
        assert factory("http://unlisted.example").get("/backup/export").status_code == 200
        assert factory().post("/start", headers={"Sec-Fetch-Site": "cross-site"}).status_code == 200
    assert reached == [("POST", "start"), ("GET", "backup/export"), ("POST", "start")]
    assert _warnings(caplog) == []


def test_off_keeps_the_v11_cors_default(monkeypatch):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "off")
    assert cors_settings()["allow_origins"] == ["*"]


# --- warn: serves, and tells the operator how to allow -----------------------------------------


def test_warn_serves_an_unlisted_browser_origin_and_names_the_setting(probe, monkeypatch, caplog):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")
    factory, reached = probe
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        response = factory().post("/start", headers=UNLISTED)
    assert response.status_code == 200
    assert reached == [("POST", "start")]
    [record] = _warnings(caplog)
    message = record.getMessage()
    assert "'https://unlisted.example'" in message
    assert "FIESTABOARD_CORS_ORIGINS" in message
    assert "FIESTABOARD_REQUEST_ADDRESS_POLICY=enforce" in message


def test_warn_serves_an_unlisted_host_and_names_the_setting(probe, monkeypatch, caplog):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")
    factory, reached = probe
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        assert factory("http://board.unlisted.example").get("/backup/export").status_code == 200
    assert reached == [("GET", "backup/export")]
    [record] = _warnings(caplog)
    message = record.getMessage()
    assert "'board.unlisted.example'" in message
    assert "FIESTABOARD_ALLOWED_HOSTS=board.unlisted.example" in message


def test_warn_serves_a_cross_site_request_without_origin(probe, monkeypatch, caplog):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")
    factory, reached = probe
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        assert factory().post("/start", headers={"Sec-Fetch-Site": "cross-site"}).status_code == 200
    assert reached == [("POST", "start")]
    assert len(_warnings(caplog)) == 1


@pytest.mark.parametrize(
    "host, headers",
    [
        ("http://localhost:4420", {}),
        ("http://localhost:4420", {"Origin": "http://localhost:4420"}),
        ("http://192.0.2.10:4420", {"Origin": "http://192.0.2.10:4420"}),
        ("http://fiestaboard.local:4420", {}),
        ("http://localhost:4420", {"Origin": "https://fiestaboard.app"}),
    ],
)
def test_warn_is_silent_for_requests_enforce_would_serve(probe, monkeypatch, caplog, host, headers):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")
    factory, _ = probe
    path = "/discover" if headers.get("Origin") == "https://fiestaboard.app" else "/start"
    method = "GET" if path == "/discover" else "POST"
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        assert factory(host).request(method, path, headers=headers).status_code == 200
    assert _warnings(caplog) == []


def test_warn_keeps_the_v11_cors_default(monkeypatch):
    """An anonymous third-party dashboard keeps working until the operator opts in."""
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")
    settings = cors_settings()
    assert settings["allow_origins"] == ["*"]
    assert settings["allow_credentials"] is False


def test_warn_on_the_real_app_serves_and_logs(monkeypatch, caplog):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")
    client = TestClient(app, base_url="http://localhost:4420")
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        response = client.get("/health", headers=UNLISTED)
    assert response.status_code == 200
    assert len(_warnings(caplog)) == 1


# --- warn: Home Assistant ingress and OAuth returns -------------------------------------------


def test_warn_serves_ha_ingress_on_an_undeclared_host(probe, monkeypatch, caplog):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")
    factory, reached = probe
    client = factory("http://homeassistant.example:8123")
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        response = client.post("/start", headers={**INGRESS, "Origin": "http://homeassistant.example:8123"})
    assert response.status_code == 200
    assert reached == [("POST", "start")]
    [record] = _warnings(caplog)
    assert "FIESTABOARD_ALLOWED_HOSTS=homeassistant.example" in record.getMessage()


def test_warn_is_silent_for_ha_ingress_once_the_host_is_declared(probe, monkeypatch, caplog):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")
    monkeypatch.setenv("FIESTABOARD_ALLOWED_HOSTS", "homeassistant.example")
    factory, _ = probe
    client = factory("http://homeassistant.example:8123")
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        response = client.post("/start", headers={**INGRESS, "Origin": "http://homeassistant.example:8123"})
    assert response.status_code == 200
    assert _warnings(caplog) == []


@pytest.mark.parametrize("path", ["/oauth/callback", "/api/oauth/callback"])
def test_warn_is_silent_for_the_oauth_return(probe, monkeypatch, caplog, path):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")
    factory, reached = probe
    headers = {"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate"}
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        assert factory().get(path, headers=headers).status_code == 200
    assert reached == [("GET", path.lstrip("/"))]
    assert _warnings(caplog) == []


@pytest.mark.parametrize("mode, status", [("off", 200), ("warn", 200), ("enforce", 400)])
def test_oauth_return_to_an_undeclared_host_per_mode(probe, monkeypatch, mode, status):
    """The callback exemption covers the cross-site hop, never the Host check."""
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", mode)
    factory, _ = probe
    headers = {"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate"}
    assert factory("http://unlisted.example").get("/oauth/callback", headers=headers).status_code == status


# --- warn: cannot be log-spammed --------------------------------------------------------------


def test_warn_logs_one_address_once_per_window(probe, monkeypatch, caplog):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")
    now = [1000.0]
    monkeypatch.setattr(request_boundary, "_clock", lambda: now[0])
    factory, reached = probe
    client = factory()
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        for _ in range(50):
            client.post("/start", headers=UNLISTED)
        assert len(_warnings(caplog)) == 1
        now[0] += request_boundary.WARN_WINDOW_SECONDS - 1
        client.post("/start", headers=UNLISTED)
        assert len(_warnings(caplog)) == 1
        now[0] += 2
        client.post("/start", headers=UNLISTED)
        assert len(_warnings(caplog)) == 2
    assert len(reached) == 52


def test_warn_logs_each_distinct_address(probe, monkeypatch, caplog):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")
    factory, _ = probe
    client = factory()
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        client.post("/start", headers={"Origin": "https://one.example"})
        client.post("/start", headers={"Origin": "https://two.example"})
    assert len(_warnings(caplog)) == 2


def test_warn_bounds_logs_and_memory_under_a_flood_of_addresses(probe, monkeypatch, caplog):
    """A caller cycling Host values must not turn warn mode into a log or memory flood."""
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")
    monkeypatch.setattr(request_boundary, "_clock", lambda: 5000.0)
    limiter = request_boundary._warnings
    factory, reached = probe
    client = factory()
    flood = request_boundary.WARN_MAX_ADDRESSES * 4
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        for i in range(flood):
            client.get("/status", headers={"Host": f"h{i}.unlisted.example"})
    records = _warnings(caplog)
    assert len(reached) == flood
    assert len(records) == request_boundary.WARN_MAX_ADDRESSES + 1
    assert "suppressed" in records[-1].getMessage()
    assert len(limiter._seen) <= request_boundary.WARN_MAX_ADDRESSES


def test_warn_frees_room_for_new_addresses_once_old_ones_expire(probe, monkeypatch, caplog):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")
    now = [0.0]
    monkeypatch.setattr(request_boundary, "_clock", lambda: now[0])
    factory, _ = probe
    client = factory()
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        for i in range(request_boundary.WARN_MAX_ADDRESSES + 5):
            client.get("/status", headers={"Host": f"old{i}.unlisted.example"})
        before = len(_warnings(caplog))
        now[0] += request_boundary.WARN_WINDOW_SECONDS + 1
        client.get("/status", headers={"Host": "fresh.unlisted.example"})
    assert len(_warnings(caplog)) == before + 1
    assert "'fresh.unlisted.example'" in _warnings(caplog)[-1].getMessage()


def test_warn_truncates_and_escapes_logged_values(probe, monkeypatch, caplog):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")
    factory, _ = probe
    long_origin = "https://" + "a" * 500 + ".example"
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        factory().post("/start", headers={"Origin": long_origin})
    [record] = _warnings(caplog)
    message = record.getMessage()
    assert "a" * 500 not in message
    assert "\n" not in message


def test_the_default_mode_serves_and_logs_on_the_real_app(monkeypatch, caplog):
    """With the variable unset, an undeclared address is served, never refused."""
    monkeypatch.delenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", raising=False)
    client = TestClient(app, base_url="http://localhost:4420")
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        assert client.get("/health", headers={"Host": "nas.unlisted.example"}).status_code == 200
    assert len(_warnings(caplog)) == 1


# --- warn: every failed check is reported, so following the hint is enough --------------------


def test_warn_names_external_url_when_it_alone_fixes_host_and_origin(probe, monkeypatch, caplog):
    """TLS-terminating proxy: the app sees Host board.example, the browser sends https://board.example."""
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")
    factory, _ = probe
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        factory("http://board.example").post("/start", headers={"Origin": "https://board.example"})
    [record] = _warnings(caplog)
    message = record.getMessage()
    assert "set FIESTABOARD_EXTERNAL_URL=https://board.example" in message
    assert "hostname" in message and "origin" in message


def test_following_the_external_url_hint_satisfies_enforce(probe, monkeypatch):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "enforce")
    monkeypatch.setenv("FIESTABOARD_EXTERNAL_URL", "https://board.example")
    factory, reached = probe
    assert (
        factory("http://board.example").post("/start", headers={"Origin": "https://board.example"}).status_code == 200
    )
    assert reached == [("POST", "start")]


def test_warn_names_both_settings_when_host_and_origin_both_fail(probe, monkeypatch, caplog):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")
    factory, _ = probe
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        factory("http://hub.example").post("/start", headers={"Origin": "https://dashboard.example"})
    [record] = _warnings(caplog)
    message = record.getMessage()
    assert "FIESTABOARD_ALLOWED_HOSTS=hub.example" in message
    assert "https://dashboard.example to FIESTABOARD_CORS_ORIGINS" in message


def test_following_both_hints_satisfies_enforce(probe, monkeypatch):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "enforce")
    monkeypatch.setenv("FIESTABOARD_ALLOWED_HOSTS", "hub.example")
    monkeypatch.setenv("FIESTABOARD_CORS_ORIGINS", "https://dashboard.example")
    factory, _ = probe
    assert (
        factory("http://hub.example").post("/start", headers={"Origin": "https://dashboard.example"}).status_code == 200
    )


def test_warn_says_no_setting_allows_a_cross_site_request_without_origin(probe, monkeypatch, caplog):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")
    factory, _ = probe
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        factory().get("/docs", headers={"Sec-Fetch-Site": "cross-site"})
    [record] = _warnings(caplog)
    message = record.getMessage()
    assert "no setting can allow" in message
    assert "FIESTABOARD_CORS_ORIGINS" not in message


# --- hostnames with underscores, and settings entries that are dropped -------------------------


@pytest.mark.parametrize("mode, status", [("warn", 200), ("enforce", 200)])
def test_an_underscore_hostname_can_be_allowed(probe, monkeypatch, mode, status):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", mode)
    monkeypatch.setenv("FIESTABOARD_ALLOWED_HOSTS", "my_board.lan")
    factory, _ = probe
    assert (
        factory("http://my_board.lan:4420").post("/start", headers={"Origin": "http://my_board.lan:4420"}).status_code
        == status
    )


def test_an_undeclared_underscore_hostname_gets_the_allowed_hosts_hint(probe, monkeypatch, caplog):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")
    factory, _ = probe
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        factory("http://fiesta_board:3000").get("/status")
    [record] = _warnings(caplog)
    assert "FIESTABOARD_ALLOWED_HOSTS=fiesta_board" in record.getMessage()


def test_dropped_settings_entries_are_reported(monkeypatch, caplog):
    monkeypatch.setenv("FIESTABOARD_ALLOWED_HOSTS", "good.example, https://board.example,*")
    monkeypatch.setenv("FIESTABOARD_CORS_ORIGINS", "https://dashboard.example,*,dashboard2.example")
    monkeypatch.setenv("FIESTABOARD_EXTERNAL_URL", "https://example.com/fiesta")
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        request_boundary.report_discarded_settings()
    text = "\n".join(r.getMessage() for r in _warnings(caplog))
    for dropped in ("'https://board.example'", "'*'", "'dashboard2.example'", "'https://example.com/fiesta'"):
        assert dropped in text
    assert "'good.example'" not in text and "'https://dashboard.example'" not in text


def test_valid_settings_report_nothing(monkeypatch, caplog):
    monkeypatch.setenv("FIESTABOARD_ALLOWED_HOSTS", "good.example,my_board.lan")
    monkeypatch.setenv("FIESTABOARD_CORS_ORIGINS", "https://dashboard.example")
    monkeypatch.setenv("FIESTABOARD_EXTERNAL_URL", "https://board.example:8443")
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        request_boundary.report_discarded_settings()
    assert _warnings(caplog) == []


# --- WebSockets in every mode -------------------------------------------------------------------


# TestClient's WebSocket handshake always sends Host "testserver"; pin a real hub address
# so these tests judge the Origin, not TestClient's synthetic host.
WS_HOST = {"Host": "localhost:4420"}


@pytest.fixture
def ws_probe():
    from starlette.websockets import WebSocket

    accepted = []

    def client():
        built = FastAPI(middleware=list(app.user_middleware))

        @built.websocket("/ws")
        async def ws(websocket: WebSocket):
            await websocket.accept()
            accepted.append(True)
            await websocket.send_text("hi")
            await websocket.close()

        return TestClient(built)

    return client, accepted


@pytest.mark.parametrize("mode", ["off", "warn"])
def test_a_foreign_websocket_is_accepted_in_off_and_warn(ws_probe, monkeypatch, caplog, mode):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", mode)
    factory, accepted = ws_probe
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        for _ in range(2):
            with factory().websocket_connect("/ws", headers={**WS_HOST, **UNLISTED}) as ws:
                assert ws.receive_text() == "hi"
    assert accepted == [True, True]
    assert len(_warnings(caplog)) == (1 if mode == "warn" else 0)


def test_a_foreign_websocket_is_closed_with_1008_in_enforce(ws_probe, monkeypatch):
    from starlette.websockets import WebSocketDisconnect

    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "enforce")
    factory, accepted = ws_probe
    with pytest.raises(WebSocketDisconnect) as closed:
        with factory().websocket_connect("/ws", headers={**WS_HOST, **UNLISTED}):
            pass
    assert closed.value.code == 1008
    assert accepted == []


def test_a_same_origin_websocket_is_accepted_in_enforce(ws_probe, monkeypatch):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "enforce")
    factory, accepted = ws_probe
    with factory().websocket_connect("/ws", headers={**WS_HOST, "Origin": "http://localhost:4420"}) as ws:
        assert ws.receive_text() == "hi"
    assert accepted == [True]


# --- safety net ---------------------------------------------------------------------------------


def test_warn_serves_and_logs_once_if_the_check_itself_fails(probe, monkeypatch, caplog):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "warn")

    def broken(scope):
        raise RuntimeError("boom")

    monkeypatch.setattr(request_boundary, "evaluate", broken)
    factory, reached = probe
    client = factory()
    with caplog.at_level(logging.WARNING, logger=LOGGER):
        assert client.get("/status").status_code == 200
        assert client.get("/status").status_code == 200
    assert len(reached) == 2
    errors = [r for r in caplog.records if r.name == LOGGER and r.levelno >= logging.WARNING]
    assert len(errors) == 1
    assert "boom" in (errors[0].exc_text or "") or errors[0].exc_info


def test_off_never_runs_the_check(probe, monkeypatch):
    monkeypatch.setenv("FIESTABOARD_REQUEST_ADDRESS_POLICY", "off")

    def broken(scope):
        raise AssertionError("evaluate must not run in off mode")

    monkeypatch.setattr(request_boundary, "evaluate", broken)
    factory, reached = probe
    assert factory().get("/status").status_code == 200
    assert reached == [("GET", "status")]


def test_a_scope_without_a_scheme_is_judged_as_http():
    scope = {"type": "http", "method": "GET", "path": "/", "headers": [(b"host", b"localhost:4420")]}
    assert request_boundary.evaluate(scope) is None
