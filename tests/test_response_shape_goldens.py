"""Response-shape golden tests for the pages / schedules / collections domains,
extended to the plugins domain for issue #1757.

Issue #1756 moves the first three route families out of ``src/api_server.py``
into per-domain routers; #1757 does the same for the ``/plugins`` family. The move must be behavior-preserving, and the classic way
such a refactor goes wrong is subtle: a handler keeps its path but changes a
status code, drops a response key, or stops seeing a monkeypatched helper.

These tests drive every endpoint of the three domains through a seeded
``TestClient`` scenario and snapshot ``{method, path_template, status, shape}``
into ``tests/golden/responses/<domain>.json``, where ``shape`` is the response
JSON with every value replaced by its type name (dict keys are kept, values
become ``"str"`` / ``"int"`` / ``"float"`` / ``"bool"`` / ``"null"``, lists map
element-wise). Shapes, not values — so ids and timestamps don't churn — but the
scenarios are deterministic, so status codes and key sets are exact.

Regenerating the golden files
-----------------------------
Only when a response change is intentional (it never is in a pure-move PR)::

    RECORD_RESPONSE_GOLDEN=1 pytest tests/test_response_shape_goldens.py

then review ``git diff tests/golden/responses/`` line by line.
"""

from __future__ import annotations

import json
import os
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import Mock, patch
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from src.api_server import app

GOLDEN_DIR = Path(__file__).parent / "golden" / "responses"

RECORD = os.environ.get("RECORD_RESPONSE_GOLDEN") == "1"

REGENERATE_HINT = (
    "Response shapes drifted from tests/golden/responses/. In a pure-move "
    "refactor this is a regression — fix the code. If the change is "
    "intentional, regenerate with:\n"
    "    RECORD_RESPONSE_GOLDEN=1 pytest tests/test_response_shape_goldens.py\n"
    "then review `git diff tests/golden/responses/` line by line."
)

# ---------------------------------------------------------------------------
# Route scope: exactly the routes issue #1756 moves, per domain.
# /pages/ai/* stays behind deliberately — it is AI-domain surface that shares
# the AI semaphore/throttle helpers with /ai/* and moves with them later.
# ---------------------------------------------------------------------------

PAGES_ROUTES = {
    ("GET", "/v1/pages"),
    ("GET", "/pages/current-display"),
    ("POST", "/v1/pages"),
    ("GET", "/v1/pages/{page_id}"),
    ("PUT", "/v1/pages/{page_id}"),
    ("DELETE", "/v1/pages/{page_id}"),
    ("GET", "/pages/{page_id}/share"),
    ("POST", "/pages/import/preview"),
    ("POST", "/pages/import"),
    ("GET", "/staff-picks"),
    ("GET", "/staff-picks/{pick_id}/share"),
    ("POST", "/pages/{page_id}/preview"),
    ("POST", "/pages/preview/batch"),
    ("GET", "/pages/cache/stats"),
    ("POST", "/pages/cache/clear"),
    ("POST", "/pages/{page_id}/send"),
}

SCHEDULES_ROUTES = {
    ("GET", "/v1/schedules"),
    ("POST", "/v1/schedules"),
    ("GET", "/schedules/active/page"),
    ("POST", "/schedules/validate"),
    ("GET", "/schedules/default-page"),
    ("PUT", "/schedules/default-page"),
    ("GET", "/schedules/enabled"),
    ("PUT", "/schedules/enabled"),
    ("GET", "/v1/schedules/{schedule_id}"),
    ("PUT", "/v1/schedules/{schedule_id}"),
    ("DELETE", "/v1/schedules/{schedule_id}"),
}

COLLECTIONS_ROUTES = {
    ("GET", "/v1/collections"),
    ("POST", "/v1/collections"),
    ("GET", "/v1/collections/{collection_id}"),
    ("PUT", "/v1/collections/{collection_id}"),
    ("DELETE", "/v1/collections/{collection_id}"),
}

# The /plugins family issue #1757 moves. Deliberately excluded, other domains:
# /settings/plugins (settings), /triggers.
# The system-update family issue #1758 moves: update check / status / apply /
# rollback / auto-toggle, the sidecar-proxied restart + shutdown actions, and
# the version endpoint. Deliberately excluded, other domains: /system/wifi/*
# (network), /hdmi/* (kiosk), /debug/system-info (debug).
SYSTEM_ROUTES = {
    ("GET", "/version"),
    ("GET", "/system/update-check"),
    ("GET", "/system/update/status"),
    ("POST", "/system/update"),
    ("POST", "/system/update/rollback"),
    ("POST", "/system/update/auto"),
    ("POST", "/system/restart"),
    ("POST", "/system/shutdown"),
}

# The saved-chat store behind the FiestaBot drawer's History view (#2022).
AI_CONVERSATIONS_ROUTES = {
    ("GET", "/ai/conversations"),
    ("DELETE", "/ai/conversations"),
    ("GET", "/ai/conversations/{conversation_id}"),
    ("PUT", "/ai/conversations/{conversation_id}"),
    ("PATCH", "/ai/conversations/{conversation_id}"),
    ("DELETE", "/ai/conversations/{conversation_id}"),
    ("GET", "/ai/conversations/{conversation_id}/export"),
}

PLUGINS_ROUTES = {
    ("GET", "/plugins"),
    ("GET", "/v1/variables"),
    ("GET", "/plugins/errors"),
    ("GET", "/plugins/registry"),
    ("GET", "/plugins/updates"),
    ("GET", "/v1/plugins/{plugin_id}"),
    ("GET", "/plugins/{plugin_id}/manifest"),
    ("PATCH", "/v1/plugins/{plugin_id}"),
    ("GET", "/v1/plugins/{plugin_id}/data"),
    ("GET", "/plugins/{plugin_id}/variables"),
    ("POST", "/plugins/{plugin_id}/options/{options_id}"),
    ("GET", "/plugins/{plugin_id}/demo-page"),
    ("POST", "/plugins/{plugin_id}/demo-page"),
    ("GET", "/plugins/{plugin_id}/instances"),
    ("POST", "/plugins/{plugin_id}/instances"),
    ("DELETE", "/plugins/{plugin_id}/instances/{instance_label}"),
    ("POST", "/plugins/{plugin_id}/receive"),
    ("POST", "/plugins/registry/{plugin_id}/install"),
    ("POST", "/plugins/install"),
    ("DELETE", "/plugins/{plugin_id}/uninstall"),
    ("POST", "/plugins/updates/check"),
    ("POST", "/plugins/{plugin_id}/update"),
    ("POST", "/plugins/updates/apply"),
}


# ---------------------------------------------------------------------------
# Shape machinery
# ---------------------------------------------------------------------------


