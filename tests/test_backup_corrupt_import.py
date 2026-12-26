"""A malformed backup must never overwrite live stores (QA blocker on v11).

Reproduced live: ``POST /backup/import`` with ``pages: "garbage"`` and
``config: [1, 2, 3]`` answered 500 *after* writing both files, and the next
start crash-looped on the corrupt ``config.json``.
"""

import json
from contextlib import nullcontext
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.backup.routes import router
from src.backup.service import BACKUP_FILE_MARKER, BACKUP_SCHEMA_VERSION, BackupService
from src.pages.storage import CURRENT_SCHEMA_VERSION as PAGES_SCHEMA_VERSION
from src.paths import get_data_dir

QA_BODY = {
    BACKUP_FILE_MARKER: True,
    "schema_version": BACKUP_SCHEMA_VERSION,
    "data": {"pages": "garbage", "config": [1, 2, 3]},
}


def _seed(root: Path) -> dict[str, bytes]:
    files = {
        "config.json": b'{"schema_version": 1, "general": {"timezone": "UTC"}}\n',
        # Current schema, so a live owner's reload does not migrate and resave it.
        "pages.json": json.dumps({"schema_version": PAGES_SCHEMA_VERSION, "pages": []}).encode() + b"\n",
    }
    for name, contents in files.items():
        (root / name).write_bytes(contents)
    return files


def _post(service: BackupService, body: dict, **patches):
    app = FastAPI()
    app.include_router(router)
    with (
        patch("src.backup.get_backup_service", return_value=service),
        patch("src.backup.service._reload_services", return_value=[]),
        patch.object(BackupService, "_owning_lock", side_effect=lambda name: nullcontext()),
        TestClient(app) as client,
    ):
        return client.post("/backup/import?reinstall_plugins=false", json=body)


def test_qa_garbage_pages_and_list_config_is_a_400_that_changes_nothing(tmp_path):
    before = _seed(tmp_path)
    response = _post(BackupService(tmp_path), QA_BODY)
    assert response.status_code == 400, response.text
    detail = response.json()["detail"]
    assert "must be a JSON object" in detail
    for name, contents in before.items():
        assert (tmp_path / name).read_bytes() == contents
    assert sorted(p.name for p in tmp_path.iterdir()) == sorted(before)


def test_failure_after_first_write_restores_every_written_store():
    # Valid stores pass the dry run; make the live pages owner blow up on
    # reload (the AttributeError QA saw) after config.json landed.
    root = get_data_dir()
    root.mkdir(parents=True, exist_ok=True)
    before = _seed(root)
    # The live ConfigManager is reloaded in place during a restore and its
    # load normalises config.json; start from its normalised form.
    from src.config_manager import get_config_manager

    get_config_manager().reload()
    before["config.json"] = (root / "config.json").read_bytes()
    body = {
        BACKUP_FILE_MARKER: True,
        "schema_version": BACKUP_SCHEMA_VERSION,
        "data": {"config": {"schema_version": 1, "general": {"timezone": "Europe/London"}}, "pages": {"pages": []}},
    }
    reload_owner = BackupService._reload_owner
    calls = []

    def fail_first_pages_reload(self, filename):
        calls.append(filename)
        if filename == "pages.json" and calls.count("pages.json") == 1:
            raise AttributeError("'str' object has no attribute 'items'")
        return reload_owner(self, filename)

    with patch.object(BackupService, "_reload_owner", fail_first_pages_reload):
        response = _post(BackupService(root), body)
    assert response.status_code == 500, response.text
    assert "Original files recovered" in response.json()["detail"]
    for name, contents in before.items():
        assert (root / name).read_bytes() == contents


# ── dry run through the real owners (second QA report) ──────────────────


def _doc(data: dict) -> dict:
    return {BACKUP_FILE_MARKER: True, "schema_version": BACKUP_SCHEMA_VERSION, "data": data}


def _seed_settings(root: Path) -> bytes:
    from src.settings.service import SettingsService

    SettingsService(str(root / "settings.json")).set_boards([{"id": "b1", "device_type": "flagship", "name": "One"}])
    return (root / "settings.json").read_bytes()


def _assert_refused_unchanged(root: Path, before: dict[str, bytes], response, needle: str) -> None:
    assert response.status_code == 400, response.text
    assert needle in response.json()["detail"], response.json()["detail"]
    for name, contents in before.items():
        assert (root / name).read_bytes() == contents, name
    assert not list(root.glob("*.pre-restore-*"))


def test_settings_that_is_not_an_object_is_refused(tmp_path):
    before = {**_seed(tmp_path), "settings.json": _seed_settings(tmp_path)}
    response = _post(BackupService(tmp_path), _doc({"settings": "not-an-object"}))
    _assert_refused_unchanged(tmp_path, before, response, "settings")


def test_board_with_unknown_device_type_is_refused(tmp_path):
    before = {**_seed(tmp_path), "settings.json": _seed_settings(tmp_path)}
    bad = {"board": {"boards": [{"id": "x", "name": None, "output": "nonexistent_output", "device_type": 12345}]}}
    response = _post(BackupService(tmp_path), _doc({"config": {"general": {}}, "settings": bad}))
    _assert_refused_unchanged(tmp_path, before, response, "device_type")


def test_settings_section_the_loader_cannot_read_is_refused(tmp_path):
    before = {**_seed(tmp_path), "settings.json": _seed_settings(tmp_path)}
    response = _post(BackupService(tmp_path), _doc({"settings": {"schema_version": 1, "board": "not-an-object"}}))
    _assert_refused_unchanged(tmp_path, before, response, "settings")


def test_unknown_data_section_is_reported_not_silently_accepted(tmp_path):
    _seed(tmp_path)
    response = _post(BackupService(tmp_path), _doc({"config": {"general": {}}, "junk": {"x": 1}}))
    assert response.status_code == 200, response.text
    assert response.json()["ignored_sections"] == ["junk"]
    assert not (tmp_path / "junk.json").exists()


def test_config_section_of_the_wrong_type_is_refused(tmp_path):
    before = _seed(tmp_path)
    response = _post(BackupService(tmp_path), _doc({"config": {"general": [1, 2, 3]}}))
    _assert_refused_unchanged(tmp_path, before, response, "general")


def test_valid_backup_still_restores(tmp_path):
    _seed(tmp_path)
    good_pages = {"schema_version": 1, "pages": [{"id": "p", "name": "P", "type": "template", "template": ["HI"]}]}
    response = _post(BackupService(tmp_path), _doc({"pages": good_pages, "config": {"general": {"timezone": "UTC"}}}))
    assert response.status_code == 200, response.text
    assert "pages.json" in response.json()["restored_files"]
