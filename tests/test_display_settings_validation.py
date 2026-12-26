"""PUT /settings/display rejects values it does not recognise (QA C11).

``{"board_flap_speed": "fast"}`` answered 200 and silently stored
``"standard"``: the caller was told it worked and got something else. The
service's lenient coercion stays for values already stored (read side); the
write model now refuses unknown names with 422.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(_isolated_data_dir):
    from src.api_server import app

    return TestClient(app)


@pytest.mark.parametrize(
    "body",
    [
        {"board_flap_speed": "fast"},
        {"board_flap_speed": ""},
        {"board_flap_speed": True},
        {"board_flap_speed": "inf"},
        {"board_flap_speed": "nan"},
        {"board_animations": "sometimes"},
        {"site_animations": "maybe"},
    ],
)
def test_unknown_display_values_are_422(client, body):
    assert client.put("/settings/display", json=body).status_code == 422


def test_unknown_flap_speed_does_not_change_the_stored_value(client):
    assert client.put("/settings/display", json={"board_flap_speed": "relaxed"}).status_code == 200
    client.put("/settings/display", json={"board_flap_speed": "fast"})
    assert client.get("/settings/display").json()["board_flap_speed"] == "relaxed"


@pytest.mark.parametrize(
    ("value", "stored"),
    [("hardware", "hardware"), ("Quick", "quick"), ("standard", "standard"), (120, 120), ("120", 120), (5, 8)],
)
def test_known_flap_speeds_are_accepted(client, value, stored):
    response = client.put("/settings/display", json={"board_flap_speed": value})
    assert response.status_code == 200
    assert response.json()["board_flap_speed"] == stored


@pytest.mark.parametrize(("field", "value"), [("board_animations", "desktop"), ("site_animations", "off")])
def test_known_animation_values_are_accepted(client, field, value):
    response = client.put("/settings/display", json={field: value})
    assert response.status_code == 200
    assert response.json()[field] == value