def shape_of(value: Any) -> Any:
    """Recursively replace JSON values with their type names.

    Dict keys are preserved (they are part of the contract); values become
    type-name strings; lists map element-wise. ``bool`` must be checked
    before ``int`` (bool is an int subclass).
    """
    if isinstance(value, dict):
        return {key: shape_of(value[key]) for key in sorted(value)}
    if isinstance(value, list):
        return [shape_of(item) for item in value]
    if isinstance(value, bool):
        return "bool"
    if isinstance(value, int):
        return "int"
    if isinstance(value, float):
        return "float"
    if isinstance(value, str):
        return "str"
    if value is None:
        return "null"
    return type(value).__name__  # pragma: no cover - JSON has no other types


def _normalize_keys(value: Any, id_map: dict[str, str]) -> Any:
    """Replace scenario-generated ids appearing as *dict keys* with stable
    placeholders (e.g. the page-id keys of ``POST /pages/preview/batch``).

    Values don't need this — ``shape_of`` reduces them to type names.
    """
    if isinstance(value, dict):
        return {id_map.get(k, k): _normalize_keys(v, id_map) for k, v in value.items()}
    if isinstance(value, list):
        return [_normalize_keys(item, id_map) for item in value]
    return value


class Recorder:
    """Hits endpoints through a TestClient and records response shapes."""

    def __init__(self, client: TestClient) -> None:
        self.client = client
        self.records: list[dict[str, Any]] = []
        self.id_map: dict[str, str] = {}

    def hit(
        self,
        label: str,
        method: str,
        path_template: str,
        *,
        path_params: dict[str, str] | None = None,
        json_body: Any = None,
        params: dict[str, str] | None = None,
    ) -> Any:
        path = path_template
        for name, value in (path_params or {}).items():
            path = path.replace("{" + name + "}", value)
        response = self.client.request(method, path, json=json_body, params=params)
        try:
            body = response.json()
        except ValueError:  # pragma: no cover - all these endpoints return JSON
            body = None
        self.records.append(
            {
                "label": label,
                "method": method,
                "path_template": path_template,
                "status": response.status_code,
                "shape": shape_of(_normalize_keys(body, self.id_map)),
            }
        )
        return body

    def covered_routes(self) -> set[tuple[str, str]]:
        return {(r["method"], r["path_template"]) for r in self.records}


def _assert_matches_golden(domain: str, recorder: Recorder, expected_routes: set[tuple[str, str]]) -> None:
    """Full-scope + golden-equality assertion shared by the three tests."""
    # Every route in scope is exercised, and nothing out of scope sneaks in.
    assert recorder.covered_routes() == expected_routes, (
        f"{domain} scenario coverage drifted from the #1756 move scope."
    )
    # Every scoped route actually exists on the app with that method. Reuse
    # the inventory walker — FastAPI >= 0.130 hides include_router() routes
    # behind _IncludedRouter nodes, which it knows how to flatten.
    from tests.test_route_inventory import build_route_inventory

    app_routes = {(method, record["path"]) for record in build_route_inventory() for method in record["methods"]}
    missing = expected_routes - app_routes
    assert not missing, f"{domain} routes missing from the app: {sorted(missing)}"

    golden_path = GOLDEN_DIR / f"{domain}.json"
    payload = {
        "_comment": (
            f"Golden response shapes for the {domain} domain (issue #1756). "
            "Do not hand-edit: regenerate with "
            "`RECORD_RESPONSE_GOLDEN=1 pytest tests/test_response_shape_goldens.py` "
            "and review the diff."
        ),
        "records": recorder.records,
    }
    if RECORD:
        GOLDEN_DIR.mkdir(parents=True, exist_ok=True)
        with golden_path.open("w", encoding="utf-8") as fh:
            json.dump(payload, fh, indent=2, ensure_ascii=False)
            fh.write("\n")
        return
    if not golden_path.exists():
        pytest.fail(f"Missing golden file {golden_path}.\n{REGENERATE_HINT}")
    with golden_path.open(encoding="utf-8") as fh:
        golden = json.load(fh)["records"]
    golden_by_label = {r["label"]: r for r in golden}
    current_by_label = {r["label"]: r for r in recorder.records}
    assert list(current_by_label) == list(golden_by_label), REGENERATE_HINT
    for label, current in current_by_label.items():
        assert current == golden_by_label[label], (
            f"[{domain}] {label}: response drifted.\n"
            f"golden:  {json.dumps(golden_by_label[label], indent=2, sort_keys=True)}\n"
            f"current: {json.dumps(current, indent=2, sort_keys=True)}\n"
            f"{REGENERATE_HINT}"
        )


# ---------------------------------------------------------------------------
# Seeding helpers
# ---------------------------------------------------------------------------


def _seed_page(client: TestClient, name: str, first_line: str) -> str:
    response = client.post(
        "/v1/pages",
        json={
            "name": name,
            "type": "template",
            "device_type": "flagship",
            "template": [first_line, "", "", "", "", ""],
        },
    )
    # 201 + the bare page since the Phase 2 conventions pass on this domain.
    assert response.status_code == 201, response.text
    return response.json()["id"]


MISSING_ID = "00000000-dead-beef-0000-000000000000"

#: The instant the schedules golden reads as "now". ``GET /schedules/active/page``
#: answers from the hub's wall clock, and its seeded entry (00:00-23:59, end
#: exclusive) leaves 23:59 uncovered, so an unpinned clock makes ``page_id``
#: flip from str to null for one minute a day (CI run 160515987032, 23:59 PT).
#: Pinned to midday, well inside the entry, on a fixed date.
GOLDEN_LOCAL_NOW = datetime(2026, 12, 25, 12, 0, tzinfo=ZoneInfo("America/Los_Angeles"))


def _frozen_clock() -> Mock:
    """A time service whose "now" is :data:`GOLDEN_LOCAL_NOW`."""
    clock = Mock()
    clock.get_current_time.return_value = GOLDEN_LOCAL_NOW
    return clock


# ---------------------------------------------------------------------------
# Domain scenarios
# ---------------------------------------------------------------------------


