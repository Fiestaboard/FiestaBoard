"""Unit tests for :class:`src.plugins.service.PluginService` (issue #1757).

The service owns the mutate → persist → reset-display → reset-template-engine
orchestration that used to be copy-pasted across five REST handlers, plus the
only sanctioned reach into ``ConfigManager._mask_sensitive`` (the update-status
cache is cleared through the registry's own locked accessor, #1828). These
tests pin the sequence and the error
contract; the HTTP-visible behavior on top is pinned by the response-shape
goldens (tests/test_response_shape_goldens.py) and the lifecycle round-trip
suite.
"""

from __future__ import annotations

from unittest.mock import Mock, patch

import pytest

from src.plugins.errors import (
    PluginConfigInvalid,
    PluginNotFound,
    PluginOperationRejected,
)
from src.plugins.service import PluginService, sanitize_optional_plugin_id


class _Recorder:
    """Records the order of orchestration steps across collaborators."""

    def __init__(self) -> None:
        self.steps: list[str] = []


def _service(recorder: _Recorder, *, config_errors: list[str] | None = None) -> PluginService:
    registry = Mock()
    registry.get_plugin.return_value = object()
    registry.get_manifest.return_value.settings_schema = {}
    registry.validate_plugin_config.side_effect = lambda pid, cfg: (
        recorder.steps.append("validate"),
        list(config_errors or []),
    )[1]
    registry.apply_stored_config.side_effect = lambda pid, cfg: (recorder.steps.append("apply"), [])[1]
    registry.set_plugin_config.return_value = []

    def change_enabled(_pid, *, before_change=None, enabled):
        if before_change is not None:
            before_change()
        recorder.steps.append("registry_enable" if enabled else "registry_disable")
        return True

    registry.enable_plugin.side_effect = lambda pid, **kwargs: change_enabled(pid, enabled=True, **kwargs)
    registry.disable_plugin.side_effect = lambda pid, **kwargs: change_enabled(pid, enabled=False, **kwargs)
    registry.parse_instance_key.side_effect = lambda pid: (pid.partition(":")[0], pid.partition(":")[2] or None)
    registry.make_instance_key.side_effect = lambda base, label: f"{base}:{label}"
    registry.create_instance.return_value = []

    def create_instance(base_id, label, *, before_change=None):
        errors = registry.create_instance.return_value
        if not errors and before_change is not None:
            before_change()
        return errors

    registry.create_instance.side_effect = create_instance
    registry.delete_instance.return_value = []

    def delete_instance(base_id, label, *, before_change=None):
        errors = registry.delete_instance.return_value
        if not errors and before_change is not None:
            before_change()
        return errors

    registry.delete_instance.side_effect = delete_instance
    registry.commit_plugin_config.side_effect = lambda _pid, persist: (persist(), True)[1]
    # The real registry pops under its own lock (#1828); mimic that here so
    # the service's delegation is observable end-to-end.
    registry.clear_update_status.side_effect = lambda pid: registry._update_status.pop(pid, None)

    config_manager = Mock()
    # Stateful like the real thing: reads reflect the last persisted config,
    # per plugin id, and an unknown id reads back None. The service re-reads
    # after persisting (to re-seed live config with the env overlay, #1864);
    # a fixed return_value would feed it a stale pre-save dict no real
    # ConfigManager ever returns and fake a phantom overlay diff.
    stored_configs: dict[str, dict] = {"alpha": {"api_key": "test_key_123"}}

    def _persist_config(pid, cfg):
        recorder.steps.append("persist")
        stored_configs[pid] = dict(cfg)

    config_manager.get_plugin_config.side_effect = lambda pid, include_env_overrides=True: (
        dict(stored_configs[pid]) if pid in stored_configs else None
    )
    config_manager.set_plugin_config.side_effect = _persist_config

    def prepare_instance(plugin_id):
        stored = config_manager.get_plugin_config(plugin_id)
        if not stored:
            config_manager.set_plugin_config(plugin_id, {"enabled": False})
        config_manager.clear_plugin_removed(plugin_id)
        return stored

    config_manager.prepare_plugin_instance_config.side_effect = prepare_instance
    config_manager.enable_plugin.side_effect = lambda pid: recorder.steps.append("persist")
    config_manager.disable_plugin.side_effect = lambda pid: recorder.steps.append("persist")
    config_manager.delete_plugin_config.side_effect = lambda pid: recorder.steps.append("persist")
    config_manager.delete_plugin_instance_config.side_effect = lambda pid: recorder.steps.append("persist")
    config_manager._mask_sensitive.side_effect = lambda cfg, **kwargs: dict.fromkeys(cfg, "***")

    return PluginService(
        registry=registry,
        config_manager=config_manager,
        reset_display=lambda: recorder.steps.append("reset_display"),
        reset_template=lambda: recorder.steps.append("reset_template"),
    )


