"""A backup whose store entries the runtime cannot use is refused before any write.

Upgrade QA on v11 (alpha.20 too): ``POST /backup/import`` answered 200 for a
page entry with ``name: 12345, type: "not-a-type"`` (stored raw in pages.json,
hidden from the API: the import's own dry run logged "Failed to parse page …;
preserving raw entry" and carried on) and for a schedule with
``start_time: "99:99"`` (stored and served by /v1/schedules). Whole-store
shape problems were already refused (#2733); these are per-entry ones.
"""

from __future__ import annotations

import hashlib
import json
from contextlib import nullcontext
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.backup.routes import router
from src.backup.service import BACKUP_FILE_MARKER, BACKUP_SCHEMA_VERSION, DATA_FILES, BackupService
from src.collections.storage import CURRENT_SCHEMA_VERSION as COLLECTIONS_SCHEMA_VERSION
from src.pages.storage import CURRENT_SCHEMA_VERSION as PAGES_SCHEMA_VERSION
from src.panels.storage import CURRENT_SCHEMA_VERSION as PANELS_SCHEMA_VERSION
from src.schedules.storage import CURRENT_SCHEMA_VERSION as SCHEDULES_SCHEMA_VERSION

REPO = Path(__file__).resolve().parent.parent
UPGRADE_FIXTURES = REPO / "tests" / "fixtures" / "upgrade"
GOLDEN_STORAGE = REPO / "tests" / "golden" / "storage"

GOOD_PAGE = {"id": "page-good", "name": "Good", "type": "template", "template": ["HELLO"]}
GOOD_SCHEDULE = {
    "id": "sched-good",
    "board_id": "board-1",
    "page_id": "page-good",
    "start_time": "08:00",
    "end_time": "12:00",
    "day_pattern": "weekdays",
}


def _doc(data: dict) -> dict:
    return {BACKUP_FILE_MARKER: True, "schema_version": BACKUP_SCHEMA_VERSION, "data": data}


def _seed(root: Path) -> None:
    """Live stores at their current schema, so a reload never resaves them."""
    stores = {
        "config.json": {"schema_version": 1, "general": {"timezone": "UTC"}},
        "pages.json": {"schema_version": PAGES_SCHEMA_VERSION, "pages": [GOOD_PAGE]},
        "schedules.json": {"schema_version": SCHEDULES_SCHEMA_VERSION, "schedules": []},
    }
    for name, payload in stores.items():
        (root / name).write_text(json.dumps(payload) + "\n", encoding="utf-8")


def _snapshot(root: Path) -> dict[str, tuple[str, int]]:
    """Every file in the data dir: content hash and mtime."""
    return {
        p.name: (hashlib.sha256(p.read_bytes()).hexdigest(), p.stat().st_mtime_ns)
        for p in sorted(root.iterdir())
        if p.is_file()
    }


def _client(service: BackupService):
    app = FastAPI()
    app.include_router(router)
    return app, (
        patch("src.backup.get_backup_service", return_value=service),
        patch("src.backup.service._reload_services", return_value=[]),
        patch.object(BackupService, "_owning_lock", side_effect=lambda name: nullcontext()),
    )


def _post(service: BackupService, *bodies: dict) -> list:
    """POST each body to /backup/import in one running app; return the responses."""
    app, patches = _client(service)
    with patches[0], patches[1], patches[2], TestClient(app) as client:
        return [client.post("/backup/import?reinstall_plugins=false", json=body) for body in bodies]


def _assert_refused_and_untouched(root: Path, before, response, *needles: str) -> None:
    assert response.status_code == 400, response.text
    detail = response.json()["detail"]
    for needle in needles:
        assert needle in detail, detail
    # No live file rewritten, no pre-restore copy, nothing new in data/.
    assert _snapshot(root) == before


# ── (a) a page entry the loader would "preserve raw" ────────────────────


def test_page_entry_the_loader_cannot_parse_is_refused_and_nothing_is_written(tmp_path):
    _seed(tmp_path)
    before = _snapshot(tmp_path)
    bad_page = {"id": "page-bad", "name": 12345, "type": "not-a-type", "template": "oops"}
    body = _doc(
        {
            "config": {"schema_version": 1, "general": {"timezone": "Europe/London"}},
            "pages": {"schema_version": PAGES_SCHEMA_VERSION, "pages": [GOOD_PAGE, bad_page]},
        }
    )
    (response,) = _post(BackupService(tmp_path), body)
    _assert_refused_and_untouched(tmp_path, before, response, "'pages'", "page-bad", "type")


# ── (b) a schedule entry the runtime would never have written ───────────