def test_pages_response_shapes():
    client = TestClient(app)
    rec = Recorder(client)

    page_id = _seed_page(client, "Golden Page A", "HELLO GOLDEN")
    other_id = _seed_page(client, "Golden Page B", "SECOND PAGE")
    rec.id_map = {page_id: "<page_id>", other_id: "<other_page_id>", MISSING_ID: "<missing_id>"}

    rec.hit("list_pages", "GET", "/v1/pages")
    rec.hit(
        "create_page_ok",
        "POST",
        "/v1/pages",
        json_body={
            "name": "Golden Created",
            "type": "template",
            "device_type": "flagship",
            "template": ["CREATED", "", "", "", "", ""],
        },
    )
    rec.hit("create_page_invalid", "POST", "/v1/pages", json_body={"type": "template"})
    rec.hit("get_page_ok", "GET", "/v1/pages/{page_id}", path_params={"page_id": page_id})
    rec.hit("get_page_missing", "GET", "/v1/pages/{page_id}", path_params={"page_id": MISSING_ID})
    rec.hit(
        "update_page_ok",
        "PUT",
        "/v1/pages/{page_id}",
        path_params={"page_id": page_id},
        json_body={"name": "Golden Page A Renamed"},
    )
    rec.hit(
        "update_page_missing",
        "PUT",
        "/v1/pages/{page_id}",
        path_params={"page_id": MISSING_ID},
        json_body={"name": "Nobody"},
    )

    # Delete a non-active, non-last page so neither fallback branch fires and
    # the response shape stays deterministic.
    rec.hit("delete_page_ok", "DELETE", "/v1/pages/{page_id}", path_params={"page_id": other_id})
    rec.hit("delete_page_missing", "DELETE", "/v1/pages/{page_id}", path_params={"page_id": MISSING_ID})

    share_body = rec.hit("share_page_ok", "GET", "/pages/{page_id}/share", path_params={"page_id": page_id})
    rec.hit("share_page_missing", "GET", "/pages/{page_id}/share", path_params={"page_id": MISSING_ID})
    share_string = share_body["share_string"]
    rec.hit("import_preview_ok", "POST", "/pages/import/preview", json_body={"share_string": share_string})
    rec.hit("import_preview_invalid", "POST", "/pages/import/preview", json_body={"share_string": "not-a-share"})
    rec.hit("import_ok", "POST", "/pages/import", json_body={"share_string": share_string})

    picks = rec.hit("staff_picks_list", "GET", "/staff-picks")
    pick_id = picks[0]["id"] if picks else MISSING_ID
    rec.id_map[pick_id] = "<pick_id>"
    rec.hit("staff_pick_share_ok", "GET", "/staff-picks/{pick_id}/share", path_params={"pick_id": pick_id})
    rec.hit("staff_pick_share_missing", "GET", "/staff-picks/{pick_id}/share", path_params={"pick_id": MISSING_ID})

    rec.hit("preview_page_ok", "POST", "/pages/{page_id}/preview", path_params={"page_id": page_id})
    rec.hit("preview_page_missing", "POST", "/pages/{page_id}/preview", path_params={"page_id": MISSING_ID})
    rec.hit(
        "preview_batch_mixed",
        "POST",
        "/pages/preview/batch",
        json_body={"page_ids": [page_id, MISSING_ID]},
    )
    rec.hit("preview_batch_invalid", "POST", "/pages/preview/batch", json_body={"page_ids": "nope"})
    rec.hit("cache_stats", "GET", "/pages/cache/stats")
    rec.hit("cache_clear_all", "POST", "/pages/cache/clear", json_body={})
    rec.hit("cache_clear_one", "POST", "/pages/cache/clear", json_body={"page_id": page_id})

    # current-display: 404 with no active page, then 200 once one is set.
    rec.hit("current_display_no_active", "GET", "/pages/current-display")
    from src.settings.service import get_settings_service

    get_settings_service().set_active_page_id(page_id)
    rec.hit("current_display_ok", "GET", "/pages/current-display")

    # send: service unavailable, bad target, missing page, and a ui-only
    # success (never touches a board client).
    # POST /pages/{id}/send resolves the DisplayService accessor through
    # src/pages/routes.py since the Phase 2 conventions pass.
    with patch("src.pages.routes.get_service", return_value=None):
        rec.hit("send_page_no_service", "POST", "/pages/{page_id}/send", path_params={"page_id": page_id})
    rec.hit(
        "send_page_bad_target",
        "POST",
        "/pages/{page_id}/send",
        path_params={"page_id": page_id},
        json_body={"target": "carrier-pigeon"},
    )
    mock_service = Mock()
    mock_service.vb_client = Mock()
    with patch("src.pages.routes.get_service", return_value=mock_service):
        rec.hit(
            "send_page_missing",
            "POST",
            "/pages/{page_id}/send",
            path_params={"page_id": MISSING_ID},
            json_body={"target": "ui"},
        )
        rec.hit(
            "send_page_ui_ok",
            "POST",
            "/pages/{page_id}/send",
            path_params={"page_id": page_id},
            json_body={"target": "ui"},
        )

    _assert_matches_golden("pages", rec, PAGES_ROUTES)


def test_schedules_response_shapes():
    client = TestClient(app)
    rec = Recorder(client)

    page_id = _seed_page(client, "Golden Sched Page", "SCHEDULED")
    rec.id_map = {page_id: "<page_id>", MISSING_ID: "<missing_id>"}

    rec.hit("list_schedules_empty", "GET", "/v1/schedules")
    body = rec.hit(
        "create_schedule_ok",
        "POST",
        "/v1/schedules",
        json_body={
            "page_id": page_id,
            "start_time": "00:00",
            "end_time": "23:59",
            "day_pattern": "all",
        },
    )
    schedule_id = body["id"]
    rec.id_map[schedule_id] = "<schedule_id>"
    rec.hit("create_schedule_invalid", "POST", "/v1/schedules", json_body={"start_time": "25:99"})

    rec.hit("list_schedules", "GET", "/v1/schedules")
    rec.hit("list_schedules_all_boards", "GET", "/v1/schedules", params={"board_id": "*"})

    with patch("src.schedules.routes.get_time_service", return_value=_frozen_clock()):
        rec.hit("active_page_disabled", "GET", "/schedules/active/page")
        rec.hit("set_enabled_ok", "PUT", "/schedules/enabled", json_body={"enabled": True})
        rec.hit("active_page_enabled", "GET", "/schedules/active/page")
    rec.hit("get_enabled", "GET", "/schedules/enabled")
    rec.hit("set_enabled_invalid", "PUT", "/schedules/enabled", json_body={"enabled": "yes"})
    rec.hit("set_enabled_missing", "PUT", "/schedules/enabled", json_body={})

    rec.hit("validate_no_body", "POST", "/schedules/validate")
    rec.hit("validate_with_board", "POST", "/schedules/validate", json_body={"board_id": "board-1"})

    rec.hit("get_default_page", "GET", "/schedules/default-page")
    rec.hit("set_default_page_ok", "PUT", "/schedules/default-page", json_body={"page_id": page_id})
    rec.hit("set_default_page_missing_param", "PUT", "/schedules/default-page", json_body={})
    rec.hit("set_default_page_unknown_page", "PUT", "/schedules/default-page", json_body={"page_id": MISSING_ID})

    rec.hit("get_schedule_ok", "GET", "/v1/schedules/{schedule_id}", path_params={"schedule_id": schedule_id})
    rec.hit("get_schedule_missing", "GET", "/v1/schedules/{schedule_id}", path_params={"schedule_id": MISSING_ID})
    rec.hit(
        "update_schedule_ok",
        "PUT",
        "/v1/schedules/{schedule_id}",
        path_params={"schedule_id": schedule_id},
        json_body={"start_time": "01:00"},
    )
    rec.hit(
        "update_schedule_missing",
        "PUT",
        "/v1/schedules/{schedule_id}",
        path_params={"schedule_id": MISSING_ID},
        json_body={"start_time": "01:00"},
    )
    rec.hit(
        "delete_schedule_ok",
        "DELETE",
        "/v1/schedules/{schedule_id}",
        path_params={"schedule_id": schedule_id},
    )
    rec.hit(
        "delete_schedule_missing",
        "DELETE",
        "/v1/schedules/{schedule_id}",
        path_params={"schedule_id": MISSING_ID},
    )

    _assert_matches_golden("schedules", rec, SCHEDULES_ROUTES)