ORCHESTRATION_TAIL = ["persist", "reset_display", "reset_template"]


def test_update_plugin_config_runs_validate_persist_reset_in_order():
    rec = _Recorder()
    svc = _service(rec)

    masked = svc.update_plugin_config("alpha", {"api_key": "new_key", "location": "NYC"})

    assert rec.steps == ["validate", "persist", "apply", "reset_display", "reset_template"]
    # The response echoes the full config that was just saved, masked.
    assert masked == {"api_key": "***", "location": "***"}


def test_update_plugin_config_validation_failure_neither_persists_nor_resets():
    rec = _Recorder()
    svc = _service(rec, config_errors=["api_key: too short"])

    with pytest.raises(PluginConfigInvalid) as exc_info:
        svc.update_plugin_config("alpha", {"api_key": "x"})

    assert exc_info.value.errors == ["api_key: too short"]
    assert rec.steps == ["validate"], "a rejected config must not be saved or applied"


def test_update_plugin_config_unmasks_the_sentinel_before_validation():
    """A posted '***' must reach the registry as the stored secret (#1743)."""
    rec = _Recorder()
    svc = _service(rec)

    svc.update_plugin_config("alpha", {"api_key": "***"})

    seen = svc.registry.validate_plugin_config.call_args[0][1]
    assert seen["api_key"] == "test_key_123"


@pytest.mark.parametrize(
    ("method", "args"),
    [
        ("enable_plugin", ("alpha",)),
        ("disable_plugin", ("alpha",)),
        ("delete_instance", ("alpha", "work")),
    ],
    ids=["enable", "disable", "delete_instance"],
)
def test_every_mutation_ends_with_the_same_reset_tail(method, args):
    rec = _Recorder()
    svc = _service(rec)

    getattr(svc, method)(*args)

    assert rec.steps[-2:] == ["reset_display", "reset_template"]
    assert "persist" in rec.steps


def test_create_instance_persists_then_resets():
    rec = _Recorder()
    svc = _service(rec)
    svc.config_manager.get_plugin_config.return_value = None  # fresh instance

    base_id, compound_key = svc.create_instance("alpha", "work")

    assert (base_id, compound_key) == ("alpha", "alpha:work")
    assert rec.steps == ORCHESTRATION_TAIL
    svc.config_manager.clear_plugin_removed.assert_called_once_with("alpha:work")


def test_unknown_plugin_raises_not_found_for_config_enable_and_disable():
    rec = _Recorder()
    svc = _service(rec)
    svc.registry.get_plugin.return_value = None

    for call in (
        lambda: svc.update_plugin_config("missing", {}),
        lambda: svc.enable_plugin("missing"),
        lambda: svc.disable_plugin("missing"),
    ):
        with pytest.raises(PluginNotFound):
            call()


def test_mask_config_delegates_to_the_config_managers_masker():
    svc = _service(_Recorder())

    assert svc.mask_config({"api_key": "k", "location": "NYC"}, "test_plugin") == {"api_key": "***", "location": "***"}
    assert svc.mask_config(None, "test_plugin") == {}
    assert svc.mask_config({}, "test_plugin") == {}


def test_clear_update_status_pops_the_registrys_cache():
    svc = _service(_Recorder())
    svc.registry._update_status = {"ext": True, "other": False}

    svc.clear_update_status("ext")
    svc.clear_update_status("never_there")  # must not raise

    assert svc.registry._update_status == {"other": False}


