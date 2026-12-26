"""A corrupt config.json or pages.json must not crash-loop the API at startup.

QA reproduced on v11: after a bad backup import left ``config.json`` as
``[1, 2, 3]`` and ``pages.json`` as ``"garbage"``, every start died in
``ConfigManager._schema_version_of`` / ``PageStorage._load_locked``. The
store now moves the bad file aside (``*.corrupt-<ts>``), falls back to the
newest valid ``*.pre-restore-*`` snapshot or to defaults, and logs loudly.
"""

import contextlib
import json
import logging
import os
from pathlib import Path

import pytest

from src.config_manager import ConfigManager
from src.pages.storage import PageStorage


@pytest.fixture
def fresh_config_manager():
    ConfigManager._instance = None
    yield
    ConfigManager._instance = None


def _corrupt_files(path: Path) -> list[Path]:
    return sorted(path.parent.glob(f"{path.name}.corrupt-*"))


def _snapshot(path: Path, suffix: str, contents: str, age: int) -> Path:
    snap = path.with_name(f"{path.name}.pre-restore-{suffix}")
    snap.write_text(contents)
    stamp = 1_700_000_000 + age
    os.utime(snap, (stamp, stamp))
    return snap


# ── config.json ─────────────────────────────────────────────────────────


@pytest.mark.parametrize("bad", ["[1, 2, 3]", '"garbage"', "{not json"])
def test_corrupt_config_without_snapshot_boots_on_defaults_and_keeps_the_bad_file(
    tmp_path, fresh_config_manager, caplog, bad
):
    path = tmp_path / "config.json"
    path.write_text(bad)
    with caplog.at_level(logging.CRITICAL, logger="src.storage.corrupt"):
        manager = ConfigManager(config_path=str(path))
    assert isinstance(manager.get_general(), dict)
    assert isinstance(json.loads(path.read_text()), dict)
    [aside] = _corrupt_files(path)
    assert aside.read_text() == bad
    assert any("corrupt" in r.getMessage() for r in caplog.records if r.levelno >= logging.CRITICAL)


def test_corrupt_config_recovers_the_newest_valid_pre_restore_snapshot(tmp_path, fresh_config_manager):
    path = tmp_path / "config.json"
    path.write_text("[1, 2, 3]")
    _snapshot(path, "20260101-000000-older", json.dumps({"general": {"timezone": "Europe/London"}}), age=1)
    _snapshot(path, "20260201-000000-newer", json.dumps({"general": {"timezone": "America/New_York"}}), age=2)
    _snapshot(path, "20260301-000000-bad", "[4, 5, 6]", age=3)
    manager = ConfigManager(config_path=str(path))
    assert manager.get_general()["timezone"] == "America/New_York"
    assert json.loads(path.read_text())["general"]["timezone"] == "America/New_York"
    [aside] = _corrupt_files(path)
    assert aside.read_text() == "[1, 2, 3]"


# ── pages.json ──────────────────────────────────────────────────────────


@pytest.mark.parametrize("bad", ['"garbage"', "[1, 2, 3]", '{"pages": "garbage"}', "{not json"])
def test_corrupt_pages_without_snapshot_starts_empty_and_keeps_the_bad_file(tmp_path, caplog, bad):
    path = tmp_path / "pages.json"
    path.write_text(bad)
    with caplog.at_level(logging.CRITICAL, logger="src.storage.corrupt"):
        storage = PageStorage(str(path))
    assert storage.list_all() == []
    [aside] = _corrupt_files(path)
    assert aside.read_text() == bad
    assert any("corrupt" in r.getMessage() for r in caplog.records if r.levelno >= logging.CRITICAL)


def test_corrupt_pages_recovers_the_newest_valid_pre_restore_snapshot(tmp_path):
    path = tmp_path / "pages.json"
    path.write_text('"garbage"')
    good = {"schema_version": 1, "pages": [{"id": "kept", "name": "Kept", "type": "template", "template": ["HI"]}]}
    _snapshot(path, "20260101-000000-good", json.dumps(good), age=1)
    _snapshot(path, "20260201-000000-bad", '{"pages": "also garbage"}', age=2)
    storage = PageStorage(str(path))
    assert [p.id for p in storage.list_all()] == ["kept"]
    [aside] = _corrupt_files(path)
    assert aside.read_text() == '"garbage"'
    # The recovered document is live on disk, so the next start is clean.
    assert [p.id for p in PageStorage(str(path)).list_all()] == ["kept"]
    assert len(_corrupt_files(path)) == 1


def test_valid_pages_file_is_untouched(tmp_path):
    path = tmp_path / "pages.json"
    PageStorage(str(path))  # writes nothing until a save; seed via create
    storage = PageStorage(str(path))
    from src.pages.models import Page

    storage.create(Page(id="p", name="P", type="template", template=["HI"]))
    before = path.read_bytes()
    assert [p.id for p in PageStorage(str(path)).list_all()] == ["p"]
    assert path.read_bytes() == before
    assert _corrupt_files(path) == []