def test_collections_response_shapes():
    client = TestClient(app)
    rec = Recorder(client)

    page_a = _seed_page(client, "Golden Coll Page A", "COLL A")
    page_b = _seed_page(client, "Golden Coll Page B", "COLL B")
    rec.id_map = {page_a: "<page_a>", page_b: "<page_b>", MISSING_ID: "<missing_id>"}

    rec.hit("list_collections_empty", "GET", "/v1/collections")
    body = rec.hit(
        "create_collection_ok",
        "POST",
        "/v1/collections",
        json_body={"name": "Golden Collection", "page_ids": [page_a, page_b]},
    )
    collection_id = body["id"]  # 201 + bare resource since the conventions pass
    rec.id_map[collection_id] = "<collection_id>"
    rec.hit(
        "create_collection_unknown_page",
        "POST",
        "/v1/collections",
        json_body={"name": "Bad Collection", "page_ids": [MISSING_ID]},
    )
    rec.hit("create_collection_invalid", "POST", "/v1/collections", json_body={"name": "No Pages"})

    rec.hit("list_collections", "GET", "/v1/collections")
    rec.hit(
        "get_collection_ok",
        "GET",
        "/v1/collections/{collection_id}",
        path_params={"collection_id": collection_id},
    )
    rec.hit(
        "get_collection_missing",
        "GET",
        "/v1/collections/{collection_id}",
        path_params={"collection_id": MISSING_ID},
    )
    rec.hit(
        "update_collection_ok",
        "PUT",
        "/v1/collections/{collection_id}",
        path_params={"collection_id": collection_id},
        json_body={"name": "Golden Collection Renamed"},
    )
    rec.hit(
        "update_collection_unknown_page",
        "PUT",
        "/v1/collections/{collection_id}",
        path_params={"collection_id": collection_id},
        json_body={"page_ids": [MISSING_ID]},
    )
    rec.hit(
        "update_collection_missing",
        "PUT",
        "/v1/collections/{collection_id}",
        path_params={"collection_id": MISSING_ID},
        json_body={"name": "Nobody"},
    )
    rec.hit(
        "delete_collection_ok",
        "DELETE",
        "/v1/collections/{collection_id}",
        path_params={"collection_id": collection_id},
    )
    rec.hit(
        "delete_collection_missing",
        "DELETE",
        "/v1/collections/{collection_id}",
        path_params={"collection_id": MISSING_ID},
    )

    _assert_matches_golden("collections", rec, COLLECTIONS_ROUTES)


def test_ai_conversations_response_shapes():
    client = TestClient(app)
    rec = Recorder(client)

    conv_id = "11111111-1111-4111-8111-111111111111"
    rec.id_map = {conv_id: "<conversation_id>", MISSING_ID: "<missing_id>"}
    transcript = [
        {"role": "user", "content": "Golden chat"},
        {"role": "assistant", "content": "Done.", "toolCalls": [{"id": "t1", "name": "list_pages", "args": {}}]},
    ]
    body = {"provider_id": "p1", "model": "m", "approval": False, "messages": transcript}

    rec.hit("list_conversations_empty", "GET", "/ai/conversations")
    rec.hit(
        "upsert_conversation_create",
        "PUT",
        "/ai/conversations/{conversation_id}",
        path_params={"conversation_id": conv_id},
        json_body=body,
    )
    rec.hit(
        "upsert_conversation_update",
        "PUT",
        "/ai/conversations/{conversation_id}",
        path_params={"conversation_id": conv_id},
        json_body=body,
    )
    rec.hit(
        "upsert_conversation_invalid",
        "PUT",
        "/ai/conversations/{conversation_id}",
        path_params={"conversation_id": conv_id},
        json_body={"messages": []},
    )
    rec.hit("list_conversations", "GET", "/ai/conversations")
    rec.hit("list_conversations_search", "GET", "/ai/conversations", params={"q": "golden"})
    rec.hit(
        "get_conversation_ok", "GET", "/ai/conversations/{conversation_id}", path_params={"conversation_id": conv_id}
    )
    rec.hit(
        "get_conversation_missing",
        "GET",
        "/ai/conversations/{conversation_id}",
        path_params={"conversation_id": MISSING_ID},
    )
    rec.hit(
        "rename_conversation_ok",
        "PATCH",
        "/ai/conversations/{conversation_id}",
        path_params={"conversation_id": conv_id},
        json_body={"title": "Renamed"},
    )
    rec.hit(
        "rename_conversation_invalid",
        "PATCH",
        "/ai/conversations/{conversation_id}",
        path_params={"conversation_id": conv_id},
        json_body={"title": ""},
    )
    rec.hit(
        "rename_conversation_missing",
        "PATCH",
        "/ai/conversations/{conversation_id}",
        path_params={"conversation_id": MISSING_ID},
        json_body={"title": "x"},
    )
    rec.hit(
        "export_conversation_ok",
        "GET",
        "/ai/conversations/{conversation_id}/export",
        path_params={"conversation_id": conv_id},
    )
    rec.hit(
        "export_conversation_missing",
        "GET",
        "/ai/conversations/{conversation_id}/export",
        path_params={"conversation_id": MISSING_ID},
    )
    rec.hit(
        "delete_conversation_ok",
        "DELETE",
        "/ai/conversations/{conversation_id}",
        path_params={"conversation_id": conv_id},
    )
    rec.hit(
        "delete_conversation_missing",
        "DELETE",
        "/ai/conversations/{conversation_id}",
        path_params={"conversation_id": MISSING_ID},
    )
    rec.hit("clear_conversations", "DELETE", "/ai/conversations")

    _assert_matches_golden("ai_conversations", rec, AI_CONVERSATIONS_ROUTES)


# ---------------------------------------------------------------------------
# Plugins domain (#1757)
#
# The plugin routes reach network (git clones, upstream APIs) and the live
# registry, so this scenario patches the same seams the rest of the API suite
# patches — ``src.plugins.routes.get_plugin_registry`` / ``get_config_manager`` /
# ``reset_display_service`` / ``reset_template_engine`` /
# ``PLUGIN_SYSTEM_AVAILABLE`` — with deterministic stubs. The recorded shapes
# are of the stub-driven responses; identical stubs re-drive identical shapes
# on re-record, and the golden then proves the extracted router still resolves
# every one of those seams through ``src.api_server`` at call time.
# ---------------------------------------------------------------------------


_ALPHA_SETTINGS_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "api_key": {"type": "string", "title": "API Key"},
        "location": {"type": "string", "title": "Location"},
        "symbols": {
            "type": "array",
            "ui:widget": "remote-options",
            "ui:options": {"options_id": "symbols"},
        },
    },
    "required": ["api_key"],
}


