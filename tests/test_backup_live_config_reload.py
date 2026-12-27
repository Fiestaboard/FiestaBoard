"""A restore must reload the live config and panels owners before anything
else can write them (FABLE-2733 M1).

ConfigManager rewrites the whole file from memory on every save. If the
restore left its pre-restore document in memory until the final service
reload, a config write in between (the plugin reinstall clears a removal
tombstone) put the old config back on disk while the restore reported success.
"""

import json
from unittest.mock import patch

from src.backup.service import BACKUP_FILE_MARKER, BACKUP_SCHEMA_VERSION, BackupService
from src.config_manager import get_config_manager
from src.paths import get_data_dir


def _doc(data):
    return {
        BACKUP_FILE_MARKER: True,
        "schema_version": BACKUP_SCHEMA_VERSION,
        "data": data,
        "installed_plugins": [{"id": "example", "repository": "https://github.com/example/example"}],
    }


def test_config_write_during_plugin_reinstall_keeps_the_restored_config():
    root = get_data_dir()
    manager = get_config_manager()
    manager.set_general({"timezone": "Europe/London"})
    restored = json.loads((root / "config.json").read_text())
    restored["general"]["timezone"] = "America/New_York"

    def reinstall(self, installed_meta):
        # Any ConfigManager save in this window (install_from_registry ends by
        # clearing the plugin's removal tombstone) rewrites the whole file.
        get_config_manager().set_general({"instance_name": "after reinstall"})
        return {"attempted": [], "installed": [], "already_present": [], "failed": [], "manual_reinstall_required": []}

    with (
        patch.object(BackupService, "_reinstall_plugins", reinstall),
        patch("src.backup.service._reload_services", return_value=[]),
    ):
        result = BackupService(root).import_from_dict(_doc({"config": restored}), reinstall_plugins=True)

    assert result["status"] == "success"
    on_disk = json.loads((root / "config.json").read_text())
    assert on_disk["general"]["timezone"] == "America/New_York"
    assert on_disk["general"]["instance_name"] == "after reinstall"
    assert get_config_manager().get_general()["timezone"] == "America/New_York"


def test_restored_panels_are_live_on_the_same_owner():
    from src.panels.service import get_panel_service
    from src.panels.storage import CURRENT_SCHEMA_VERSION

    root = get_data_dir()
    service = get_panel_service()
    service.storage._save()  # the live owner's pre-restore document: no panels
    restored = {
        "schema_version": CURRENT_SCHEMA_VERSION,
        "panels": [{"id": "panel-restored", "short_code": 1, "name": "Restored", "board_id": "b1"}],
    }
    with patch("src.backup.service._reload_services", return_value=[]):
        BackupService(root).import_from_dict(_doc({"panels": restored}), reinstall_plugins=False)
    # The same live owner saves next. It must already hold the restored
    # document, or its save puts the pre-restore panels back on disk.
    assert service.storage.get("panel-restored") is not None
    service.storage._save()
    assert [p["id"] for p in json.loads((root / "panels.json").read_text())["panels"]] == ["panel-restored"]
