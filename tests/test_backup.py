"""Tests for the backup/restore module and its API endpoints."""

import json
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient

from src.backup.service import (
    BACKUP_FILE_MARKER,
    BACKUP_SCHEMA_VERSION,
    BackupError,
    BackupService,
)

# ── unit tests for BackupService ────────────────────────────────────────────


def _seed_data_dir(data_dir: Path) -> None:
    """Populate *data_dir* with realistic JSON files for round-trip tests."""
    (data_dir / "config.json").write_text(
        json.dumps(
            {
                "board": {
                    "host": "fiestaboard.example.test",
                    "local_api_key": "test_api_key_placeholder",
                }
            }
        )
    )
    (data_dir / "settings.json").write_text(json.dumps({"transitions": {"strategy": "column"}}))
    (data_dir / "pages.json").write_text(
        json.dumps(
            {
                "schema_version": 1,
                "pages": [{"id": "p1", "name": "Hello", "type": "single"}],
            }
        )
    )
    (data_dir / "collections.json").write_text(json.dumps({"schema_version": 1, "collections": []}))
    (data_dir / "schedules.json").write_text(json.dumps({"schedules": [], "default_page_id": None}))
    (data_dir / "panels.json").write_text(
        json.dumps(
            {
                "schema_version": 4,
                "panels": [{"id": "abcdefghijkl", "short_code": 1, "name": "TV", "board_id": "vb1"}],
            }
        )
    )


def test_build_backup_includes_all_data_files(tmp_path):
    _seed_data_dir(tmp_path)
    service = BackupService(data_dir=tmp_path)

    backup = service.build_backup()

    assert backup[BACKUP_FILE_MARKER] is True
    assert backup["schema_version"] == BACKUP_SCHEMA_VERSION
    assert "exported_at" in backup
    assert "app_version" in backup
    assert backup["data"]["config"]["board"]["host"] == "fiestaboard.example.test"
    assert backup["data"]["pages"]["pages"][0]["id"] == "p1"
    assert backup["data"]["settings"]["transitions"]["strategy"] == "column"
    assert backup["data"]["collections"] == {"schema_version": 1, "collections": []}
    assert backup["data"]["schedules"]["schedules"] == []
    # FiestaPanels round-trip too — losing panels.json orphans every panel's
    # virtual board on restore and kills the TVs' /p/{n} URLs.
    assert backup["data"]["panels"]["panels"][0]["id"] == "abcdefghijkl"
    assert isinstance(backup["installed_plugins"], list)


def test_build_backup_with_missing_files_uses_none(tmp_path):
    # Empty data dir — every key should be present with value None.
    service = BackupService(data_dir=tmp_path)

    backup = service.build_backup()

    for key in ("config", "settings", "pages", "collections", "schedules", "panels"):
        assert backup["data"][key] is None


def test_export_to_json_is_valid_json(tmp_path):
    _seed_data_dir(tmp_path)
    service = BackupService(data_dir=tmp_path)

    raw = service.export_to_json()

    parsed = json.loads(raw)
    assert parsed[BACKUP_FILE_MARKER] is True


def test_round_trip_export_then_import(tmp_path):
    src_dir = tmp_path / "src"
    dst_dir = tmp_path / "dst"
    src_dir.mkdir()
    dst_dir.mkdir()
    _seed_data_dir(src_dir)

    backup = BackupService(data_dir=src_dir).build_backup()

    with patch("src.backup.service._reload_services", return_value=[]):
        result = BackupService(data_dir=dst_dir).import_from_dict(backup, reinstall_plugins=False)

    assert result["status"] == "success"
    assert set(result["restored_files"]) == {
        "config.json",
        "settings.json",
        "pages.json",
        "collections.json",
        "schedules.json",
        "panels.json",
    }
    # Data was actually written to the destination.
    assert json.loads((dst_dir / "config.json").read_text())["board"]["host"] == "fiestaboard.example.test"
    assert json.loads((dst_dir / "pages.json").read_text())["pages"][0]["id"] == "p1"
    assert json.loads((dst_dir / "panels.json").read_text())["panels"][0]["id"] == "abcdefghijkl"