class _GoldenManifest:
    """Just enough manifest surface for the plugin routes."""

    def __init__(self, plugin_id: str, demo: dict[str, Any] | None) -> None:
        self.name = plugin_id.title()
        self.version = "1.0.0"
        self.description = f"Golden fixture plugin '{plugin_id}'."
        self.author = "FiestaBoard Tests"
        self.icon = "puzzle"
        self.category = "utility"
        self.plugin_type = "data"
        self.settings_schema = _ALPHA_SETTINGS_SCHEMA
        self.raw = {
            "variables": {"value": {"description": "A value", "example": "X"}},
            "color_rules_schema": {},
        }
        self.max_lengths = {"value": 10}
        self.env_vars = []
        self.documentation = None
        self.demo = demo


class _GoldenPlugin:
    """A live-plugin stand-in for the receive endpoint."""

    def __init__(self, supports_receive: bool) -> None:
        self._supports_receive = supports_receive

    def receive_payload(self, body: Any, headers: Any, raw_body: bytes | None = None) -> None:
        if not self._supports_receive:
            raise NotImplementedError("receive is not supported")


class _GoldenRegistry:
    """Deterministic registry stub covering the whole /plugins route family."""

    def __init__(self) -> None:
        from src.plugins.base import Option, OptionsResult

        # "alpha:work2" is held so the instance-delete success shape is still
        # recorded: a missing instance is a 404 since review finding 6.
        self.plugins = {
            "alpha": _GoldenPlugin(True),
            "norecv": _GoldenPlugin(False),
            "alpha:work2": _GoldenPlugin(True),
        }
        self.manifests = {
            "alpha": _GoldenManifest("alpha", demo={"flagship": {"template": ["DEMO"]}}),
            "norecv": _GoldenManifest("norecv", demo=None),
        }
        self.enabled = {"alpha": True, "norecv": True}
        self.enable_ok = True
        self.config_errors: list[str] = []
        self.fetch_result: Any = SimpleNamespace(
            available=True, data={"value": "X"}, formatted_lines=["LINE"], error=None
        )
        self.update_status = {"ext_plugin": True}
        # "ext_plugin" carries a source so the uninstall *success* shape is
        # still recorded: a plugin with no source at all is a 404 since
        # review finding 6, and this fake only knew about "alpha".
        self.sources = {
            "alpha": SimpleNamespace(source_type="builtin", local_path=None),
            "ext_plugin": SimpleNamespace(source_type="git", local_path=None),
        }
        self.options_result = OptionsResult(options=[Option(value="AAPL", label="Apple")])

    # -- read surface -------------------------------------------------------
    def list_plugins(self) -> list[dict[str, Any]]:
        return [
            {
                "id": "alpha",
                "name": "Alpha",
                "version": "1.0.0",
                "description": "Golden fixture plugin 'alpha'.",
                "enabled": True,
                "base_plugin_id": None,
                "instance_label": None,
            },
            {
                "id": "ext_plugin",
                "name": "Ext Plugin",
                "version": "0.1.0",
                "description": "Golden fixture external plugin.",
                "enabled": False,
                "base_plugin_id": None,
                "instance_label": None,
            },
        ]

    def get_all_variables(self) -> dict[str, Any]:
        return {"alpha": {"value": {"description": "A value", "example": "X"}}}

    def get_all_max_lengths(self) -> dict[str, Any]:
        return {"alpha": {"value": 10}}

    def get_load_errors(self) -> dict[str, Any]:
        return {"broken_plugin": ["ImportError: golden fixture"]}

    def get_fetch_breaker_status(self) -> dict[str, dict[str, Any]]:
        return {
            "slow_plugin": {
                "consecutive_timeouts": 3,
                "quarantined": True,
                "cooldown_remaining_seconds": 42.5,
            }
        }

    def get_registry_entries(self) -> list[dict[str, Any]]:
        return [{"id": "beta", "name": "Beta", "installed": False, "repository": "fiestaboard-plugin--beta"}]

    def get_update_status(self) -> dict[str, bool]:
        return dict(self.update_status)

    def get_update_blocked_reasons(self) -> dict[str, str]:
        return {"blocked_plugin": "the incoming manifest needs a newer FiestaBoard core"}

    def get_manifest(self, plugin_id: str) -> Any:
        return self.manifests.get(plugin_id)

    def get_plugin(self, plugin_id: str) -> Any:
        return self.plugins.get(plugin_id)

    def get_plugin_config(self, plugin_id: str) -> dict[str, Any] | None:
        return {"api_key": "test_key_123"} if plugin_id == "alpha" else None

    def is_enabled(self, plugin_id: str) -> bool:
        return self.enabled.get(plugin_id, False)

    def fetch_plugin_data(self, plugin_id: str) -> Any:
        return self.fetch_result

    def get_plugin_options(self, plugin_id: str, options_id: str, request: Any, draft_config: Any = None) -> Any:
        return self.options_result

    # -- instances ----------------------------------------------------------
    def parse_instance_key(self, plugin_id: str) -> tuple[str, str | None]:
        base, _, label = plugin_id.partition(":")
        return base, (label or None)

    def make_instance_key(self, base_id: str, label: str) -> str:
        return f"{base_id}:{label}"

    def list_instances(self, base_id: str) -> list[dict[str, Any]]:
        return [{"label": "work", "enabled": False}] if base_id == "alpha" else []

    def create_instance(self, base_id: str, label: str, *, before_change=None) -> list[str]:
        if label == "bad label":
            return ["Invalid instance label"]
        if before_change is not None:
            before_change()
        return []

    def delete_instance(self, base_id: str, label: str, *, before_change=None) -> list[str]:
        key = self.make_instance_key(base_id, label)
        if key not in self.plugins:
            return [f"Instance not found: {key}"]
        if before_change is not None:
            before_change()
        return []

    def apply_stored_config(self, compound_key: str, stored: dict[str, Any]) -> list[str]:
        return []

    # -- mutation surface ---------------------------------------------------
    def commit_plugin_config(self, plugin_id: str, persist) -> bool:
        if plugin_id not in self.plugins:
            return False
        persist()
        return True

    def validate_plugin_config(self, plugin_id: str, config: dict[str, Any]) -> list[str]:
        return list(self.config_errors)

    def set_plugin_config(self, plugin_id: str, config: dict[str, Any]) -> list[str]:
        return self.validate_plugin_config(plugin_id, config)

    def enable_plugin(self, plugin_id: str, *, before_change=None) -> bool:
        if self.enable_ok and before_change is not None:
            before_change()
        return self.enable_ok

    def disable_plugin(self, plugin_id: str, *, before_change=None) -> bool:
        if before_change is not None:
            before_change()
        return True

    # -- install / update surface -------------------------------------------
    def install_from_registry(self, plugin_id: str) -> list[str]:
        return [] if plugin_id == "beta" else [f"Plugin '{plugin_id}' not found in the registry"]

    def install_from_git(self, repository: str, plugin_id: str | None = None, branch: str = "") -> list[str]:
        return []

    def uninstall_external_plugin(self, plugin_id: str, *, on_committed=None) -> list[str]:
        if plugin_id == "ext_plugin" and on_committed is not None:
            on_committed([plugin_id])
        return [] if plugin_id == "ext_plugin" else [f"Plugin '{plugin_id}' is a built-in plugin"]

    def check_for_updates(self) -> dict[str, bool]:
        return {"ext_plugin": True, "quiet_plugin": False}

    def get_plugin_source(self, plugin_id: str) -> Any:
        return self.sources.get(plugin_id)


