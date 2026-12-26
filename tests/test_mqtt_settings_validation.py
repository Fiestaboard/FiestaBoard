"""PUT /settings/mqtt validates the broker port and external URL (QA A8).

It accepted ``broker_port: 99999`` and ``external_url: "not a url"``. The
check is on write only: a value already stored keeps loading.
"""

from __future__ import annotations

from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(_isolated_data_dir):
    from src.api_server import app

    with patch("src.api_server._apply_mqtt_config"):
        yield TestClient(app)


@pytest.mark.parametrize("port", [0, -1, 65536, 99999])
def test_out_of_range_port_is_422(client, port):
    assert client.put("/settings/mqtt", json={"broker_port": port}).status_code == 422


@pytest.mark.parametrize("port", [1, 1883, 8883, 65535])
def test_valid_port_is_accepted(client, port):
    response = client.put("/settings/mqtt", json={"broker_port": port})
    assert response.status_code == 200
    assert response.json()["broker_port"] == port


@pytest.mark.parametrize("url", ["not a url", "ftp://example.com", "http://", "example.com", "x" * 3000])
def test_invalid_external_url_is_422(client, url):
    assert client.put("/settings/mqtt", json={"external_url": url}).status_code == 422


@pytest.mark.parametrize(
    "url", ["", "http://192.168.1.50:4420", "https://fiestaboard.example.com", "http://fiestaboard.local:4420/"]
)
def test_valid_external_url_is_accepted(client, url):
    response = client.put("/settings/mqtt", json={"external_url": url})
    assert response.status_code == 200
    assert response.json()["external_url"] == url


def test_a_bad_value_already_stored_still_loads(client):
    from src.settings.service import get_settings_service

    service = get_settings_service()
    service._mqtt.broker_port = 99999
    service._mqtt.external_url = "not a url"
    body = client.get("/settings/mqtt").json()
    assert (body["broker_port"], body["external_url"]) == (99999, "not a url")
