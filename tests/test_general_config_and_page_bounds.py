"""Write-side bounds on PUT /config/general and page create/update (QA C6).

The fuzz stored ``timezone: "qa-f"``, an unknown ``output_target`` and
``date_format``, ``refresh_interval_seconds: 1`` and a 900 KB
``welcome_message``; page create stored 900 KB ``display_type`` and
``transition_strategy`` strings. Validation is on write only: GET of a value
stored before keeps working.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

BIG = "x" * 900_000


@pytest.fixture
def client(_isolated_data_dir):
    from src.api_server import app

    return TestClient(app)


@pytest.mark.parametrize(
    "body",
    [
        {"timezone": "qa-f"},
        {"timezone": "Not/AZone"},
        {"timezone": ""},
        {"output_target": "qa-f"},
        {"date_format": "qa-f"},
        {"time_format": "qa-f"},
        {"refresh_interval_seconds": 1},
        {"refresh_interval_seconds": 0},
        {"refresh_interval_seconds": 10**9},
        {"welcome_message": BIG},
        {"instance_name": BIG},
    ],
)
def test_general_config_rejects_bad_values(client, body):
    assert client.put("/config/general", json=body).status_code == 422


@pytest.mark.parametrize(
    "body",
    [
        {"timezone": "America/Los_Angeles"},
        {"timezone": "UTC"},
        {"timezone": "Europe/London"},
        {"output_target": "both"},
        {"date_format": "YYYY-MM-DD"},
        {"date_format": "DD/MM/YYYY"},
        {"time_format": "24h"},
        {"refresh_interval_seconds": 300},
        {"welcome_message": "{63} HELLO FROM THE KITCHEN {63}"},
        {"welcome_message": ""},
        {"instance_name": "Kitchen board"},
        {"instance_name": "Kitchen board", "timezone": "America/New_York"},
    ],
)
def test_general_config_accepts_what_the_ui_sends(client, body):
    response = client.put("/config/general", json=body)
    assert response.status_code == 200, response.text
    for key, value in body.items():
        assert response.json()[key] == value


@pytest.mark.parametrize("zone", ["Asia/Calcutta", "US/Pacific", "Europe/Kiev", "Asia/Saigon", "GMT", "Etc/UTC"])
def test_general_config_accepts_legacy_zone_aliases(client, zone):
    # Browsers (Chrome's ICU in particular) still report legacy names like
    # Asia/Calcutta. Debian's slim tzdata dropped these links (tzdata-legacy);
    # they load from the pip ``tzdata`` package, today a transitive
    # requirement (icalendar, python-dateutil). This pins that they load.
    response = client.put("/config/general", json={"timezone": zone})
    assert response.status_code == 200, response.text
    assert response.json()["timezone"] == zone


def test_a_bad_timezone_already_stored_still_reads(client):
    from src.config_manager import get_config_manager

    manager = get_config_manager()
    general = manager.get_general()
    general["timezone"] = "qa-f"
    general["date_format"] = "qa-f"
    assert manager.set_general(general)
    response = client.get("/config/general")
    assert response.status_code == 200
    assert response.json()["timezone"] == "qa-f"


def _page(**extra):
    return {"name": "Bounds", "type": "template", "template": ["HELLO"], **extra}


@pytest.mark.parametrize("field", ["display_type", "transition_strategy"])
def test_page_create_rejects_huge_identifier_strings(client, field):
    assert client.post("/v1/pages", json=_page(**{field: BIG})).status_code == 422


@pytest.mark.parametrize("field", ["display_type", "transition_strategy"])
def test_page_update_rejects_huge_identifier_strings(client, field):
    created = client.post("/v1/pages", json=_page())
    assert created.status_code == 201, created.text
    page_id = created.json()["id"]
    assert client.put(f"/v1/pages/{page_id}", json={field: BIG}).status_code == 422


def test_page_create_accepts_a_built_in_transition(client):
    response = client.post("/v1/pages", json=_page(transition_strategy="column"))
    assert response.status_code == 201, response.text