class _GoldenConfigManager:
    """ConfigManager stub with the same masking contract as the real one."""

    SENSITIVE = {"api_key"}

    def __init__(self) -> None:
        self.configs: dict[str, dict[str, Any]] = {
            "alpha": {"enabled": True, "api_key": "test_key_123", "location": "New York, NY"},
        }

    def get_plugin_config(self, plugin_id: str, include_env_overrides: bool = True) -> dict[str, Any] | None:
        config = self.configs.get(plugin_id)
        return dict(config) if config else None

    def get_plugin_env_overrides(self, plugin_id: str) -> dict[str, Any]:
        return {}

    def set_plugin_config(self, plugin_id: str, config: dict[str, Any]) -> None:
        self.configs[plugin_id] = dict(config)

    def enable_plugin(self, plugin_id: str) -> None:
        self.configs.setdefault(plugin_id, {})["enabled"] = True

    def disable_plugin(self, plugin_id: str) -> None:
        self.configs.setdefault(plugin_id, {})["enabled"] = False

    def delete_plugin_config(self, plugin_id: str) -> None:
        self.configs.pop(plugin_id, None)

    def delete_plugin_instance_config(self, plugin_id: str) -> None:
        self.delete_plugin_config(plugin_id)
        self.mark_plugin_removed(plugin_id)

    def prepare_plugin_instance_config(self, plugin_id: str) -> dict | None:
        stored = self.get_plugin_config(plugin_id)
        if not stored:
            self.set_plugin_config(plugin_id, {"enabled": False})
        self.clear_plugin_removed(plugin_id)
        return stored

    def mark_plugin_removed(self, plugin_id: str) -> None:
        pass

    def clear_plugin_removed(self, plugin_id: str) -> None:
        pass

    def _mask_sensitive(self, obj: Any, path: str = "", schema: Any = None) -> Any:
        if isinstance(obj, dict):
            return {
                key: ("***" if key in self.SENSITIVE and isinstance(value, str) else self._mask_sensitive(value))
                for key, value in obj.items()
            }
        return obj