def test_reload_services_keeps_the_panel_owner_reloaded_during_the_write(tmp_path):
    """The panel owner is reloaded in place under its lock during the restore
    (BackupService._reload_owner), so the final reload must not drop it: a
    request or plugin reinstall may already hold it (FABLE-2733 M1).
    tests/test_backup_live_config_reload.py covers the restored panels being live."""
    import src.panels.service as panels_service_module
    from src.backup.service import _reload_services
    from src.panels.storage import PanelStorage

    owner = panels_service_module.PanelService(storage=PanelStorage(storage_file=str(tmp_path / "panels.json")))
    panels_service_module._panel_service = owner
    with patch("src.plugins.get_plugin_registry"):
        _reload_services()
    assert panels_service_module._panel_service is owner


def test_import_preserves_existing_files_as_pre_restore_backup(tmp_path):
    _seed_data_dir(tmp_path)
    # Make config.json's existing content distinct so we can tell it apart
    # from what's about to be restored.
    (tmp_path / "config.json").write_text(json.dumps({"marker": "OLD"}))

    backup = {
        BACKUP_FILE_MARKER: True,
        "schema_version": BACKUP_SCHEMA_VERSION,
        "data": {"config": {"marker": "NEW"}},
    }

    with patch("src.backup.service._reload_services", return_value=[]):
        result = BackupService(data_dir=tmp_path).import_from_dict(backup, reinstall_plugins=False)

    assert json.loads((tmp_path / "config.json").read_text()) == {"marker": "NEW"}

    # The original file should have been preserved with the pre-restore suffix.
    suffix = result["pre_restore_backup_suffix"]
    preserved = tmp_path / f"config.json{suffix}"
    assert preserved.exists()
    assert json.loads(preserved.read_text()) == {"marker": "OLD"}


def test_import_skips_missing_data_keys(tmp_path):
    _seed_data_dir(tmp_path)
    backup = {
        BACKUP_FILE_MARKER: True,
        "schema_version": BACKUP_SCHEMA_VERSION,
        "data": {"config": {"only": "this"}},
    }

    with patch("src.backup.service._reload_services", return_value=[]):
        result = BackupService(data_dir=tmp_path).import_from_dict(backup, reinstall_plugins=False)

    assert "config.json" in result["restored_files"]
    # All other keys absent from the backup should be reported as skipped.
    assert "pages.json" in result["skipped_files"]
    assert "schedules.json" in result["skipped_files"]


def test_import_rejects_non_dict(tmp_path):
    service = BackupService(data_dir=tmp_path)
    with pytest.raises(BackupError):
        service.import_from_dict([1, 2, 3])


def test_import_rejects_missing_marker(tmp_path):
    service = BackupService(data_dir=tmp_path)
    with pytest.raises(BackupError):
        service.import_from_dict({"schema_version": 1, "data": {}})


def test_import_rejects_newer_schema_version(tmp_path):
    service = BackupService(data_dir=tmp_path)
    with pytest.raises(BackupError):
        service.import_from_dict(
            {
                BACKUP_FILE_MARKER: True,
                "schema_version": BACKUP_SCHEMA_VERSION + 1,
                "data": {},
            }
        )


def test_import_from_json_rejects_invalid_json(tmp_path):
    service = BackupService(data_dir=tmp_path)
    with pytest.raises(BackupError):
        service.import_from_json("{not valid json")


def test_restore_forces_a_full_plugin_registry_reload():
    """A restore rewrites every plugin's stored config, so the live plugin
    objects — which still hold the pre-restore config — must be rebuilt."""
    from src.backup.service import _reload_services

    fake_registry = MagicMock()
    with patch("src.plugins.get_plugin_registry", return_value=fake_registry, create=True):
        _reload_services()

    fake_registry.initialize.assert_called_once_with(force=True)


