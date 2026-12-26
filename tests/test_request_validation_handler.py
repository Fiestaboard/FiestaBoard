"""The app-level 422 handler: bounded, and never echoes what was submitted.

QA fuzz of v11 (C3): a JSON body nested ~1000 levels deep made FastAPI's
default ``RequestValidationError`` handler re-encode the raw input through
``jsonable_encoder``, which recursed until ``RecursionError`` and answered 500
— on every JSON-body route, including the unauthenticated login and setup
routes, each request writing ~21 KB of traceback to the log.

C9: the default handler also echoed the submitted value (``input``) in the 422
body, so a malformed login reflected the password back.
"""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from src.api_server import app
from src.auth import routes as auth_routes
from src.auth import service as auth_service


@pytest.fixture
def client(tmp_path, monkeypatch):
    fresh = auth_service.AuthService(auth_file=tmp_path / "auth.json")
    monkeypatch.setattr(auth_service, "_service", fresh)
    auth_routes._FAILED_ATTEMPTS.clear()
    monkeypatch.setenv("FIESTABOARD_AUTH_ENABLED", "true")
    yield TestClient(app, raise_server_exceptions=False)
    monkeypatch.setattr(auth_service, "_service", None)


def _nested(depth: int) -> str:
    return "[" * depth + "]" * depth


@pytest.mark.parametrize("depth", [900, 1000, 5000, 20000])
def test_deeply_nested_login_body_is_rejected_with_422_not_500(client, depth):
    resp = client.post(
        "/auth/login",
        content=_nested(depth),
        headers={"content-type": "application/json"},
    )
    assert resp.status_code == 422, resp.text[:300]
    assert isinstance(resp.json()["detail"], list)


def test_deeply_nested_field_value_is_rejected_with_422_not_500(client):
    body = '{"username": "admin", "password": ' + _nested(3000) + "}"
    resp = client.post("/auth/login", content=body, headers={"content-type": "application/json"})
    assert resp.status_code == 422, resp.text[:300]


def test_validation_422_does_not_echo_the_submitted_password(client):
    secret = "hunter2-not-a-real-password"
    # password must be a string: a dict fails validation with the dict as input
    resp = client.post("/auth/login", json={"username": "admin", "password": {"pw": secret}})
    assert resp.status_code == 422
    assert secret not in resp.text


def test_validation_422_entries_never_carry_the_input(client):
    resp = client.post("/auth/login", json={"username": "admin", "password": 12345})
    assert resp.status_code == 422
    detail = resp.json()["detail"]
    assert detail, "expected at least one error entry"
    for entry in detail:
        assert {"loc", "msg", "type"} <= set(entry) <= {"loc", "msg", "type", "ctx"}
        assert isinstance(entry["loc"], list)


def test_validation_422_keeps_scalar_ctx_only(client):
    # max_length is a schema fact the client can use; the input never rides along.
    resp = client.post("/auth/login", json={"username": "admin", "password": "x" * 5000})
    assert resp.status_code == 422
    (entry,) = resp.json()["detail"]
    assert entry["ctx"] == {"max_length": 1024}
    assert "x" * 50 not in resp.text


def test_validation_422_keeps_field_locations_for_the_web_client(client):
    resp = client.post("/auth/login", json={"username": "admin"})
    assert resp.status_code == 422
    locs = [tuple(e["loc"]) for e in resp.json()["detail"]]
    assert ("body", "password") in locs


def test_malformed_json_still_422(client):
    resp = client.post("/auth/login", content="{not json", headers={"content-type": "application/json"})
    assert resp.status_code == 422
    json.dumps(resp.json())  # serialisable, list-shaped
    assert isinstance(resp.json()["detail"], list)
