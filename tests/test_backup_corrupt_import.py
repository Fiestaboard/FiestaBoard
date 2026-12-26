"""A malformed backup must never overwrite live stores (QA blocker on v11).

Reproduced live: ``POST /backup/import`` with ``pages: "garbage"`` and
``config: [1, 2, 3]`` answered 500 *after* writing both files, and the next
start crash-looped on the corrupt ``config.json``.
"""

from contextlib import nullcontext
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.backup.routes import router
from src.backup.service import BACKUP_FILE_MARKER, BACKUP_SCHEMA_VERSION, BackupService
from src.paths import get_data_dir

QA_BODY = {BACKUP_FILE_MARKER: True, "schema_version": BACKUP_SCHEMA_VERSION, "data": {"pages": "garbage", "config": [1, 2, 3]}}


def _seed(root: Path) -> dict[str, bytes]:
    files = {
        "config.json": b'{"schema_version": 1, "general": {"timezone": "UTC"}}\n',
        "pages.json": b'{"schema_version": 1, "pages": []}\n',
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
    # Object-shaped stores pass the shape preflight; make the live pages owner
    # blow up on reload (the AttributeError QA saw) after config.json landed.
    root = get_data_dir()
    root.mkdir(parents=True, exist_ok=True)
    before = _seed(root)
    body = {
        BACKUP_FILE_MARKER: True,
        "schema_version": BACKUP_SCHEMA_VERSION,
        "data": {"config": {"schema_version": 1, "general": {"timezone": "Europe/London"}}, "pages": {"pages": []}},
    }
    with patch("src.pages.storage.PageStorage._load", side_effect=[AttributeError("'str' object has no attribute 'items'"), None, None, None]):
        response = _post(BackupService(root), body)
    assert response.status_code == 500, response.text
    assert "Original files recovered" in response.json()["detail"]
    for name, contents in before.items():
        assert (root / name).read_bytes() == contents