def test_plugins_response_shapes():
    client = TestClient(app)
    rec = Recorder(client)

    registry = _GoldenRegistry()
    config_manager = _GoldenConfigManager()
    page_service = SimpleNamespace(
        get_demo_page=lambda plugin_id, device_type=None: None,
        create_demo_page=lambda plugin_id, schema: (
            SimpleNamespace(model_dump=lambda: {"id": "demo-page-1", "name": "Alpha Demo", "type": "template"}),
            False,
        ),
    )

    with (
        patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
        patch("src.plugins.routes.get_plugin_registry", new=lambda: registry),
        patch("src.plugins.routes.get_config_manager", new=lambda: config_manager),
        patch("src.plugins.routes.reset_display_service", new=Mock()),
        patch("src.plugins.routes.reset_template_engine", new=Mock()),
        patch("src.plugins.routes.get_page_service", new=lambda: page_service),
        # Process-global options caches: isolate the scenario from other tests.
        patch("src.plugins.options_runtime._PLUGIN_OPTIONS_CACHE", new={}),
        patch("src.plugins.options_runtime._plugin_options_last_refresh", new={}),
    ):
        with patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", False):
            rec.hit("plugin_system_unavailable", "GET", "/plugins")

        rec.hit("list_plugins", "GET", "/plugins")
        rec.hit("all_variables", "GET", "/v1/variables")
        rec.hit("plugin_errors", "GET", "/plugins/errors")
        rec.hit("registry_list", "GET", "/plugins/registry")
        rec.hit("updates_status", "GET", "/plugins/updates")

        rec.hit("get_plugin_ok", "GET", "/v1/plugins/{plugin_id}", path_params={"plugin_id": "alpha"})
        rec.hit("get_plugin_missing", "GET", "/v1/plugins/{plugin_id}", path_params={"plugin_id": "missing"})
        rec.hit("get_manifest_ok", "GET", "/plugins/{plugin_id}/manifest", path_params={"plugin_id": "alpha"})
        rec.hit("get_manifest_missing", "GET", "/plugins/{plugin_id}/manifest", path_params={"plugin_id": "missing"})

        # Config update: the masked-secret round trip ("***" posted back must
        # not clobber the stored credential) plus validation + missing errors.
        rec.hit(
            "update_config_ok",
            "PATCH",
            "/v1/plugins/{plugin_id}",
            path_params={"plugin_id": "alpha"},
            json_body={"config": {"api_key": "***", "location": "London, UK", "refresh_seconds": 300}},
        )
        registry.config_errors = ["api_key: does not match the schema"]
        rec.hit(
            "update_config_invalid",
            "PATCH",
            "/v1/plugins/{plugin_id}",
            path_params={"plugin_id": "alpha"},
            json_body={"config": {"api_key": 5}},
        )
        registry.config_errors = []
        rec.hit(
            "update_config_missing",
            "PATCH",
            "/v1/plugins/{plugin_id}",
            path_params={"plugin_id": "missing"},
            json_body={"config": {}},
        )

        rec.hit(
            "enable_ok",
            "PATCH",
            "/v1/plugins/{plugin_id}",
            path_params={"plugin_id": "alpha"},
            json_body={"enabled": True},
        )
        rec.hit(
            "enable_missing",
            "PATCH",
            "/v1/plugins/{plugin_id}",
            path_params={"plugin_id": "missing"},
            json_body={"enabled": True},
        )
        registry.enable_ok = False
        rec.hit(
            "enable_failed",
            "PATCH",
            "/v1/plugins/{plugin_id}",
            path_params={"plugin_id": "alpha"},
            json_body={"enabled": True},
        )
        registry.enable_ok = True
        rec.hit(
            "disable_ok",
            "PATCH",
            "/v1/plugins/{plugin_id}",
            path_params={"plugin_id": "alpha"},
            json_body={"enabled": False},
        )

        rec.hit("get_data_ok", "GET", "/v1/plugins/{plugin_id}/data", path_params={"plugin_id": "alpha"})
        registry.fetch_result = SimpleNamespace(
            available=False, data=None, formatted_lines=None, error="not configured"
        )
        rec.hit("get_data_unavailable", "GET", "/v1/plugins/{plugin_id}/data", path_params={"plugin_id": "alpha"})
        registry.enabled["alpha"] = False
        rec.hit("get_data_disabled", "GET", "/v1/plugins/{plugin_id}/data", path_params={"plugin_id": "alpha"})
        registry.enabled["alpha"] = True

        rec.hit("get_variables_ok", "GET", "/plugins/{plugin_id}/variables", path_params={"plugin_id": "alpha"})

        rec.hit(
            "options_ok",
            "POST",
            "/plugins/{plugin_id}/options/{options_id}",
            path_params={"plugin_id": "alpha", "options_id": "symbols"},
            json_body={"query": "AAP"},
        )
        rec.hit(
            "options_undeclared",
            "POST",
            "/plugins/{plugin_id}/options/{options_id}",
            path_params={"plugin_id": "alpha", "options_id": "not_declared"},
            json_body={},
        )

        rec.hit("demo_get", "GET", "/plugins/{plugin_id}/demo-page", path_params={"plugin_id": "alpha"})
        rec.hit("demo_get_no_demo", "GET", "/plugins/{plugin_id}/demo-page", path_params={"plugin_id": "norecv"})
        rec.hit(
            "demo_create",
            "POST",
            "/plugins/{plugin_id}/demo-page",
            path_params={"plugin_id": "alpha"},
            params={"device_type": "flagship"},
        )
        rec.hit(
            "demo_create_no_demo",
            "POST",
            "/plugins/{plugin_id}/demo-page",
            path_params={"plugin_id": "norecv"},
            params={"device_type": "flagship"},
        )

        rec.hit("instances_list", "GET", "/plugins/{plugin_id}/instances", path_params={"plugin_id": "alpha"})
        rec.hit(
            "instance_create",
            "POST",
            "/plugins/{plugin_id}/instances",
            path_params={"plugin_id": "alpha"},
            json_body={"label": "work2"},
        )
        rec.hit(
            "instance_create_invalid",
            "POST",
            "/plugins/{plugin_id}/instances",
            path_params={"plugin_id": "alpha"},
            json_body={"label": "bad label"},
        )
        rec.hit(
            "instance_delete",
            "DELETE",
            "/plugins/{plugin_id}/instances/{instance_label}",
            path_params={"plugin_id": "alpha", "instance_label": "work2"},
        )

        rec.hit(
            "instance_delete_missing",
            "DELETE",
            "/plugins/{plugin_id}/instances/{instance_label}",
            path_params={"plugin_id": "alpha", "instance_label": "nosuchlabel"},
        )

        rec.hit(
            "receive_ok",
            "POST",
            "/plugins/{plugin_id}/receive",
            path_params={"plugin_id": "alpha"},
            json_body={"event": "golden"},
        )
        rec.hit(
            "receive_not_supported",
            "POST",
            "/plugins/{plugin_id}/receive",
            path_params={"plugin_id": "norecv"},
            json_body={"event": "golden"},
        )

        rec.hit(
            "registry_install_ok",
            "POST",
            "/plugins/registry/{plugin_id}/install",
            path_params={"plugin_id": "beta"},
        )
        rec.hit(
            "registry_install_error",
            "POST",
            "/plugins/registry/{plugin_id}/install",
            path_params={"plugin_id": "nope"},
        )

        rec.hit(
            "install_git_ok",
            "POST",
            "/plugins/install",
            json_body={"repository": "https://github.com/example/fiestaboard-plugin--goldenext.git"},
        )
        rec.hit(
            "install_git_bad_branch",
            "POST",
            "/plugins/install",
            json_body={
                "repository": "https://github.com/example/fiestaboard-plugin--goldenext.git",
                "branch": "bad branch",
            },
        )

        rec.hit("uninstall_ok", "DELETE", "/plugins/{plugin_id}/uninstall", path_params={"plugin_id": "ext_plugin"})
        rec.hit("uninstall_error", "DELETE", "/plugins/{plugin_id}/uninstall", path_params={"plugin_id": "alpha"})
        rec.hit("uninstall_missing", "DELETE", "/plugins/{plugin_id}/uninstall", path_params={"plugin_id": "ghost"})

        rec.hit("updates_check", "POST", "/plugins/updates/check")
        rec.hit(
            "update_plugin_missing_source",
            "POST",
            "/plugins/{plugin_id}/update",
            path_params={"plugin_id": "missing"},
        )
        rec.hit("update_plugin_builtin", "POST", "/plugins/{plugin_id}/update", path_params={"plugin_id": "alpha"})
        registry.update_status = {}
        rec.hit("updates_apply_none", "POST", "/plugins/updates/apply")

    _assert_matches_golden("plugins", rec, PLUGINS_ROUTES)


# ---------------------------------------------------------------------------
# System-update domain (#1758)
#
# These routes reach the network in three ways — Docker Hub / GitHub Releases
# version checks, the fiestaupdater sidecar HTTP API, and the BackupService's
# on-disk export — so the scenario stubs every one of them deterministically:
# ``src.system.update_service.requests`` get/post are replaced per hit, the
# state-file and snapshot-dir test seams (``SYSTEM_UPDATE_STATE_FILE`` /
# ``SETTINGS_SNAPSHOT_DIR``, both owned by the service since the Phase 2
# system slice) point at tmp paths, and ``src.backup.service.get_backup_service``
# returns a canned document. Identical stubs re-drive identical shapes on
# re-record, and the golden then proves the router still resolves every one of
# those collaborators through ``src.system.update_service``.
# ---------------------------------------------------------------------------


_GOLDEN_DIGEST = "sha256:" + "ab12" * 16
_GOLDEN_IMAGE = "fiestaboard/fiestaboard:8.0.0"

_GOLDEN_BACKUP_DOC = {
    "fiestaboard_backup": True,
    "schema_version": 1,
    "app_version": "7.0.0",
    "data": {"config": {"plugins": {"weather": {"enabled": True, "api_key": "test_key"}}}},
}


class _GoldenBackupService:
    """BackupService stand-in: canned export, canned restore result."""

    def export_to_json(self) -> str:
        return json.dumps(_GOLDEN_BACKUP_DOC, indent=2)

    def import_from_json(self, raw: str, reinstall_plugins: bool = True) -> dict[str, Any]:
        return {
            "restored_files": ["settings.json"],
            "skipped_files": [],
            "pre_restore_backup_suffix": ".pre-restore-golden",
            "reload_errors": [],
        }


def _updater_get(url: str, **_kwargs: Any) -> Mock:
    """Fake ``requests.get`` for a healthy fiestaupdater sidecar."""
    if url.endswith("/healthz"):
        return Mock(status_code=200)
    if url.endswith("/last-update"):
        resp = Mock(status_code=200)
        resp.json.return_value = {
            "status": "success",
            "action": "update",
            "error": None,
            "previous_digest": _GOLDEN_DIGEST,
            "completed_at": "2026-01-02T03:04:05Z",
        }
        return resp
    if url.endswith("/version"):
        resp = Mock(status_code=200)
        resp.json.return_value = {"digest": _GOLDEN_DIGEST, "image": _GOLDEN_IMAGE}
        return resp
    return Mock(status_code=404)  # pragma: no cover - no other URLs are hit