# ── settings.json ───────────────────────────────────────────────────────


@pytest.mark.parametrize("bad", ['"not-an-object"', "[1, 2, 3]", "{not json"])
def test_corrupt_settings_without_snapshot_boots_on_defaults_and_keeps_the_bad_file(tmp_path, caplog, bad):
    from src.settings.service import SettingsService

    path = tmp_path / "settings.json"
    path.write_text(bad)
    with caplog.at_level(logging.CRITICAL, logger="src.storage.corrupt"):
        service = SettingsService(str(path))
    assert service.get_output_settings().target in {"ui", "board", "both"}
    [aside] = _corrupt_files(path)
    assert aside.read_text() == bad
    assert any("corrupt" in r.getMessage() for r in caplog.records if r.levelno >= logging.CRITICAL)


def test_settings_section_the_loaders_cannot_read_is_quarantined(tmp_path):
    from src.settings.service import SettingsService

    path = tmp_path / "settings.json"
    path.write_text(json.dumps({"schema_version": 1, "board": "not-an-object"}))
    SettingsService(str(path))
    assert len(_corrupt_files(path)) == 1


def test_corrupt_settings_recovers_the_newest_loadable_pre_restore_snapshot(tmp_path):
    from src.settings.service import SettingsService

    path = tmp_path / "settings.json"
    seeded = SettingsService(str(tmp_path / "seed.json"))
    seeded.set_output_target("ui")
    _snapshot(path, "20260101-000000-good", (tmp_path / "seed.json").read_text(), age=1)
    _snapshot(path, "20260201-000000-bad", '"nope"', age=2)
    path.write_text('"not-an-object"')
    service = SettingsService(str(path))
    assert service.get_output_settings().target == "ui"
    assert isinstance(json.loads(path.read_text()), dict)


def test_empty_pages_file_is_treated_as_absent_not_quarantined(tmp_path):
    path = tmp_path / "pages.json"
    path.write_text("")
    assert PageStorage(str(path)).list_all() == []
    assert _corrupt_files(path) == []


def test_env_error_in_a_loader_never_quarantines_a_healthy_settings_file(tmp_path, monkeypatch):
    # FABLE-2733 M2: the loaders read the environment too. A bad variable is
    # not a corrupt file: fail as before, with the file left in place.
    from src.settings.service import SettingsService

    path = tmp_path / "settings.json"
    SettingsService(str(path)).set_boards([{"id": "b1", "device_type": "flagship", "name": "One"}])
    data = json.loads(path.read_text())
    data.pop("mqtt", None)
    path.write_text(json.dumps(data))
    before = path.read_bytes()
    monkeypatch.setenv("MQTT_BROKER_PORT", "abc")
    with pytest.raises(ValueError):
        SettingsService(str(path))
    assert path.read_bytes() == before
    assert _corrupt_files(path) == []


def test_future_schema_pages_are_refused_not_quarantined(tmp_path):
    # FABLE-2733 S1: a newer build's file may have a different shape; it must
    # keep raising SchemaTooNewError (read-only latch), never be moved aside.
    from src.storage.json_store import SchemaTooNewError

    path = tmp_path / "pages.json"
    path.write_text(json.dumps({"schema_version": 999, "pages": {"a": {"name": "future shape"}}}))
    before = path.read_bytes()
    with pytest.raises(SchemaTooNewError):
        PageStorage(str(path))
    assert path.read_bytes() == before
    assert _corrupt_files(path) == []


def _unreadable(path: Path):
    import builtins

    real_open = builtins.open

    def fake_open(file, *args, **kwargs):
        if Path(file) == path:
            raise PermissionError(13, "Permission denied", str(file))
        return real_open(file, *args, **kwargs)

    return fake_open


def test_unreadable_pages_file_is_left_alone(tmp_path, monkeypatch):
    path = tmp_path / "pages.json"
    path.write_text('"garbage"')
    monkeypatch.setattr("builtins.open", _unreadable(path))
    PageStorage(str(path))
    monkeypatch.undo()
    assert path.read_text() == '"garbage"'
    assert _corrupt_files(path) == []


def test_unreadable_config_file_is_left_alone(tmp_path, fresh_config_manager, monkeypatch):
    path = tmp_path / "config.json"
    path.write_text("[1, 2, 3]")
    real_open = Path.open

    def fake_open(self, *args, **kwargs):
        if self == path:
            raise PermissionError(13, "Permission denied", str(self))
        return real_open(self, *args, **kwargs)

    monkeypatch.setattr(Path, "open", fake_open)
    with pytest.raises(PermissionError):
        ConfigManager(config_path=str(path))
    monkeypatch.undo()
    assert path.read_text() == "[1, 2, 3]"
    assert _corrupt_files(path) == []


