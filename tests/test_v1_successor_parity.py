"""Two things the retired routes did that their ``/v1`` successors must keep.

A ``successor-version`` link promises that following it loses nothing. When
#1941's routes were retired, two gaps turned up in the successors:

* ``GET /pages?tag=`` filtered by tag (H9c); ``GET /v1/pages`` ignored it.
* ``GET /displays/{type}`` built a plugin's board rendering on a worker
  thread; ``GET /v1/plugins/{id}/data`` built the same fallback rendering on
  the event loop, stalling every other request while a plugin fetched.
"""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(_isolated_data_dir):
    from src.api_server import app

    return TestClient(app)


def test_v1_pages_filters_by_tag_like_the_retired_list_did(client):
    tagged = client.post("/v1/pages", json={"name": "a", "type": "template", "template": ["A"], "tags": ["Morning"]})
    untagged = client.post("/v1/pages", json={"name": "b", "type": "template", "template": ["B"]})
    assert tagged.status_code == 201, tagged.text
    assert untagged.status_code == 201, untagged.text

    response = client.get("/v1/pages", params={"tag": "morning"})

    assert response.status_code == 200, response.text
    assert [p["id"] for p in response.json()["pages"]] == [tagged.json()["id"]]
    assert response.json()["total"] == 1


def test_v1_plugin_data_builds_its_fallback_rendering_off_the_event_loop(client, monkeypatch):
    """A plugin with no ``formatted_lines`` falls back to the display service."""
    import src.plugins.routes as plugins_routes
    from src.displays.service import DisplayResult, DisplayService

    async def fetch_data(_plugin_id):
        return SimpleNamespace(available=True, formatted_lines=None, data={"x": 1}, error=None)

    monkeypatch.setattr(plugins_routes, "_require_plugin_system", lambda: None)
    monkeypatch.setattr(plugins_routes, "_plugin_service", lambda: SimpleNamespace(fetch_data=fetch_data))

    on_loop: list[bool] = []

    def get_display(self, display_type):
        try:
            asyncio.get_running_loop()
            on_loop.append(True)
        except RuntimeError:
            on_loop.append(False)
        return DisplayResult(display_type=display_type, formatted="ONE\nTWO", raw={}, available=True)

    monkeypatch.setattr(DisplayService, "get_display", get_display)

    response = client.get("/v1/plugins/date_time/data")

    assert response.status_code == 200, response.text
    assert response.json()["lines"] == ["ONE", "TWO"]
    assert on_loop == [False], "the display fallback ran on the event loop thread"
