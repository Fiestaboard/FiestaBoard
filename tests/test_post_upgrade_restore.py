"""Tests for post-upgrade config auto-restore (#1102 / #948)."""

import json
from unittest.mock import MagicMock

import src.api_server as api_server


def test_restore_set_recovers_timezone_lost_to_default():
    snap = {"general": {"timezone": "America/New_York", "instance_name": "Kitchen"}}
    live = {"general": {"timezone": "America/Los_Angeles", "instance_name": ""}}
    result = api_server._build_post_upgrade_restore_set(snap, live)
    assert result["general"]["timezone"] == "America/New_York"
    assert result["general"]["instance_name"] == "Kitchen"


def test_restore_set_ignores_unchanged_general():
    snap = {"general": {"timezone": "America/New_York", "instance_name": "Kitchen"}}
    live = {"general": {"timezone": "America/New_York", "instance_name": "Kitchen"}}
    result = api_server._build_post_upgrade_restore_set(snap, live)
    assert "general" not in result


def test_restore_set_recovers_disabled_enabled_plugin_with_secrets():
    snap = {"plugins": {"weather": {"enabled": True, "api_key": "real-key", "location": "NYC"}}}
    live = {"plugins": {"weather": {"enabled": False}}}
    result = api_server._build_post_upgrade_restore_set(snap, live)
    assert result["plugins"]["weather"] == snap["plugins"]["weather"]


def test_restore_set_recovers_missing_enabled_plugin():
    snap = {"plugins": {"stocks": {"enabled": True, "finnhub_api_key": "k"}}}
    live = {"plugins": {}}
    result = api_server._build_post_upgrade_restore_set(snap, live)
    assert "stocks" in result["plugins"]


def test_restore_set_recovers_plugin_that_lost_only_its_secret():
    snap = {"plugins": {"weather": {"enabled": True, "openweathermap_api_key": "real"}}}
    live = {"plugins": {"weather": {"enabled": True, "openweathermap_api_key": ""}}}
    result = api_server._build_post_upgrade_restore_set(snap, live)
    # the FULL snapshot plugin config is restored, not just the lost secret key
    assert result["plugins"]["weather"] == snap["plugins"]["weather"]


def test_restore_set_does_not_resurrect_deliberately_deleted_enabled_plugin():
    # User uninstalled the plugin (tombstoned) -> the snapshot's enabled entry
    # must NOT come back after an update (#1394).
    snap = {"plugins": {"stocks": {"enabled": True, "finnhub_api_key": "k"}}}
    live = {"plugins": {}, "removed_plugins": ["stocks"]}
    result = api_server._build_post_upgrade_restore_set(snap, live)
    assert result.get("plugins", {}) == {}


def test_restore_set_does_not_resurrect_instances_of_deleted_plugin():
    # A base-plugin tombstone also covers its named instances ("stocks:sf").
    snap = {"plugins": {"stocks:sf": {"enabled": True, "finnhub_api_key": "k"}}}
    live = {"plugins": {}, "removed_plugins": ["stocks"]}
    result = api_server._build_post_upgrade_restore_set(snap, live)
    assert result.get("plugins", {}) == {}


def test_restore_set_instance_tombstone_only_blocks_that_instance():
    snap = {
        "plugins": {
            "stocks": {"enabled": True, "finnhub_api_key": "k"},
            "stocks:sf": {"enabled": True},
        }
    }
    live = {"plugins": {}, "removed_plugins": ["stocks:sf"]}
    result = api_server._build_post_upgrade_restore_set(snap, live)
    assert set(result.get("plugins", {})) == {"stocks"}


def test_restore_set_still_recovers_plugin_with_unrelated_tombstone():
    snap = {"plugins": {"stocks": {"enabled": True, "finnhub_api_key": "k"}}}
    live = {"plugins": {}, "removed_plugins": ["weather"]}
    result = api_server._build_post_upgrade_restore_set(snap, live)
    assert "stocks" in result["plugins"]


def test_restore_set_tolerates_malformed_removed_plugins():
    snap = {"plugins": {"stocks": {"enabled": True}}}
    live = {"plugins": {}, "removed_plugins": "not-a-list"}
    result = api_server._build_post_upgrade_restore_set(snap, live)
    assert "stocks" in result["plugins"]


def test_restore_set_does_not_resurrect_disabled_plugin():
    # User deliberately disabled it under the old version -> snapshot has enabled False.
    snap = {"plugins": {"weather": {"enabled": False, "api_key": "real-key"}}}
    live = {"plugins": {}}
    result = api_server._build_post_upgrade_restore_set(snap, live)
    assert result.get("plugins", {}) == {}


def test_restore_set_empty_when_nothing_regressed():
    snap = {"general": {"timezone": "America/New_York"}, "plugins": {"weather": {"enabled": True}}}
    live = {"general": {"timezone": "America/New_York"}, "plugins": {"weather": {"enabled": True}}}
    assert api_server._build_post_upgrade_restore_set(snap, live) == {}


