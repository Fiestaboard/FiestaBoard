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


# ── review follow-ups (#2750) ───────────────────────────────────────────


def _versioned(data: dict, app_version: str | None) -> dict:
    document = _doc(data)
    if app_version is not None:
        document["app_version"] = app_version
    return document


def _raw_page_on_disk(root: Path, page_id: str) -> dict | None:
    pages = json.loads((root / "pages.json").read_text(encoding="utf-8"))["pages"]
    return next((p for p in pages if isinstance(p, dict) and p.get("id") == page_id), None)


UNKNOWN_DEVICE_PAGE = {
    "id": "page-from-the-future",
    "name": "Future",
    "type": "template",
    "template": ["HI"],
    "device_type": "hologram",
}


def test_rollback_snapshot_with_a_raw_entry_still_restores_and_keeps_it(tmp_path):
    """The hub's own pre-update snapshot copies raw-preserved entries verbatim;
    rollback/leave-beta must restore it, not strand the user on the new build."""
    import asyncio

    from src.system.update_service import _restore_settings_from_snapshot

    raw = {"id": "page-raw", "name": 12345, "type": "not-a-type"}
    (tmp_path / "pages.json").write_text(
        json.dumps({"schema_version": PAGES_SCHEMA_VERSION, "pages": [GOOD_PAGE, raw]}), encoding="utf-8"
    )
    service = BackupService(tmp_path)
    snapshot = tmp_path / "snapshot.json"
    snapshot.write_text(service.export_to_json(strict=True), encoding="utf-8")

    with (
        patch("src.backup.service.get_backup_service", return_value=service),
        patch("src.backup.service._reload_services", return_value=[]),
        patch.object(BackupService, "_owning_lock", side_effect=lambda name: nullcontext()),
    ):
        result = asyncio.run(_restore_settings_from_snapshot(snapshot))
    assert "pages.json" in result["restored_files"]
    assert _raw_page_on_disk(tmp_path, "page-raw") == raw


def test_newer_build_backup_keeps_unusable_entry_raw_and_warns(tmp_path):
    _seed(tmp_path)
    body = _versioned(
        {"pages": {"schema_version": PAGES_SCHEMA_VERSION, "pages": [GOOD_PAGE, UNKNOWN_DEVICE_PAGE]}},
        "999.0.0",
    )
    (response,) = _post(BackupService(tmp_path), body)
    assert response.status_code == 200, response.text
    warnings = response.json()["warnings"]
    assert len(warnings) == 1, warnings
    assert "'pages'" in warnings[0] and "page-from-the-future" in warnings[0] and "device_type" in warnings[0]
    assert _raw_page_on_disk(tmp_path, "page-from-the-future") == UNKNOWN_DEVICE_PAGE


@pytest.mark.parametrize("app_version", ["current", "1.0.0", None], ids=["current", "older", "unversioned"])
def test_same_or_older_build_backup_with_an_unusable_entry_is_refused(tmp_path, app_version):
    from src.system.update_service import running_version

    _seed(tmp_path)
    before = _snapshot(tmp_path)
    version = running_version() if app_version == "current" else app_version
    body = _versioned(
        {"pages": {"schema_version": PAGES_SCHEMA_VERSION, "pages": [GOOD_PAGE, UNKNOWN_DEVICE_PAGE]}}, version
    )
    (response,) = _post(BackupService(tmp_path), body)
    _assert_refused_and_untouched(tmp_path, before, response, "'pages'", "page-from-the-future", "device_type")


@pytest.mark.parametrize(
    ("backup", "running", "newer"),
    [
        ("11.0.0-beta.1", "11.0.0-alpha.20", True),
        ("11.0.0-alpha.20", "11.0.0-beta.1", False),
        ("11.0.0-alpha.20", "10.0.0", True),
        ("10.0.0", "11.0.0-alpha.20", False),
        ("11.0.0", "11.0.0-beta.1", True),
        ("11.0.0-alpha.20", "11.0.0-alpha.20", False),
        (None, "10.0.0", False),
        ("not-a-version", "10.0.0", False),
    ],
)
def test_backup_from_newer_build_compares_prereleases(backup, running, newer):
    from src.backup.service import _backup_is_from_newer_build

    with patch("src.system.update_service.running_version", return_value=running):
        assert _backup_is_from_newer_build({"app_version": backup}) is newer


def test_duplicate_schedule_ids_cannot_hide_an_invalid_one(tmp_path):
    _seed(tmp_path)
    before = _snapshot(tmp_path)
    shadowed = {**GOOD_SCHEDULE, "start_time": "99:99"}
    body = _doc({"schedules": {"schema_version": SCHEDULES_SCHEMA_VERSION, "schedules": [shadowed, GOOD_SCHEDULE]}})
    (response,) = _post(BackupService(tmp_path), body)
    _assert_refused_and_untouched(tmp_path, before, response, "'schedules'", "sched-good", "more than once")


def test_duplicate_page_ids_are_refused_even_from_a_newer_build(tmp_path):
    """The loader keeps only the last record per id: the restore would drop data."""
    _seed(tmp_path)
    before = _snapshot(tmp_path)
    body = _versioned(
        {"pages": {"schema_version": PAGES_SCHEMA_VERSION, "pages": [GOOD_PAGE, {**GOOD_PAGE, "name": "Twin"}]}},
        "999.0.0",
    )
    (response,) = _post(BackupService(tmp_path), body)
    _assert_refused_and_untouched(tmp_path, before, response, "'pages'", "page-good", "more than once")


def test_idless_entry_in_an_older_schema_backup_is_named_by_position(tmp_path):
    """Migrations add fields (v5 -> v6 adds ``canvases``), so the position must
    come from the migrated records, not the raw backup."""
    _seed(tmp_path)
    before = _snapshot(tmp_path)
    idless = {"name": 5, "type": "template", "template": ["X"]}
    body = _doc({"pages": {"schema_version": 5, "pages": [GOOD_PAGE, idless]}})
    (response,) = _post(BackupService(tmp_path), body)
    _assert_refused_and_untouched(tmp_path, before, response, "'pages'", "page #2")


def test_invalid_schedule_is_refused_even_from_a_newer_build(tmp_path):
    """A 99:99 schedule parses, so the runtime would load and serve it: the
    "kept raw and hidden" allowance for newer builds does not cover it."""
    _seed(tmp_path)
    before = _snapshot(tmp_path)
    bad = {**GOOD_SCHEDULE, "id": "sched-future", "start_time": "99:99"}
    body = _versioned({"schedules": {"schema_version": SCHEDULES_SCHEMA_VERSION, "schedules": [bad]}}, "99.0.0")
    (response,) = _post(BackupService(tmp_path), body)
    _assert_refused_and_untouched(tmp_path, before, response, "'schedules'", "sched-future", "start_time")