def test_schedule_with_out_of_range_start_time_is_refused_and_nothing_is_written(tmp_path):
    _seed(tmp_path)
    before = _snapshot(tmp_path)
    bad = {**GOOD_SCHEDULE, "id": "sched-bad", "start_time": "99:99"}
    body = _doc(
        {
            # An earlier, valid store must not land either (bad5_late_store).
            "pages": {"schema_version": PAGES_SCHEMA_VERSION, "pages": [GOOD_PAGE]},
            "schedules": {"schema_version": SCHEDULES_SCHEMA_VERSION, "schedules": [GOOD_SCHEDULE, bad]},
        }
    )
    (response,) = _post(BackupService(tmp_path), body)
    _assert_refused_and_untouched(tmp_path, before, response, "'schedules'", "sched-bad", "start_time")


def test_schedule_entry_the_loader_cannot_parse_is_refused(tmp_path):
    _seed(tmp_path)
    before = _snapshot(tmp_path)
    bad = {**GOOD_SCHEDULE, "id": "sched-unparseable", "start_time": "noon"}
    body = _doc({"schedules": {"schema_version": SCHEDULES_SCHEMA_VERSION, "schedules": [bad]}})
    (response,) = _post(BackupService(tmp_path), body)
    _assert_refused_and_untouched(tmp_path, before, response, "'schedules'", "sched-unparseable", "start_time")


# ── the other per-entry stores ──────────────────────────────────────────


def test_collection_entry_the_loader_cannot_parse_is_refused(tmp_path):
    _seed(tmp_path)
    before = _snapshot(tmp_path)
    bad = {"id": "col_bad", "name": "Bad", "page_ids": "not-a-list"}
    body = _doc({"collections": {"schema_version": COLLECTIONS_SCHEMA_VERSION, "collections": [bad]}})
    (response,) = _post(BackupService(tmp_path), body)
    _assert_refused_and_untouched(tmp_path, before, response, "'collections'", "col_bad", "page_ids")


def test_panel_entry_the_loader_cannot_parse_is_refused(tmp_path):
    _seed(tmp_path)
    before = _snapshot(tmp_path)
    bad = {"id": "panel-bad", "name": ["not", "text"]}
    body = _doc({"panels": {"schema_version": PANELS_SCHEMA_VERSION, "panels": [bad]}})
    (response,) = _post(BackupService(tmp_path), body)
    _assert_refused_and_untouched(tmp_path, before, response, "'panels'", "panel-bad")


def test_entry_without_an_id_is_named_by_position(tmp_path):
    _seed(tmp_path)
    before = _snapshot(tmp_path)
    body = _doc({"pages": {"schema_version": PAGES_SCHEMA_VERSION, "pages": [GOOD_PAGE, "not-an-object"]}})
    (response,) = _post(BackupService(tmp_path), body)
    _assert_refused_and_untouched(tmp_path, before, response, "'pages'", "#2")


def test_hub_keeps_serving_after_a_refused_import(tmp_path):
    _seed(tmp_path)
    bad = _doc({"schedules": {"schedules": [{**GOOD_SCHEDULE, "start_time": "99:99"}]}})
    good = _doc({"schedules": {"schedules": [GOOD_SCHEDULE]}})
    refused, accepted = _post(BackupService(tmp_path), bad, good)
    assert refused.status_code == 400, refused.text
    assert accepted.status_code == 200, accepted.text
    assert "schedules.json" in accepted.json()["restored_files"]


# ── valid older backups still import ────────────────────────────────────


def _fixture_backup(directory: Path) -> dict:
    data = {}
    for filename in DATA_FILES:
        path = directory / filename
        if path.exists():
            data[filename[:-5]] = json.loads(path.read_text(encoding="utf-8"))
    return _doc(data)


@pytest.mark.parametrize("fixture", sorted(p for p in UPGRADE_FIXTURES.iterdir() if p.is_dir()), ids=lambda p: p.name)
def test_older_schema_install_backup_still_imports(tmp_path, fixture):
    """Every upgrade fixture (v1.27 through v10 betas, pre-migration schemas)
    packed into a backup imports cleanly: entry checks run on the migrated
    records, exactly as the loader sees them."""
    (response,) = _post(BackupService(tmp_path), _fixture_backup(fixture))
    assert response.status_code == 200, response.text
    assert response.json()["restored_files"]


def test_golden_storage_backup_still_imports(tmp_path):
    (response,) = _post(BackupService(tmp_path), _fixture_backup(GOLDEN_STORAGE))
    assert response.status_code == 200, response.text
    restored = response.json()["restored_files"]
    for filename in ("pages.json", "collections.json", "schedules.json", "panels.json"):
        assert filename in restored