def test_unreadable_settings_file_is_not_quarantined(tmp_path, monkeypatch):
    from src.settings.service import SettingsService

    path = tmp_path / "settings.json"
    path.write_text('"not-an-object"')
    monkeypatch.setattr("builtins.open", _unreadable(path))
    with contextlib.suppress(OSError):
        SettingsService(str(path))
    monkeypatch.undo()
    assert _corrupt_files(path) == []


# ── snapshot choice, failed move-aside, notice (FABLE-2733 S2/S3/S5) ───


def _pre_update(path: Path, stamp: str, data: dict) -> Path:
    folder = path.parent / "update-backups"
    folder.mkdir(exist_ok=True)
    snap = folder / f"pre-update-{stamp}.json"
    snap.write_text(json.dumps({"fiestaboard_backup": True, "schema_version": 1, "data": data}))
    return snap


def _page_doc(page_id: str) -> str:
    return json.dumps(
        {"schema_version": 1, "pages": [{"id": page_id, "name": page_id, "type": "template", "template": ["HI"]}]}
    )


def test_snapshots_are_ordered_by_the_timestamp_in_their_name_not_mtime(tmp_path):
    path = tmp_path / "pages.json"
    path.write_text('"garbage"')
    # copy2 keeps the source's mtime, so mtime says nothing about restore order.
    _snapshot(path, "20260101-000000-aaaa", _page_doc("older"), age=9)
    _snapshot(path, "20260601-000000-bbbb", _page_doc("newer"), age=1)
    assert [p.id for p in PageStorage(str(path)).list_all()] == ["newer"]


def test_a_newer_pre_update_snapshot_beats_an_old_pre_restore_one(tmp_path):
    path = tmp_path / "pages.json"
    path.write_text('"garbage"')
    _snapshot(path, "20250101-000000-aaaa", _page_doc("stale-restore"), age=1)
    _pre_update(path, "20260601T000000.000Z", {"pages": json.loads(_page_doc("from-update"))})
    assert [p.id for p in PageStorage(str(path)).list_all()] == ["from-update"]


def test_an_empty_file_beside_a_valid_snapshot_is_recovered(tmp_path):
    path = tmp_path / "pages.json"
    path.write_text("")
    _snapshot(path, "20260601-000000-aaaa", _page_doc("kept"), age=1)
    assert [p.id for p in PageStorage(str(path)).list_all()] == ["kept"]
    assert len(_corrupt_files(path)) == 1


def test_a_failed_move_aside_refuses_to_start_rather_than_risk_the_file(tmp_path, monkeypatch):
    from src.storage.corrupt import UnpreservedCorruptFile

    path = tmp_path / "pages.json"
    path.write_text('"garbage"')
    real_replace = Path.replace

    def refuse(self, target):
        if self == path:
            raise PermissionError(13, "read-only", str(self))
        return real_replace(self, target)

    monkeypatch.setattr(Path, "replace", refuse)
    with pytest.raises(UnpreservedCorruptFile):
        PageStorage(str(path))
    monkeypatch.undo()
    assert path.read_text() == '"garbage"'


def test_a_recovered_config_does_not_count_as_a_version_change(tmp_path, fresh_config_manager):
    # Adopting an old snapshot must not trigger the orphan-plugin reconcile or
    # the post-upgrade auto-restore, which could resurrect uninstalled plugins.
    path = tmp_path / "config.json"
    path.write_text("[1, 2, 3]")
    _snapshot(path, "20260601-000000-aaaa", json.dumps({"app_version_seen": "9.0.0", "general": {}}), age=1)
    manager = ConfigManager(config_path=str(path))
    assert manager.version_changed_on_load is False


def test_a_quarantine_is_recorded_for_the_health_endpoint(tmp_path):
    from src.storage.corrupt import quarantined_stores

    path = tmp_path / "pages.json"
    path.write_text('"garbage"')
    PageStorage(str(path))
    assert quarantined_stores(tmp_path) == ["pages.json"]


def test_health_reports_quarantined_stores():
    import asyncio

    from src.paths import get_data_dir
    from src.service_api.routes import health

    assert asyncio.run(health()).quarantined_stores == []
    path = get_data_dir() / "pages.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text('"garbage"')
    PageStorage(str(path))
    assert asyncio.run(health()).quarantined_stores == ["pages.json"]


# ── schedules, collections, panels (FABLE-2733 S4) ──────────────────────


def _other_stores():
    from src.collections.storage import CollectionStorage
    from src.panels.storage import PanelStorage
    from src.schedules.storage import ScheduleStorage

    return [("schedules.json", ScheduleStorage), ("collections.json", CollectionStorage), ("panels.json", PanelStorage)]


@pytest.mark.parametrize("bad", ["[1, 2, 3]", "{not json", '{"schedules": "x", "collections": "x", "panels": "x"}'])
def test_other_stores_quarantine_instead_of_crashing_or_overwriting(tmp_path, bad):
    for filename, owner in _other_stores():
        path = tmp_path / filename
        path.write_text(bad)
        store = owner(str(path))
        assert store.list_all() == []
        [aside] = _corrupt_files(path)
        assert aside.read_text() == bad
