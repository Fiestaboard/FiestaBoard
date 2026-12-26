"""PUT /settings/silence-schedule refuses a page that does not exist (walk S-f).

``{"mode": "page", "page_id": "nope"}`` answered 200 and stored the ref, so the
board went to a page that is not there when the window opened. Schedules have
refused unknown pages since QA B7 (#2740); the Silence Schedule now does the
same, with the same 400.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

BASE = {"enabled": True, "start_time": "04:00+00:00", "end_time": "05:00+00:00"}


@pytest.fixture
def client(_isolated_data_dir):
    from src.api_server import app

    return TestClient(app)


@pytest.fixture
def page_id(client):
    created = client.post("/v1/pages", json={"name": "Night", "type": "template", "template": ["NIGHT"]})
    assert created.status_code == 201, created.text
    return created.json()["id"]


def test_unknown_page_is_400_in_page_mode(client):
    response = client.put("/settings/silence-schedule", json={**BASE, "mode": "page", "page_id": "nope"})
    assert response.status_code == 400
    assert response.json()["detail"] == "Page not found: nope"


def test_unknown_page_is_not_stored(client, page_id):
    assert (
        client.put("/settings/silence-schedule", json={**BASE, "mode": "page", "page_id": page_id}).status_code == 200
    )
    client.put("/settings/silence-schedule", json={**BASE, "mode": "page", "page_id": "nope"})
    assert client.get("/silence-status").json()["page_id"] == page_id


def test_unknown_collection_is_400_in_page_mode(client):
    response = client.put("/settings/silence-schedule", json={**BASE, "mode": "page", "page_id": "collection:nope"})
    assert response.status_code == 400
    assert response.json()["detail"] == "Collection not found: collection:nope"


def test_a_real_page_is_accepted(client, page_id):
    response = client.put("/settings/silence-schedule", json={**BASE, "mode": "page", "page_id": page_id})
    assert response.status_code == 200, response.text
    assert response.json()["config"]["page_id"] == page_id


def test_a_kept_page_choice_does_not_block_another_mode(client):
    # Outside page mode the page_id is only a remembered choice for toggling
    # back; a page deleted since must not block saving the times.
    response = client.put("/settings/silence-schedule", json={**BASE, "mode": "freeze", "page_id": "gone"})
    assert response.status_code == 200