def test_collect_installed_plugins_skips_builtins(tmp_path):
    fake_source_builtin = MagicMock(source_type="builtin", repository_url="")
    fake_source_external = MagicMock(
        source_type="external",
        repository_url="https://github.com/example/plugin.git",
    )

    fake_loader = MagicMock(
        plugin_sources={
            "date_time": fake_source_builtin,
            "weather": fake_source_external,
        }
    )
    fake_registry = MagicMock(_loader=fake_loader)

    with patch("src.plugins.get_plugin_registry", return_value=fake_registry, create=True):
        plugins = BackupService._collect_installed_plugins()

    assert len(plugins) == 1
    assert plugins[0]["plugin_id"] == "weather"
    assert plugins[0]["source_type"] == "external"
    assert plugins[0]["repository_url"].startswith("https://")


def test_reinstall_plugins_skips_already_installed(tmp_path):
    fake_registry = MagicMock()
    fake_registry.get_plugin.return_value = object()  # already installed
    fake_registry.install_from_registry.return_value = []

    with patch("src.plugins.get_plugin_registry", return_value=fake_registry, create=True):
        result = BackupService._reinstall_plugins(
            [
                {
                    "plugin_id": "weather",
                    "source_type": "registry",
                    "repository_url": "https://example.com/p.git",
                }
            ]
        )

    assert result["already_present"] == ["weather"]
    assert result["installed"] == []
    fake_registry.install_from_registry.assert_not_called()
    fake_registry.install_from_git.assert_not_called()


def test_reinstall_plugins_records_failures(tmp_path):
    fake_registry = MagicMock()
    fake_registry.get_plugin.return_value = None
    fake_registry.install_from_registry.return_value = ["clone failed"]

    with patch("src.plugins.get_plugin_registry", return_value=fake_registry, create=True):
        result = BackupService._reinstall_plugins(
            [
                {
                    "plugin_id": "weather",
                    "source_type": "registry",
                    "repository_url": "https://example.com/p.git",
                }
            ]
        )

    assert result["installed"] == []
    assert result["failed"] and result["failed"][0]["plugin_id"] == "weather"


def test_reinstall_plugins_does_not_leak_install_error_text(tmp_path):
    """Install errors embed git/loader exception text (URLs, paths, stderr).
    They belong in the server log, not in the API response (CodeQL
    py/stack-trace-exposure, alert #64)."""
    fake_registry = MagicMock()
    fake_registry.get_plugin.return_value = None
    fake_registry.install_from_registry.return_value = ["git clone failed: SECRET_INTERNAL_XYZ /root/.ssh detail"]

    with patch("src.plugins.get_plugin_registry", return_value=fake_registry, create=True):
        result = BackupService._reinstall_plugins(
            [
                {
                    "plugin_id": "weather",
                    "source_type": "registry",
                    "repository_url": "https://example.com/p.git",
                }
            ]
        )

    assert result["failed"] and result["failed"][0]["plugin_id"] == "weather"
    assert "SECRET_INTERNAL_XYZ" not in repr(result)
    assert result["failed"][0]["error"] == "install failed (see server logs)"


def test_reinstall_plugins_installs_registry_plugin(tmp_path):
    """A registry plugin not yet present should be installed and appear in
    the 'installed' list."""
    fake_registry = MagicMock()
    fake_registry.get_plugin.return_value = None  # not yet installed
    fake_registry.install_from_registry.return_value = []  # success — no errors

    with patch("src.plugins.get_plugin_registry", return_value=fake_registry, create=True):
        result = BackupService._reinstall_plugins(
            [
                {
                    "plugin_id": "stocks",
                    "source_type": "registry",
                    "repository_url": "https://example.com/stocks.git",
                }
            ]
        )

    fake_registry.install_from_registry.assert_called_once_with("stocks")
    assert result["installed"] == ["stocks"]
    assert result["attempted"] == ["stocks"]
    assert result["failed"] == []
    assert result["manual_reinstall_required"] == []


