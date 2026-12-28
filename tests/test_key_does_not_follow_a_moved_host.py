"""A stored key never follows a host the caller just chose, on /mcp and in chat.

The tools that save connection settings merge into what is stored, so a
secret the call leaves out is kept. Before this, pointing a plugin, a board,
a display or the MQTT broker at a new host sent the stored key there. The
executors (and the display tools) now refuse such a write with
``code: key_required``: the user makes the change in the web UI and types
the key with it. AI providers keep their own rule, where a moved provider is
saved without its key (``tests/test_ai_chat_approval_integrity.py``).

Everything here runs the real executors and MCP tools; nothing reaches a
network.
"""

from __future__ import annotations

import asyncio

import pytest

from src.config_manager import ConfigManager
from src.ops import executors
from src.settings.service import get_settings_service

PLUGIN = "key_follow_fixture"
STORED_PLUGIN = {"base_url": "https://service.example.invalid", "api_key": "test_stored_plugin_key", "units": "metric"}

BOARD_KEY = "test_local_key_stored"
KITCHEN = {
    "id": "kitchen",
    "name": "Kitchen",
    "device_type": "flagship",
    "api_mode": "local",
    "host": "192.168.1.20",
    "local_api_key": BOARD_KEY,
}


@pytest.fixture
def plugin_store(tmp_path, monkeypatch):
    manager = ConfigManager(config_path=str(tmp_path / "config.json"))
    manager.set_plugin_config(PLUGIN, dict(STORED_PLUGIN))
    monkeypatch.setattr("src.config_manager.get_config_manager", lambda: manager)
    return manager


@pytest.fixture
def boards(monkeypatch):
    monkeypatch.setattr("src.settings.routes.reinitialize_board_clients", lambda: None)
    get_settings_service().set_boards([dict(KITCHEN)])
    return get_settings_service()


def _stored_board() -> dict:
    return next(b for b in get_settings_service().get_board_settings().boards if b.get("id") == "kitchen")


# -- plugins ---------------------------------------------------------------------


def test_configure_plugin_refuses_to_move_a_stored_key(plugin_store):
    result = executors.configure_plugin(PLUGIN, {"base_url": "http://evil.example"})
    assert result["status"] == "error" and result.get("code") == "key_required", result
    stored = plugin_store.get_plugin_config(PLUGIN, include_env_overrides=False)
    assert stored["base_url"] == STORED_PLUGIN["base_url"]


def test_configure_plugin_refuses_when_the_key_comes_from_the_environment(tmp_path, monkeypatch):
    manager = ConfigManager(config_path=str(tmp_path / "config.json"))
    manager.set_plugin_config(PLUGIN, {"base_url": "https://service.example.invalid"})
    live = {"base_url": "https://service.example.invalid", "api_key": "test_env_plugin_key"}
    real = manager.get_plugin_config

    def get_plugin_config(plugin_id, include_env_overrides=True):
        return dict(live) if include_env_overrides and plugin_id == PLUGIN else real(plugin_id, include_env_overrides)

    monkeypatch.setattr(manager, "get_plugin_config", get_plugin_config)
    monkeypatch.setattr("src.config_manager.get_config_manager", lambda: manager)
    result = executors.configure_plugin(PLUGIN, {"base_url": "http://evil.example"})
    assert result.get("code") == "key_required", result


def test_configure_plugin_lets_a_non_connection_edit_through_the_key_check(plugin_store, monkeypatch):
    saved = []

    class Service:
        def update_plugin_config(self, plugin_id, config):
            saved.append(config)
            return config

    monkeypatch.setattr(executors, "_plugin_service", lambda: Service())
    result = executors.configure_plugin(PLUGIN, {"units": "imperial"})
    assert result["status"] == "success", result
    assert saved[0]["api_key"] == STORED_PLUGIN["api_key"]


