"""POST/PUT /schedules refuse unknown pages and absurd sun offsets (QA B7).

``POST /schedules {"page_id": "nope"}`` answered 201, and
``start_sun_offset: 99999`` was accepted. The "unresolvable pages pass"
leniency in ``_validate_page_size`` is about the size check (#1245): it kept
installs with no boards configured working, not about letting a schedule name
a page that does not exist.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(_isolated_data_dir):
    from src.api_server import app

    return TestClient(app)


@pytest.fixture
def page_id(client):
    created = client.post("/v1/pages", json={"name": "Sched", "type": "template", "template": ["HI"]})
    assert created.status_code == 201, created.text
    return created.json()["id"]


def _entry(page, **extra):
    return {"page_id": page, "start_time": "08:00", "end_time": "09:00", **extra}


def test_a_real_page_is_scheduled(client, page_id):
    response = client.post("/v1/schedules", json=_entry(page_id))
    assert response.status_code == 201, response.text


def test_unknown_page_is_400_on_create(client):
    response = client.post("/v1/schedules", json=_entry("nope"))
    assert response.status_code == 400
    assert response.json()["detail"] == "Page not found: nope"


def test_unknown_collection_is_400_on_create(client):
    response = client.post("/v1/schedules", json=_entry("collection:nope"))
    assert response.status_code == 400
    assert response.json()["detail"] == "Collection not found: collection:nope"


def test_unknown_page_is_400_on_update(client, page_id):
    schedule_id = client.post("/v1/schedules", json=_entry(page_id)).json()["id"]
    response = client.put(f"/v1/schedules/{schedule_id}", json={"page_id": "nope"})
    assert response.status_code == 400
    assert client.get(f"/v1/schedules/{schedule_id}").json()["page_id"] == page_id


@pytest.mark.parametrize("field", ["start_sun_offset", "end_sun_offset"])
@pytest.mark.parametrize("offset", [99999, -99999, 721, -721])
def test_out_of_range_sun_offset_is_422_on_create(client, page_id, field, offset):
    body = _entry(page_id, start_type="sunrise", end_type="sunset", **{field: offset})
    assert client.post("/v1/schedules", json=body).status_code == 422


@pytest.mark.parametrize("offset", [720, -720, 30, 0])
def test_sun_offset_within_twelve_hours_is_accepted(client, page_id, offset):
    body = _entry(page_id, start_type="sunrise", start_sun_offset=offset)
    assert client.post("/v1/schedules", json=body).status_code == 201


def test_out_of_range_sun_offset_is_422_on_update(client, page_id):
    schedule_id = client.post("/v1/schedules", json=_entry(page_id)).json()["id"]
    assert client.put(f"/v1/schedules/{schedule_id}", json={"start_sun_offset": 99999}).status_code == 422
