"""PUT /settings/board validates each board entry it changes (coordinator item).

``{"boards": [{..., "device_type": 12345, "name": null}]}`` was stored, and
then GET /v1/boards/{id} answered 500 on every poll because BoardSummary
could not be built. Entries are checked only where they differ from what is
stored, so a UI that echoes every board back (including an old odd one) can
still save; and the v1 summary tolerates a bad record already on disk.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(_isolated_data_dir):
    from src.api_server import app

    return TestClient(app)


def _boards(client):
    return client.get("/settings/board").json()["boards"]


def _put(client, boards):
    return client.put("/settings/board", json={"boards": boards})


@pytest.mark.parametrize(
    ("field", "value"),
    [("device_type", 12345), ("device_type", None), ("name", None), ("name", "   "), ("name", 7), ("output", 3)],
)
def test_a_bad_field_on_a_board_is_422_with_its_location(client, field, value):
    boards = _boards(client)
    boards[0][field] = value
    response = _put(client, boards)
    assert response.status_code == 422, response.text
    locs = [e["loc"] for e in response.json()["detail"]]
    assert ["body", "boards", 0, field] in locs


def test_an_unknown_output_is_422(client):
    boards = _boards(client)
    boards[0]["output"] = "no-such-output"
    response = _put(client, boards)
    assert response.status_code == 422
    assert ["body", "boards", 0, "output"] in [e["loc"] for e in response.json()["detail"]]


def test_echoing_the_stored_boards_back_saves(client):
    assert _put(client, _boards(client)).status_code == 200


def test_renaming_a_board_saves_the_trimmed_name(client):
    boards = _boards(client)
    boards[0]["name"] = "  Kitchen  "
    response = _put(client, boards)
    assert response.status_code == 200, response.text
    assert response.json()["boards"][0]["name"] == "Kitchen"


def test_an_unchanged_odd_record_does_not_block_the_save(client):
    from src.settings.service import get_settings_service

    service = get_settings_service()
    service._board.boards[0]["name"] = ""
    boards = _boards(client)
    assert boards[0]["name"] == ""
    assert _put(client, boards).status_code == 200


def test_v1_board_summary_tolerates_a_bad_stored_record(client):
    from src.settings.service import get_settings_service

    service = get_settings_service()
    board = service._board.boards[0]
    board["device_type"] = 12345
    board["name"] = None
    response = client.get(f"/v1/boards/{board['id']}")
    assert response.status_code == 200, response.text
    body = response.json()
    assert isinstance(body["name"], str) and body["name"]
    assert isinstance(body["device_type"], str)
    assert client.get("/v1/boards").status_code == 200