def test_clear_update_status_goes_through_the_registrys_locked_accessor():
    """The cache must be popped under the registry lock (#1828), so the
    service delegates instead of reaching into ``_update_status`` itself."""
    svc = _service(_Recorder())
    svc.registry._update_status = {"ext": True}

    svc.clear_update_status("ext")

    svc.registry.clear_update_status.assert_called_once_with("ext")


def test_bare_service_resolves_collaborators_from_canonical_homes():
    """``PluginService()`` — the MCP path — must resolve through
    ``src.plugins`` / ``src.config_manager``, never ``src.api_server``."""
    registry = Mock()
    config_manager = Mock()

    with (
        patch("src.plugins.get_plugin_registry", return_value=registry),
        patch("src.config_manager.get_config_manager", return_value=config_manager),
    ):
        svc = PluginService()
        assert svc.registry is registry
        assert svc.config_manager is config_manager


@pytest.mark.parametrize("bad", ["", "UPPER", "has-dash", "has space", "dot.dot"])
def test_sanitize_optional_plugin_id_rejects_invalid_ids(bad: str):
    with pytest.raises(PluginOperationRejected):
        sanitize_optional_plugin_id(bad)


def test_sanitize_optional_plugin_id_accepts_none_and_valid_ids():
    assert sanitize_optional_plugin_id(None) is None
    assert sanitize_optional_plugin_id("my_plugin2") == "my_plugin2"


@pytest.mark.asyncio
async def test_install_from_registry_errors_become_a_rejection():
    svc = _service(_Recorder())
    svc.registry.install_from_registry = Mock(return_value=["Plugin 'nope' not found in the registry"])

    with pytest.raises(PluginOperationRejected) as exc_info:
        await svc.install_from_registry("nope")

    assert "not found in the registry" in str(exc_info.value)


@pytest.mark.asyncio
async def test_install_from_git_derives_the_plugin_id_from_the_repo_name():
    svc = _service(_Recorder())
    svc.registry.install_from_git = Mock(return_value=[])

    pid = await svc.install_from_git("https://github.com/example/fiestaboard-plugin--my-ext.git")

    assert pid == "my_ext"


@pytest.mark.asyncio
async def test_install_from_git_rejects_a_bad_branch_before_touching_git():
    svc = _service(_Recorder())
    svc.registry.install_from_git = Mock(return_value=[])

    with pytest.raises(PluginOperationRejected):
        await svc.install_from_git("https://github.com/example/fiestaboard-plugin--x.git", branch="bad branch")

    svc.registry.install_from_git.assert_not_called()


def test_uninstall_forgets_committed_connections_without_a_second_config_purge():
    svc = _service(_Recorder())
    svc.registry.list_plugins = Mock(
        return_value=[
            {"id": "ext:home", "base_plugin_id": "ext", "instance_label": "home"},
            {"id": "other", "base_plugin_id": None, "instance_label": None},
        ]
    )

    def accepted_uninstall(plugin_id, *, on_committed):
        on_committed(["ext:home", plugin_id])
        return []

    svc.registry.uninstall_external_plugin = Mock(side_effect=accepted_uninstall)
    oauth = Mock()
    with patch("src.oauth.service.get_oauth_service", return_value=oauth):
        svc.uninstall("ext")

    svc.config_manager.delete_plugin_config.assert_not_called()
    assert [call.args[0] for call in oauth.forget.call_args_list] == ["ext:home", "ext"]


@pytest.mark.asyncio
async def test_apply_update_missing_source_is_not_found_and_builtin_a_rejection():
    """The service names the *kind* of failure; routes.py picks the status code."""
    svc = _service(_Recorder())

    svc.registry.get_plugin_source = Mock(return_value=None)
    with pytest.raises(PluginNotFound):
        await svc.apply_update("missing")

    svc.registry.get_plugin_source = Mock(return_value=Mock(source_type="builtin", local_path=None))
    with pytest.raises(PluginOperationRejected):
        await svc.apply_update("alpha")


@pytest.mark.asyncio
async def test_apply_all_updates_with_nothing_pending_is_a_no_op():
    svc = _service(_Recorder())
    svc.registry.get_update_status = Mock(return_value={"quiet": False})

    result = await svc.apply_all_updates()

    assert result == {"updated": [], "failed": {}, "message": "No updates available."}