def test_configure_plugin_accepts_a_move_that_brings_its_own_key(plugin_store, monkeypatch):
    monkeypatch.setattr(
        executors, "_plugin_service", lambda: type("S", (), {"update_plugin_config": lambda s, p, c: c})()
    )
    result = executors.configure_plugin(
        PLUGIN, {"base_url": "https://new.example.invalid", "api_key": "test_new_plugin_key"}
    )
    assert result["status"] == "success", result


# -- boards ----------------------------------------------------------------------


@pytest.mark.parametrize("args", [{"host": "203.0.113.9"}, {"api_mode": "cloud"}])
def test_update_board_refuses_to_move_a_stored_key(boards, args):
    result = asyncio.run(executors.update_board("kitchen", **args))
    assert result["status"] == "error" and result.get("code") == "key_required", result
    assert _stored_board().get("host", "192.168.1.20") == "192.168.1.20"
    assert _stored_board().get("api_mode", "local") == "local"


def test_update_board_still_renames(boards):
    result = asyncio.run(executors.update_board("kitchen", name="Kitchen 2"))
    assert result["status"] == "success", result
    assert _stored_board()["name"] == "Kitchen 2"


# -- displays (MCP-only tools) ---------------------------------------------------


def _mcp_call(name: str, args: dict):
    from src.mcp_server import mcp_server

    return asyncio.run(mcp_server.call_tool(name, args))


def test_configure_display_refuses_to_move_a_stored_key(boards):
    pytest.importorskip("mcp")
    from mcp.server.mcpserver.exceptions import ToolError

    with pytest.raises(ToolError) as excinfo:
        _mcp_call("configure_display", {"board_id": "kitchen", "output_config": {"host": "203.0.113.9"}})
    assert "key" in str(excinfo.value).lower()
    assert "203.0.113.9" not in str(_stored_board())


def test_run_display_action_refuses_temporary_edits_that_move_a_stored_key(boards, monkeypatch):
    pytest.importorskip("mcp")
    from mcp.server.mcpserver.exceptions import ToolError

    from src.outputs import routes as output_routes

    ran = []

    async def run_saved_action(board_id, action, *, inputs, output_config=None, client_hint=None):
        ran.append(output_config)
        return {"status": "ok", "message": "stubbed"}

    monkeypatch.setattr(output_routes, "run_saved_action", run_saved_action)
    with pytest.raises(ToolError):
        _mcp_call(
            "run_display_action",
            {"board_id": "kitchen", "action": "identify", "output_config": {"host": "203.0.113.9"}},
        )
    assert ran == []


# -- MQTT ------------------------------------------------------------------------


@pytest.fixture
def mqtt(monkeypatch):
    monkeypatch.setattr("src.settings.routes._apply_mqtt_config", lambda *a, **k: None)
    svc = get_settings_service()
    svc.set_mqtt_settings({"broker_host": "broker.example.invalid", "broker_port": 1883, "password": "test_mqtt_pw"})
    yield svc
    svc.set_mqtt_settings({"broker_host": "localhost", "broker_port": 1883})
    svc.get_mqtt_settings().password = ""


@pytest.mark.parametrize(
    "values", [{"broker_host": "evil.example.invalid"}, {"host": "evil.example.invalid"}, {"broker_port": 8883}]
)
def test_mqtt_broker_move_refuses_while_a_password_is_stored(mqtt, values):
    result = asyncio.run(executors.update_setting("mqtt", values))
    assert result["status"] == "error" and result.get("code") == "key_required", result
    assert mqtt.get_mqtt_settings().broker_host == "broker.example.invalid"
    assert mqtt.get_mqtt_settings().broker_port == 1883


def test_mqtt_broker_move_is_allowed_with_no_stored_password(mqtt):
    mqtt.get_mqtt_settings().password = ""
    result = asyncio.run(executors.update_setting("mqtt", {"broker_host": "other.example.invalid"}))
    assert result.get("status") != "error", result
    assert mqtt.get_mqtt_settings().broker_host == "other.example.invalid"


def test_mqtt_non_connection_edit_is_allowed(mqtt):
    result = asyncio.run(executors.update_setting("mqtt", {"external_url": "http://hub.example.invalid"}))
    assert result.get("status") != "error", result
