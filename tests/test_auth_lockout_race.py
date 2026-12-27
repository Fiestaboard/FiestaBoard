"""The sign-in lockout holds under concurrency (QA C5).

The limit is 10 failed attempts per address per 60 s. The throttle checked the
count *before* the slow password hash and recorded the failure *after* it, so
60 concurrent wrong passwords all passed the check while the count was still
zero: the live QA run saw 48 of them reach the hash. The attempt has to be
reserved atomically before hashing.
"""

from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

from src.api_server import app
from src.auth import routes as auth_routes
from src.auth import service as auth_service

PASSWORD = "correct-password"


@pytest.fixture
def svc(tmp_path, monkeypatch):
    fresh = auth_service.AuthService(auth_file=tmp_path / "auth.json")
    fresh.create_initial_user("admin", PASSWORD)
    monkeypatch.setattr(auth_service, "_service", fresh)
    monkeypatch.setenv("FIESTABOARD_AUTH_ENABLED", "true")
    monkeypatch.delenv("FIESTABOARD_MCP_TOKEN", raising=False)
    auth_routes._FAILED_ATTEMPTS.clear()
    yield fresh
    auth_routes._FAILED_ATTEMPTS.clear()
    monkeypatch.setattr(auth_service, "_service", None)


def test_concurrent_wrong_passwords_cannot_exceed_the_lockout_threshold(svc, monkeypatch):
    real_authenticate = svc.authenticate
    hashed = []
    lock = threading.Lock()

    def slow_authenticate(username, password, **kwargs):
        with lock:
            hashed.append(password)
        time.sleep(0.3)  # the password hash is the slow step the race lives in
        return real_authenticate(username, password, **kwargs)

    monkeypatch.setattr(svc, "authenticate", slow_authenticate)
    client = TestClient(app, raise_server_exceptions=False)

    def attempt(i):
        return client.post("/auth/login", json={"username": "admin", "password": f"wrong-{i}"}).status_code

    with ThreadPoolExecutor(max_workers=30) as pool:
        codes = list(pool.map(attempt, range(30)))

    assert len(hashed) <= auth_routes._LOCKOUT_THRESHOLD, (len(hashed), codes)
    assert codes.count(401) <= auth_routes._LOCKOUT_THRESHOLD
    assert codes.count(429) >= 30 - auth_routes._LOCKOUT_THRESHOLD


def test_a_correct_password_after_failures_clears_the_count(svc):
    client = TestClient(app)
    for i in range(3):
        assert client.post("/auth/login", json={"username": "admin", "password": f"x{i}"}).status_code == 401
    assert client.post("/auth/login", json={"username": "admin", "password": PASSWORD}).status_code == 200
    assert auth_routes._FAILED_ATTEMPTS.get("testclient", []) == []


def test_successful_sign_ins_do_not_count_toward_the_lockout(svc):
    client = TestClient(app)
    for _ in range(auth_routes._LOCKOUT_THRESHOLD + 2):
        assert client.post("/auth/login", json={"username": "admin", "password": PASSWORD}).status_code == 200


def test_eleventh_sequential_wrong_password_is_locked_out(svc):
    client = TestClient(app)
    for i in range(auth_routes._LOCKOUT_THRESHOLD):
        assert client.post("/auth/login", json={"username": "admin", "password": f"x{i}"}).status_code == 401
    assert client.post("/auth/login", json={"username": "admin", "password": PASSWORD}).status_code == 429