def _seed_snapshot(tmp_path, config_payload):
    snap = tmp_path / "pre-update-20260101T000000.000Z.json"
    snap.write_text(json.dumps({"data": {"config": config_payload}}))
    return snap


def test_auto_restore_applies_general_and_plugins(tmp_path, monkeypatch):
    snap_path = _seed_snapshot(
        tmp_path,
        {
            "general": {"timezone": "America/New_York", "instance_name": "Kitchen"},
            "plugins": {"weather": {"enabled": True, "api_key": "real"}},
        },
    )
    cm = MagicMock()
    cm.version_changed_on_load = True
    cm.get_all.return_value = {
        "general": {"timezone": "America/Los_Angeles", "instance_name": ""},
        "plugins": {"weather": {"enabled": False}},
    }
    monkeypatch.setattr(api_server, "get_config_manager", lambda: cm)
    monkeypatch.setattr(api_server, "_resolve_snapshot_name", lambda name=None: snap_path)
    reset_called = MagicMock()
    monkeypatch.setattr(api_server, "reset_time_service", reset_called)
    monkeypatch.delenv("FIESTABOARD_AUTO_RESTORE", raising=False)

    summary = api_server._auto_restore_post_upgrade_regression()

    cm.set_general.assert_called_once()
    assert cm.set_general.call_args[0][0] == {
        "timezone": "America/New_York",
        "instance_name": "Kitchen",
    }
    cm.set_plugin_config.assert_called_once_with("weather", {"enabled": True, "api_key": "real"})
    reset_called.assert_called_once()
    # summary lists are sorted() -> alphabetical
    assert summary == {"general": ["instance_name", "timezone"], "plugins": ["weather"]}


def test_auto_restore_noop_when_not_version_change(tmp_path, monkeypatch):
    cm = MagicMock()
    cm.version_changed_on_load = False
    monkeypatch.setattr(api_server, "get_config_manager", lambda: cm)
    monkeypatch.delenv("FIESTABOARD_AUTO_RESTORE", raising=False)
    assert api_server._auto_restore_post_upgrade_regression() == {}
    cm.set_general.assert_not_called()


def test_auto_restore_noop_when_disabled_by_env(tmp_path, monkeypatch):
    cm = MagicMock()
    cm.version_changed_on_load = True
    monkeypatch.setattr(api_server, "get_config_manager", lambda: cm)
    monkeypatch.setenv("FIESTABOARD_AUTO_RESTORE", "0")
    assert api_server._auto_restore_post_upgrade_regression() == {}
    cm.set_general.assert_not_called()


def test_auto_restore_noop_when_nothing_regressed(tmp_path, monkeypatch):
    snap_path = _seed_snapshot(tmp_path, {"general": {"timezone": "America/New_York"}, "plugins": {}})
    cm = MagicMock()
    cm.version_changed_on_load = True
    cm.get_all.return_value = {"general": {"timezone": "America/New_York"}, "plugins": {}}
    monkeypatch.setattr(api_server, "get_config_manager", lambda: cm)
    monkeypatch.setattr(api_server, "_resolve_snapshot_name", lambda name=None: snap_path)
    monkeypatch.setattr(api_server, "reset_time_service", MagicMock())
    monkeypatch.delenv("FIESTABOARD_AUTO_RESTORE", raising=False)
    assert api_server._auto_restore_post_upgrade_regression() == {}
    cm.set_general.assert_not_called()


def test_auto_restore_skips_one_unrestorable_plugin_and_restores_the_rest(tmp_path, monkeypatch, caplog):
    # Before the plugin registry loads, a literal "***" in a snapshot config
    # cannot be told from a masked echo, so that one plugin is refused. The
    # remaining plugins must still be restored, and the skip must be visible.
    import logging

    import src.plugins.registry as registry_module
    from src.config_manager import ConfigManager

    monkeypatch.setattr(registry_module, "_registry", None)
    snap_path = _seed_snapshot(
        tmp_path,
        {
            "plugins": {
                "aaa_marker": {"enabled": True, "separator": "***"},
                "zzz_weather": {"enabled": True, "api_key": "real"},
            }
        },
    )
    cm = ConfigManager(config_path=str(tmp_path / "config.json"))
    cm._version_changed_on_load = True
    cm._config["plugins"] = {"aaa_marker": {"enabled": False}, "zzz_weather": {"enabled": False}}
    monkeypatch.setattr(api_server, "get_config_manager", lambda: cm)
    monkeypatch.setattr(api_server, "_resolve_snapshot_name", lambda name=None: snap_path)
    reset_called = MagicMock()
    monkeypatch.setattr(api_server, "reset_time_service", reset_called)
    monkeypatch.delenv("FIESTABOARD_AUTO_RESTORE", raising=False)

    with caplog.at_level(logging.WARNING, logger="src.api_server"):
        summary = api_server._auto_restore_post_upgrade_regression()

    assert cm.get_plugin_config("zzz_weather", include_env_overrides=False) == {"enabled": True, "api_key": "real"}
    assert summary["plugins"] == ["zzz_weather"]
    reset_called.assert_called_once()
    assert any("aaa_marker" in record.getMessage() for record in caplog.records)