def test_reinstall_plugins_rejects_malicious_plugin_id(tmp_path):
    """Plugin IDs with shell metacharacters must be rejected before reaching
    the install pipeline."""
    fake_registry = MagicMock()
    fake_registry.get_plugin.return_value = None

    with patch("src.plugins.get_plugin_registry", return_value=fake_registry, create=True):
        result = BackupService._reinstall_plugins(
            [
                {
                    # Plugin id with shell metacharacter must be rejected.
                    "plugin_id": "weather; rm -rf /",
                    "source_type": "registry",
                    "repository_url": "https://example.com/p.git",
                },
            ]
        )

    assert result["installed"] == []
    assert result["attempted"] == []
    assert len(result["failed"]) == 1
    fake_registry.install_from_registry.assert_not_called()
    fake_registry.install_from_git.assert_not_called()


def test_reinstall_plugins_skips_external_git_plugins(tmp_path):
    """External git plugins (non-registry source_type) must never trigger an
    install call — they are surfaced in manual_reinstall_required instead.
    This prevents user-controlled repository_url from the backup JSON from
    flowing into subprocess (py/command-line-injection)."""
    fake_registry = MagicMock()
    fake_registry.get_plugin.return_value = None

    with patch("src.plugins.get_plugin_registry", return_value=fake_registry, create=True):
        result = BackupService._reinstall_plugins(
            [
                {
                    "plugin_id": "weather",
                    "source_type": "external",
                    "repository_url": "https://github.com/Org/fiestaboard-plugin--weather",
                },
                {
                    "plugin_id": "surf",
                    "source_type": "git",
                    "repository_url": "https://github.com/Org/fiestaboard-plugin--surf",
                },
            ]
        )

    # No install calls whatsoever
    fake_registry.install_from_git.assert_not_called()
    fake_registry.install_from_registry.assert_not_called()

    # Both plugins appear in manual_reinstall_required with repo URL preserved
    assert result["installed"] == []
    assert result["attempted"] == []
    required = result["manual_reinstall_required"]
    assert len(required) == 2
    assert required[0]["plugin_id"] == "weather"
    assert required[0]["reason"] == "external_git_plugin"
    assert "repository_url" in required[0]
    assert required[1]["plugin_id"] == "surf"


# ── API endpoint tests ──────────────────────────────────────────────────────


@pytest.fixture()
def client_with_data_dir(tmp_path):
    """TestClient backed by a BackupService pointed at *tmp_path*."""
    from src.api_server import app
    from src.backup import service as backup_service_mod

    _seed_data_dir(tmp_path)
    test_service = BackupService(data_dir=tmp_path)
    backup_service_mod._backup_service = test_service
    try:
        with patch.object(backup_service_mod, "_reload_services", return_value=[]):
            yield TestClient(app), tmp_path
    finally:
        backup_service_mod._backup_service = None


def test_export_endpoint_returns_attachment(client_with_data_dir):
    client, _ = client_with_data_dir

    response = client.get("/backup/export")

    assert response.status_code == 200
    disposition = response.headers.get("content-disposition", "")
    assert "attachment" in disposition
    assert "fiestaboard-backup-" in disposition
    body = response.json()
    assert body[BACKUP_FILE_MARKER] is True
    assert body["data"]["config"]["board"]["host"] == "fiestaboard.example.test"


def test_import_endpoint_round_trip(client_with_data_dir):
    client, data_dir = client_with_data_dir

    backup = client.get("/backup/export").json()

    # Mutate a value in the backup so we can confirm import wrote it.
    backup["data"]["config"]["board"]["host"] = "new-host.example.test"

    response = client.post("/backup/import?reinstall_plugins=false", json=backup)

    assert response.status_code == 200, response.text
    body = response.json()
    # Phase 2 Task 8: the "status": "success" envelope is gone — the 200 is the
    # success, and restored_files is what the caller actually reads.
    assert "status" not in body
    assert "config.json" in body["restored_files"]
    assert json.loads((data_dir / "config.json").read_text())["board"]["host"] == "new-host.example.test"


def test_import_endpoint_rejects_invalid_payload(client_with_data_dir):
    client, _ = client_with_data_dir

    response = client.post("/backup/import", json={"definitely": "not a backup"})

    assert response.status_code == 400
    assert "marker" in response.json()["detail"].lower()