def _version_sources_get(url: str, **_kwargs: Any) -> Mock:
    """Fake ``requests.get`` for the Docker Hub + GitHub version sources."""
    resp = Mock(status_code=200)
    resp.raise_for_status = Mock()
    if urlparse(url).netloc == "hub.docker.com":
        resp.json.return_value = {"results": [{"name": "99.0.0"}, {"name": "latest"}]}
    else:
        resp.json.return_value = {"tag_name": "v98.0.0"}
    return resp


def test_system_response_shapes(tmp_path, monkeypatch):
    # The recorded success/error shapes describe the stable updater contract.
    monkeypatch.setattr("src.system.update_service.__version__", "10.3.3")
    client = TestClient(app)
    rec = Recorder(client)

    state_file = tmp_path / "state.json"
    snap_dir = tmp_path / "update-backups"
    monkeypatch.setattr("src.system.update_service.SYSTEM_UPDATE_STATE_FILE", state_file)
    monkeypatch.setattr("src.system.update_service.SETTINGS_SNAPSHOT_DIR", snap_dir)
    # Deterministic environment: docker profile, not managed externally, no
    # sidecar token until a hit opts in, dev build.
    for var in ("FIESTAUPDATER_TOKEN", "SUPERVISOR_TOKEN", "FIESTABOARD_MANAGED_EXTERNALLY", "VERSION", "PRODUCTION"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("FIESTABOARD_PROFILE", "docker")
    monkeypatch.setattr("src.backup.service.get_backup_service", _GoldenBackupService)

    # -- /version -----------------------------------------------------------
    with patch("src.system.update_service._detect_hardware_model", return_value="Raspberry Pi 5 Model B Rev 1.0"):
        rec.hit("version_ok", "GET", "/version")

    # -- /system/update-check ----------------------------------------------
    # Docker Hub reports 99.0.0, GitHub 98.0.0: newest-of-both-sources wins.
    with patch("src.system.update_service.requests.get", side_effect=_version_sources_get):
        rec.hit("update_check_ok", "GET", "/system/update-check")
    with patch("src.system.update_service.requests.get", side_effect=Exception("network down")):
        rec.hit("update_check_sources_down", "GET", "/system/update-check")

    # -- /system/update/status ---------------------------------------------
    rec.hit("update_status_no_token", "GET", "/system/update/status")

    # Full status: sidecar reachable, bookkeeping populated, one snapshot on
    # disk whose enabled plugin is missing from the (stubbed-empty) live
    # config, so the post-upgrade regression hint is exercised too.
    monkeypatch.setenv("FIESTAUPDATER_TOKEN", "golden-token")
    state_file.write_text(
        json.dumps(
            {
                "last_check": "2026-01-01T00:00:00+00:00",
                "last_update": "2026-01-02T00:00:00+00:00",
                "auto_update_interval": "weekly",
                "auto_update_enabled": True,
            }
        )
    )
    snap_dir.mkdir(parents=True)
    planted = snap_dir / "pre-update-20260101T000000.000Z.json"
    planted_doc = dict(_GOLDEN_BACKUP_DOC)
    planted_doc["_fiestaupdater"] = {"previous_digest": _GOLDEN_DIGEST, "previous_image": _GOLDEN_IMAGE}
    planted.write_text(json.dumps(planted_doc))

    empty_cm = Mock()
    empty_cm.get_all_plugin_configs.return_value = {}
    with (
        patch("src.system.update_service.requests.get", side_effect=_updater_get),
        patch("src.system.update_service.get_config_manager", return_value=empty_cm),
    ):
        rec.hit("update_status_full", "GET", "/system/update/status")

    # -- POST /system/update ------------------------------------------------
    monkeypatch.delenv("FIESTAUPDATER_TOKEN", raising=False)
    rec.hit("update_apply_no_token", "POST", "/system/update")

    monkeypatch.setenv("FIESTAUPDATER_TOKEN", "golden-token")
    import requests as _requests

    with patch(
        "src.system.update_service.requests.post",
        side_effect=_requests.exceptions.ConnectionError("sidecar down"),
    ):
        rec.hit("update_apply_sidecar_down", "POST", "/system/update")

    ok_post = Mock(status_code=202)
    ok_post.json.return_value = {"previous_digest": _GOLDEN_DIGEST}
    with (
        patch("src.system.update_service.requests.get", side_effect=_updater_get),
        patch("src.system.update_service.requests.post", return_value=ok_post),
    ):
        rec.hit("update_apply_ok", "POST", "/system/update")

    # -- POST /system/update/rollback ---------------------------------------
    rec.hit(
        "rollback_neither_flag",
        "POST",
        "/system/update/rollback",
        json_body={"restore_settings": False, "restore_image": False},
    )
    rec.hit(
        "rollback_unknown_snapshot",
        "POST",
        "/system/update/rollback",
        json_body={"snapshot": "pre-update-19990101T000000.000Z.json", "restore_image": False},
    )
    rec.hit(
        "rollback_settings_only",
        "POST",
        "/system/update/rollback",
        json_body={"snapshot": planted.name, "restore_image": False},
    )
    with patch("src.system.update_service.requests.post", return_value=Mock(status_code=202)):
        rec.hit(
            "rollback_full",
            "POST",
            "/system/update/rollback",
            json_body={"snapshot": planted.name},
        )
    # A snapshot without recorded image metadata: image rollback degrades to a
    # warning instead of calling the sidecar.
    bare = snap_dir / "pre-update-20260102T000000.000Z.json"
    bare.write_text(json.dumps(_GOLDEN_BACKUP_DOC))
    rec.hit(
        "rollback_no_image_metadata",
        "POST",
        "/system/update/rollback",
        json_body={"snapshot": bare.name, "restore_settings": False},
    )

    # -- POST /system/update/auto -------------------------------------------
    rec.hit("auto_set_interval", "POST", "/system/update/auto", json_body={"interval": "monthly"})
    rec.hit("auto_legacy_enabled", "POST", "/system/update/auto", json_body={"enabled": True})
    rec.hit("auto_invalid_interval", "POST", "/system/update/auto", json_body={"interval": "hourly"})
    rec.hit("auto_empty_body", "POST", "/system/update/auto", json_body={})

    # -- POST /system/restart and /system/shutdown --------------------------
    monkeypatch.delenv("FIESTAUPDATER_TOKEN", raising=False)
    rec.hit("restart_no_token", "POST", "/system/restart")
    rec.hit("shutdown_no_token", "POST", "/system/shutdown")

    monkeypatch.setenv("FIESTAUPDATER_TOKEN", "golden-token")
    action_ok = Mock(status_code=202, text="")
    with patch("src.system.update_service.requests.post", return_value=action_ok):
        rec.hit("restart_ok", "POST", "/system/restart")
        rec.hit("shutdown_ok", "POST", "/system/shutdown")

    _assert_matches_golden("system", rec, SYSTEM_ROUTES)
