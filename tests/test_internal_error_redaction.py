"""5xx bodies carry a generic message and a reference, never ``str(e)`` (QA C2, C7).

Handlers answered ``HTTPException(500, detail=str(e))``: an upstream
``requests`` error puts the URL in its message, query string and API key
included, so the key went to the caller and, through ``exc_info``, into the
log. And a handler whose ``except Exception`` caught its own 400 re-wrapped it
as ``"500: 400: ..."``.
"""

from __future__ import annotations

import logging
from unittest.mock import Mock, patch

import pytest
import requests
from fastapi import HTTPException
from fastapi.testclient import TestClient

from src.api_errors import internal_error, redact_secrets

SECRET = "sk_test_not_a_real_key_123"
URL = f"https://api.example.com/v1/search?q=goog&apikey={SECRET}&format=json"


@pytest.mark.parametrize(
    ("text", "kept"),
    [
        (f"GET {URL} failed", "q=goog"),
        (f"https://x.example/?api_key={SECRET}", "https://x.example/?api_key="),
        (f"https://x.example/?token={SECRET}#frag", "#frag"),
        (f"https://x.example/?access_token={SECRET}", "access_token="),
        (f"https://x.example/?key={SECRET}&other=1", "other=1"),
        (f"https://x.example/?API_KEY={SECRET}", "API_KEY="),
        (f"('Connection aborted.', '/v1/search?apikey={SECRET}')", "Connection aborted"),
    ],
)
def test_redact_secrets_masks_credential_query_params(text, kept):
    redacted = redact_secrets(text)
    assert SECRET not in redacted
    assert kept in redacted


def test_redact_secrets_leaves_ordinary_params():
    assert redact_secrets("https://x.example/?q=goog&limit=10") == "https://x.example/?q=goog&limit=10"


def test_internal_error_detail_is_generic_with_a_reference(caplog):
    exc = requests.exceptions.ConnectionError(f"Max retries exceeded with url: {URL}")
    with caplog.at_level(logging.ERROR):
        http = internal_error(exc, "Stock search")
    assert http.status_code == 500
    assert SECRET not in http.detail
    assert "api.example.com" not in http.detail
    assert "ref " in http.detail
    ref = http.detail.rsplit("ref ", 1)[1].rstrip(")")
    logged = "\n".join(r.getMessage() for r in caplog.records)
    assert ref in logged
    assert SECRET not in logged
    assert "api.example.com" in logged  # the log keeps the useful part


def test_internal_error_passes_an_http_exception_through():
    original = HTTPException(status_code=400, detail="MUNI API key not configured")
    assert internal_error(original, "Muni stop list") is original


def test_internal_error_status_can_be_upstream():
    assert internal_error(RuntimeError("boom"), "Geocoding", status_code=503).status_code == 503


@pytest.fixture
def client():
    from src.api_server import app

    return TestClient(app, raise_server_exceptions=False)


# GET /stocks/search and GET /transit/cache/status, which these two drove, were
# retired in v11 (#1915, 410 Gone). The same internal_error() path is pinned
# through live handlers: an upstream requests error quoting its URL, and an
# exception whose text must not be echoed.


def test_upstream_failure_does_not_leak_the_upstream_url(client, caplog):
    boom = requests.exceptions.HTTPError(f"401 Client Error: Unauthorized for url: {URL}")
    ha = Mock(base_url="https://api.example.com", headers={}, timeout=5)
    with (
        patch("src.utils.home_assistant.get_home_assistant_source", return_value=ha),
        patch("requests.get", side_effect=boom),
        caplog.at_level(logging.ERROR),
    ):
        response = client.get("/home-assistant/entities")
    assert response.status_code == 503
    assert SECRET not in response.text
    assert "api.example.com" not in response.text
    assert SECRET not in "\n".join(r.getMessage() for r in caplog.records)


def test_cache_status_does_not_echo_the_exception(client):
    board = Mock()
    board.get_cache_status.side_effect = RuntimeError(f"fetch {URL}")
    with patch("src.debug.routes.runtime._get_board_client", return_value=board):
        response = client.get("/debug/cache-status")
    assert response.status_code == 500
    assert SECRET not in response.text