def test_import_endpoint_does_not_leak_plugin_install_errors(client_with_data_dir):
    """The import summary is returned verbatim to the browser, so a failed
    plugin reinstall must not carry raw git/loader exception text (CodeQL
    py/stack-trace-exposure, alert #64)."""
    client, _ = client_with_data_dir

    backup = client.get("/backup/export").json()
    backup["installed_plugins"] = [
        {
            "plugin_id": "weather",
            "source_type": "registry",
            "repository_url": "https://example.com/p.git",
        }
    ]

    fake_registry = MagicMock()
    fake_registry.get_plugin.return_value = None
    fake_registry.install_from_registry.return_value = ["git clone failed: SECRET_INTERNAL_XYZ /root/.ssh detail"]

    with patch("src.plugins.get_plugin_registry", return_value=fake_registry, create=True):
        response = client.post("/backup/import", json=backup)

    assert response.status_code == 200
    assert "SECRET_INTERNAL_XYZ" not in response.text
    body = response.json()
    assert body["plugins"]["failed"] and body["plugins"]["failed"][0]["plugin_id"] == "weather"


# ── restore vs. concurrent store writes (#1860) ─────────────────────────────


def test_restore_survives_a_concurrent_settings_save(monkeypatch):
    """A restore and an in-flight settings save must both land coherently.

    Repro from review of #1860: a settings PUT is paused inside ``json.dump``
    (holding the settings store's lock) while a restore rewrites
    ``settings.json``. With both writers staging at the same
    ``<file>.<pid>.tmp`` name and the restore taking no store lock, the
    restore's rename adopts the paused writer's inode; the resumed save then
    scribbles over the restored file in place and its own final rename dies
    with FileNotFoundError — a corrupted or silently reverted restore.
    """
    import threading

    from src.paths import get_data_dir
    from src.settings.service import get_settings_service

    data_dir = get_data_dir()
    settings_file = data_dir / "settings.json"
    svc = get_settings_service()  # the live singleton — owns the settings lock

    # Use the current supported shape: restore now reloads the same settings
    # owner immediately, which would migrate/seed a legacy partial document.
    # Keep the exact byte-content assertion below for this concurrent-write test.
    svc._save_to_file()
    restore_payload = json.loads(settings_file.read_text())
    restore_payload["padding_so_the_restore_is_longer_than_the_settings_dump"] = "x" * 512
    backup = {
        BACKUP_FILE_MARKER: True,
        "schema_version": BACKUP_SCHEMA_VERSION,
        "data": {"settings": restore_payload},
    }

    real_dump = json.dump
    settings_ident: list[int] = []
    paused_in_dump = threading.Event()
    resume_dump = threading.Event()
    errors: list[BaseException] = []

    def pausing_dump(obj, fh, **kwargs):
        if settings_ident and threading.get_ident() == settings_ident[0]:
            paused_in_dump.set()
            assert resume_dump.wait(15), "orchestration stalled: dump never resumed"
        return real_dump(obj, fh, **kwargs)

    monkeypatch.setattr("src.atomic_io.json.dump", pausing_dump)

    def settings_save():
        settings_ident.append(threading.get_ident())
        try:
            svc._atomic_write_json({"display": {"reduce_motion": True}})
        except BaseException as exc:
            errors.append(exc)

    def run_restore():
        try:
            with patch("src.backup.service._reload_services", return_value=[]):
                BackupService(data_dir=data_dir).import_from_dict(backup, reinstall_plugins=False)
        except BaseException as exc:
            errors.append(exc)

    saver = threading.Thread(target=settings_save)
    saver.start()
    assert paused_in_dump.wait(15), "settings save never reached json.dump"

    restorer = threading.Thread(target=run_restore)
    restorer.start()
    # Post-fix the restore blocks on the settings store lock, so this join
    # times out; pre-fix it sails through and clobbers the paused writer.
    restorer.join(timeout=1.5)

    resume_dump.set()
    saver.join(timeout=15)
    restorer.join(timeout=15)
    assert not saver.is_alive() and not restorer.is_alive(), "writer threads wedged"

    assert errors == [], f"a writer blew up: {errors!r}"
    on_disk = json.loads(settings_file.read_text())  # corrupt pre-fix
    assert on_disk == restore_payload, "restore was silently reverted by the concurrent save"
