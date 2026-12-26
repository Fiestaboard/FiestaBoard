"""Tests for the FiestaBoard MCP server (src/mcp_server.py).

Tools are exercised directly by calling the inner functions returned by
_build_mcp_server(), bypassing the MCP JSON-RPC layer. Services are mocked
so no real filesystem/network IO is needed.

Strategy
--------
- Import mcp_server._build_mcp_server and call it; the returned FastMCP
  object exposes the tool functions via its internal registry so we can
  introspect what tools were registered.
- For execution testing we call the registered tool functions directly
  through the FastMCP tool manager.
- Service singletons are patched at the module level so the lazy-import
  paths inside the tools resolve to our mocks.
"""

from __future__ import annotations

import tempfile
from types import SimpleNamespace
from typing import Any
from unittest.mock import ANY, MagicMock, create_autospec, patch

import pytest

# ---------------------------------------------------------------------------
# Skip entire module if the mcp package isn't installed
# ---------------------------------------------------------------------------

pytest.importorskip("mcp", reason="mcp package not installed")

from src.mcp_server import _MCP_AVAILABLE, _build_mcp_server, mcp_server
from tests.plugin_lifecycle_helpers import support_lifecycle_persistence

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _call_tool(mcp_instance: Any, tool_name: str, **kwargs: Any) -> Any:
    """Synchronously call a registered MCP tool by name.

    FastMCP registers tools in ``_tool_manager``. Each tool's ``fn`` is the
    original decorated function.  We call it directly, bypassing JSON-RPC.
    """
    import asyncio

    mgr = mcp_instance._tool_manager
    tool = mgr._tools.get(tool_name)
    if tool is None:
        raise KeyError(f"Tool '{tool_name}' not registered. Available: {list(mgr._tools)}")
    result = tool.fn(**kwargs)
    if asyncio.iscoroutine(result):
        # asyncio.run(), not get_event_loop(): 3.14 raises RuntimeError when
        # there is no current loop rather than creating one implicitly.
        result = asyncio.run(result)
    return result


def _call_tool_expect_error(mcp_instance: Any, tool_name: str, /, **kwargs: Any) -> str:
    """Call a tool whose failure is the point; return its error message.

    #1765 contract reversal: failures used to come back as *successful*
    results containing ``{"status": "error", "error": "..."}`` — invisible
    to MCP clients' error handling. A failing tool now raises ToolError,
    which the framework converts to ``CallToolResult(isError=True)`` (see
    TestProtocolIsError for the wire-level proof). Tests that previously
    asserted on the envelope assert on the raised message instead.
    """
    from mcp.server.mcpserver.exceptions import ToolError

    with pytest.raises(ToolError) as excinfo:
        _call_tool(mcp_instance, tool_name, **kwargs)
    return str(excinfo.value)


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------


@pytest.fixture(scope="module")
def mcp():
    """Build a fresh MCP server instance for the test module."""
    instance = _build_mcp_server()
    assert instance is not None, "MCP package is installed but _build_mcp_server() returned None"
    return instance


@pytest.fixture
def mock_registry():
    """Minimal mock plugin registry, specced against the real class."""
    from src.plugins.registry import PluginRegistry

    registry = create_autospec(PluginRegistry, instance=True)
    registry.get_manifest.return_value.settings_schema = {}
    registry.list_plugins.return_value = [
        {
            "id": "openweather",
            "name": "OpenWeather",
            "enabled": True,
            "description": "Weather data",
            "settings_schema": {"type": "object", "properties": {"api_key": {"type": "string"}}},
        }
    ]
    registry.get_registry_entries.return_value = [
        {"id": "openweather", "name": "OpenWeather", "description": "Weather data", "installed": True},
        {"id": "stocks", "name": "Stocks", "description": "Stock prices", "installed": False},
    ]
    # #1739: these two return *different* shapes, and this mock used to give
    # the metadata payload to `get_all_variables`. That made the drift
    # invisible — the tool called the name-list method and the mock handed it
    # metadata anyway. Each stub now matches its real signature.
    registry.get_all_variables.return_value = {"openweather": ["temperature", "condition"]}
    registry.get_all_variables_with_metadata.return_value = {
        "openweather": {
            "temperature": {"description": "Current temperature", "example": "72°F"},
            "condition": {"description": "Weather condition", "example": "Sunny"},
        }
    }
    # These four return a list of error strings; an empty list means success.
    # autospec would otherwise hand back a truthy MagicMock, which every
    # caller reads as "it failed".
    registry.validate_plugin_config.return_value = []
    registry.set_plugin_config.return_value = []
    registry.apply_stored_config.return_value = []
    registry.commit_plugin_config.side_effect = lambda _pid, persist: (persist(), True)[1]
    registry.install_from_registry.return_value = []
    registry.uninstall_external_plugin.return_value = []
    registry.enable_plugin.return_value = True
    registry.disable_plugin.return_value = True
    support_lifecycle_persistence(registry)
    return registry


@pytest.fixture
def mock_config_manager():
    """Minimal mock config manager, specced against the real class."""
    from src.config_manager import ConfigManager

    cm = create_autospec(ConfigManager, instance=True)
    # Stateful like the real thing: after a save, reads return the persisted
    # config. The config-save handler re-reads after persisting (to re-seed
    # live config with the env overlay, #1864); a fixed return_value would
    # feed it a stale pre-save dict no real ConfigManager ever returns.
    stored = {"api_key": "secret123", "units": "imperial"}

    def _set_plugin_config(plugin_id, config):
        stored.clear()
        stored.update(config)
        return True

    cm.get_plugin_config.side_effect = lambda plugin_id, include_env_overrides=True: dict(stored)
    cm.set_plugin_config.side_effect = _set_plugin_config
    cm._mask_sensitive.return_value = {"api_key": "***", "units": "imperial"}
    return cm


@pytest.fixture
def mock_page_service():
    """Minimal mock page service, specced against the real class."""
    from src.pages.service import PageService

    svc = create_autospec(PageService, instance=True)
    page = MagicMock()
    page.id = "page-001"
    page.revision = "original-generation"
    page.edit_protocol = "page-revision-v1"
    page.name = "Weather"
    page.type = "template"
    page.device_type = "flagship"
    page.duration_seconds = 300
    page.template = ["{{weather.temperature}}", "{{weather.condition}}"]
    page.model_dump.return_value = {
        "id": "page-001",
        "name": "Weather",
        "type": "template",
        "device_type": "flagship",
        "duration_seconds": 300,
        "template": ["{{weather.temperature}}", "{{weather.condition}}"],
    }
    svc.list_pages.return_value = [page]
    svc.get_page.return_value = page
    result = MagicMock()
    result.id = "page-new"
    result.name = "New Page"
    svc.create_page.return_value = result
    svc.update_page.return_value = page
    # A real DeleteResult, not MagicMock with invented attributes. The old
    # stub set .success/.message, neither of which DeleteResult defines, so
    # it agreed with a tool that was reading attributes into thin air.
    from src.pages.service import DeleteResult

    svc.delete_page.return_value = DeleteResult(deleted=True)
    return svc


@pytest.fixture
def mock_schedule_service():
    """Minimal mock schedule service, specced against the real class."""
    from src.schedules.service import ScheduleService

    svc = create_autospec(ScheduleService, instance=True)
    entry = MagicMock()
    entry.id = "sched-001"
    entry.revision = "original-generation"
    entry.edit_protocol = "schedule-revision-v1"
    entry.page_id = "page-001"
    entry.start_time = "08:00"
    entry.end_time = None
    entry.day_pattern = "all"
    entry.enabled = True
    entry.model_dump.return_value = {
        "id": "sched-001",
        "page_id": "page-001",
        "start_time": "08:00",
        "end_time": None,
        "day_pattern": "all",
        "enabled": True,
    }
    svc.list_schedules.return_value = [entry]
    svc.create_schedule.return_value = entry
    svc.update_schedule.return_value = entry
    svc.get_default_page.return_value = None
    svc.get_default_page_state.return_value = {"default_page_id": None, "revision": "default-original"}
    return svc


@pytest.fixture
def mock_collection_service():
    """Minimal mock collection service, specced against the real class."""
    from src.collections.service import CollectionService

    svc = create_autospec(CollectionService, instance=True)
    c = MagicMock()
    c.id = "collection-001"
    c.revision = "original-generation"
    c.edit_protocol = "collection-revision-v1"
    c.name = "Daily"
    c.page_ids = ["page-001", "page-002"]
    c.model_dump.return_value = {
        "id": "collection-001",
        "name": "Daily",
        "page_ids": ["page-001", "page-002"],
        "selection_mode": "time",
        "time": {"interval_seconds": 30},
        "variable": None,
    }
    svc.list_collections.return_value = [c]
    svc.create_collection.return_value = c
    svc.update_collection.return_value = c
    return svc


@pytest.fixture
def autospec_settings_service():
    """A SettingsService mock that refuses calls the real class doesn't define.

    Plain MagicMock() conjures any attribute on access, which is how issue
    #1559 shipped: the tool called a method that never existed and the test
    asserting on it still passed. create_autospec() is what makes that
    impossible — an unknown attribute raises AttributeError.
    """
    from src.settings.service import SettingsService

    return create_autospec(SettingsService, instance=True)


@pytest.fixture
def api_stack(mock_page_service):
    """Stand up the collaborators PUT /settings/active-page needs.

    set_active_page delegates to that endpoint so the two can't drift apart,
    so the tool's tests have to satisfy the endpoint's dependencies.
    """
    from src.pages.service import BoardCompatibility
    from src.settings.service import SettingsService
    from src.triggers.service import TriggerService

    settings = create_autospec(SettingsService, instance=True)
    settings.should_send_to_board.return_value = True
    settings.get_primary_board_id.return_value = None
    settings.get_transition_settings.return_value = SimpleNamespace(
        strategy="instant", step_interval_ms=100, step_size=1
    )

    triggers = create_autospec(TriggerService, instance=True)

    client = MagicMock()
    client.render.return_value = (True, True)
    service = MagicMock()
    service.vb_client = client

    preview = SimpleNamespace(available=True, formatted="HELLO", layers=[])
    mock_page_service.preview_page.return_value = preview

    with (
        patch("src.api_server.get_settings_service", return_value=settings),
        patch("src.api_server.get_page_service", return_value=mock_page_service),
        patch("src.api_server.get_service", return_value=service),
        patch("src.triggers.service.get_trigger_service", return_value=triggers),
        # ok is a derived property (error is None), not a constructor arg.
        patch("src.api_server.check_ref_board_compatibility", return_value=BoardCompatibility()),
        patch("src.api_server._board_is_paused", return_value=False),
    ):
        yield {
            "settings": settings,
            "pages": mock_page_service,
            "triggers": triggers,
            "service": service,
            "client": client,
        }


@pytest.fixture
def mock_settings_service(autospec_settings_service):
    """Minimal mock settings service, specced against the real class.

    Uses SimpleNamespace for return values so Python 3.14's stricter
    MagicMock.__dict__ handling doesn't interfere.
    """
    svc = autospec_settings_service
    svc.get_display_settings.return_value = SimpleNamespace(brightness=80, refresh_rate=30)
    svc.get_location_settings.return_value = SimpleNamespace(
        latitude=40.7128, longitude=-74.0060, timezone="America/New_York"
    )
    svc.get_output_settings.return_value = SimpleNamespace(target="board")
    return svc


# ---------------------------------------------------------------------------
# Module-level guards
# ---------------------------------------------------------------------------


def test_mcp_available():
    """_MCP_AVAILABLE is True when the mcp package is installed."""
    assert _MCP_AVAILABLE is True


def test_mcp_server_singleton_not_none():
    """Module-level mcp_server singleton is not None."""
    assert mcp_server is not None


def test_build_mcp_server_returns_mcpserver(mcp):
    """_build_mcp_server() returns an MCPServer instance."""
    from mcp.server import MCPServer

    assert isinstance(mcp, MCPServer)


# ---------------------------------------------------------------------------
# Tool registration
# ---------------------------------------------------------------------------

EXPECTED_TOOLS = {
    # Plugin tools
    "list_installed_plugins",
    "list_registry_plugins",
    "install_plugin",
    "enable_plugin",
    "disable_plugin",
    "uninstall_plugin",
    "configure_plugin",
    "update_plugin",
    "get_template_variables",
    # Page tools
    "list_pages",
    "get_page",
    "create_page",
    "update_page",
    "delete_page",
    # Schedule tools
    "list_schedules",
    "create_schedule",
    "update_schedule",
    "delete_schedule",
    # Collection tools
    "list_collections",
    "create_collection",
    "update_collection",
    "delete_collection",
    # System tools
    "get_system_status",
    "get_settings_summary",
    "set_active_page",
    "set_schedule_mode",
    "update_setting",
    # Read-back / action tools (#1765)
    "get_active_page",
    "get_board_content",
    "send_message",
    "preview_saved_page",
    "validate_template",
    # Page editor parity: share strings, staff picks, live display,
    # formula reference
    "export_page",
    "import_page",
    "list_staff_picks",
    "import_staff_pick",
    "get_current_display",
    "list_formula_functions",
    # Integrations-page coverage: instances, demo pages, updates, discovery
    "list_plugin_instances",
    "create_plugin_instance",
    "delete_plugin_instance",
    "get_plugin_demo_page",
    "create_plugin_demo_page",
    "list_pending_plugin_updates",
    "check_plugin_updates",
    "update_all_plugins",
    "list_plugin_options",
    "get_plugin_manifest",
    "list_plugin_errors",
    # Schedules-page and Home-page coverage
    "validate_schedules",
    "set_default_page",
    "get_temporary_override",
    "set_temporary_override",
    "cancel_temporary_override",
    "force_refresh",
    "get_silence_status",
    "pause_board",
    "resume_board",
    # Settings-page coverage: boards, panels, network, system, debug
    "update_board",
    "add_board",
    "remove_board",
    "detect_board_size",
    "identify_tile",
    "list_panels",
    "create_panel",
    "update_panel",
    "delete_panel",
    "disconnect_wifi",
    "forget_wifi_network",
    "check_for_update",
    "trigger_system_update",
    "restart_system",
    "shutdown_system",
    "export_backup",
    "test_ai_provider",
    "blank_board",
    "fill_board",
    "show_board_debug_info",
    "run_network_diagnostics",
    "clear_board_cache",
}


def test_all_expected_tools_registered(mcp):
    """All expected tools are registered in the MCP server."""
    registered = set(mcp._tool_manager._tools.keys())
    missing = EXPECTED_TOOLS - registered
    assert not missing, f"Missing tools: {missing}"


def test_tool_count(mcp):
    """MCP server has at least 26 tools registered."""
    count = len(mcp._tool_manager._tools)
    assert count >= 26, f"Expected ≥26 tools, found {count}"


# ---------------------------------------------------------------------------
# Plugin tools
# ---------------------------------------------------------------------------


class TestListInstalledPlugins:
    def test_returns_json_array(self, mcp, mock_registry, mock_config_manager):
        # The tool uses lazy imports (`from .plugins import get_plugin_registry`)
        # so we patch the canonical module locations, not src.mcp_server.
        with (
            patch("src.plugins.get_plugin_registry", return_value=mock_registry),
            patch("src.config_manager.get_config_manager", return_value=mock_config_manager),
        ):
            result = _call_tool(mcp, "list_installed_plugins")
        data = result
        assert isinstance(data, list)
        assert data[0]["id"] == "openweather"

    def test_includes_config(self, mcp, mock_registry, mock_config_manager):
        with (
            patch("src.plugins.get_plugin_registry", return_value=mock_registry),
            patch("src.config_manager.get_config_manager", return_value=mock_config_manager),
        ):
            result = _call_tool(mcp, "list_installed_plugins")
        data = result
        assert "config" in data[0]

    def test_error_handling(self, mcp):
        """A failing service call is a protocol error, with no internal detail (#1765)."""
        with patch("src.plugins.get_plugin_registry", side_effect=RuntimeError("db unavailable")):
            message = _call_tool_expect_error(mcp, "list_installed_plugins")
        assert "list_installed_plugins" in message
        assert "db unavailable" not in message, "raw exception text must not cross the MCP boundary"


@pytest.fixture
def fat_registry():
    """A registry whose entries carry realistic (large) board-preview blobs.

    #1765 audit finding 4: list_registry_plugins shipped every entry's
    teaser + previews grids unpaginated (~33KB). The fixture makes the
    fat fields big enough that leaking them back is unmissable.
    """
    from src.plugins.registry import PluginRegistry

    registry = create_autospec(PluginRegistry, instance=True)
    registry.get_manifest.return_value.settings_schema = {}
    registry.get_registry_entries.return_value = [
        {
            "id": f"plugin_{i:02d}",
            "name": f"Plugin {i:02d}",
            "description": "A registry plugin",
            "category": "utility",
            "plugin_type": "data",
            "installed": i == 0,
            "teaser": "TEASER ROW",
            "previews": [{"shape": "flagship", "rows": ["X" * 22] * 6 * 8}],
        }
        for i in range(30)
    ]
    return registry


class TestListRegistryPlugins:
    """Pagination + projection (#1765): the old contract returned every
    entry with its preview grids in one unpaginated list. Deliberately
    replaced — the response now pages and drops the fat fields by default;
    test_returns_registry_entries used to pin the bare list shape."""

    def test_returns_registry_entries(self, mcp, mock_registry):
        with patch("src.plugins.get_plugin_registry", return_value=mock_registry):
            result = _call_tool(mcp, "list_registry_plugins")
        data = result["plugins"]
        assert len(data) == 2
        ids = {d["id"] for d in data}
        assert "openweather" in ids
        assert "stocks" in ids
        assert result["total"] == 2

    def test_default_response_omits_the_preview_grids(self, mcp, fat_registry):
        with patch("src.plugins.get_plugin_registry", return_value=fat_registry):
            result = _call_tool(mcp, "list_registry_plugins")
        assert result["plugins"], "expected a page of entries"
        for entry in result["plugins"]:
            assert "previews" not in entry
            assert "teaser" not in entry
            assert entry["id"]

    def test_default_response_stays_small(self, mcp, fat_registry):
        import json as _json

        with patch("src.plugins.get_plugin_registry", return_value=fat_registry):
            result = _call_tool(mcp, "list_registry_plugins")
        size = len(_json.dumps(result))
        assert size < 8_000, f"default registry listing is {size} bytes — the preview grids are leaking back"

    def test_pages_slice_and_report_totals(self, mcp, fat_registry):
        with patch("src.plugins.get_plugin_registry", return_value=fat_registry):
            page1 = _call_tool(mcp, "list_registry_plugins", page=1, page_size=20)
            page2 = _call_tool(mcp, "list_registry_plugins", page=2, page_size=20)
        assert page1["total"] == 30
        assert page1["total_pages"] == 2
        assert (page1["page"], page2["page"]) == (1, 2)
        assert len(page1["plugins"]) == 20
        assert len(page2["plugins"]) == 10
        ids1 = {e["id"] for e in page1["plugins"]}
        ids2 = {e["id"] for e in page2["plugins"]}
        assert not ids1 & ids2, "page 2 repeated entries from page 1"

    def test_fields_opt_in_returns_the_previews(self, mcp, fat_registry):
        with patch("src.plugins.get_plugin_registry", return_value=fat_registry):
            result = _call_tool(mcp, "list_registry_plugins", page_size=2, fields=["name", "previews"])
        entry = result["plugins"][0]
        assert set(entry) == {"id", "name", "previews"}
        assert entry["previews"], "opting into previews returned nothing"

    def test_unknown_field_is_an_error(self, mcp, fat_registry):
        with patch("src.plugins.get_plugin_registry", return_value=fat_registry):
            message = _call_tool_expect_error(mcp, "list_registry_plugins", fields=["not_a_field"])
        assert "not_a_field" in message

    def test_page_below_one_is_an_error(self, mcp, fat_registry):
        with patch("src.plugins.get_plugin_registry", return_value=fat_registry):
            message = _call_tool_expect_error(mcp, "list_registry_plugins", page=0)
        assert "page" in message


@pytest.fixture
def plugin_services(mock_registry, mock_config_manager):
    """Patch the services the plugin tools reach through.

    The mutating plugin tools delegate to the REST handlers in
    ``api_server`` (#1588), so the registry and ConfigManager have to be
    patched where *that* module resolves them, not where the tools used to
    look them up.
    """
    with (
        patch("src.api_server.get_plugin_registry", return_value=mock_registry),
        patch("src.api_server.get_config_manager", return_value=mock_config_manager),
        patch("src.config_manager.get_config_manager", return_value=mock_config_manager),
        patch("src.plugins.get_plugin_registry", return_value=mock_registry),
    ):
        yield mock_registry, mock_config_manager


class TestInstallPlugin:
    def test_install_and_enable(self, mcp, plugin_services):
        registry, config_manager = plugin_services
        result = _call_tool(mcp, "install_plugin", plugin_id="stocks")
        assert result["status"] == "success"
        assert "installed and enabled" in result["message"]
        registry.install_from_registry.assert_called_once_with("stocks")
        registry.enable_plugin.assert_called_once_with("stocks", before_change=ANY)
        # The half that #1588 was missing: without this the plugin comes back
        # disabled the next time the container is recreated.
        config_manager.enable_plugin.assert_called_once_with("stocks")

    def test_install_without_enable(self, mcp, plugin_services):
        registry, config_manager = plugin_services
        result = _call_tool(mcp, "install_plugin", plugin_id="stocks", auto_enable=False)
        assert "installed (disabled)" in result["message"]
        registry.enable_plugin.assert_not_called()
        config_manager.enable_plugin.assert_not_called()

    def test_install_error(self, mcp, plugin_services):
        registry, _ = plugin_services
        registry.install_from_registry.return_value = ["Plugin 'unknown' not found in the registry"]
        message = _call_tool_expect_error(mcp, "install_plugin", plugin_id="unknown")
        assert "not found in the registry" in message

    def test_install_reports_a_failed_enable(self, mcp, plugin_services):
        """Installed-but-not-enabled must not be reported as fully successful."""
        registry, _ = plugin_services
        registry.get_plugin.return_value = None
        message = _call_tool_expect_error(mcp, "install_plugin", plugin_id="stocks")
        assert "installed but could not be enabled" in message

    def test_install_from_git_clones_the_repository_and_branch(self, mcp, plugin_services):
        """The "Add from Git" dialog: repository + branch take the git path, never the registry."""
        registry, config_manager = plugin_services
        registry.install_from_git.return_value = []
        repo = "https://github.com/example/fiestaboard-plugin--stocks.git"
        result = _call_tool(mcp, "install_plugin", repository=repo, branch="main")
        assert result["status"] == "success"
        assert result["plugin_id"] == "stocks"
        assert result["source"] == "git"
        registry.install_from_git.assert_called_once_with(repo, plugin_id=None, branch="main")
        registry.install_from_registry.assert_not_called()
        registry.enable_plugin.assert_called_once_with("stocks", before_change=ANY)
        config_manager.enable_plugin.assert_called_once_with("stocks")

    def test_install_from_git_reports_the_clone_failure(self, mcp, plugin_services):
        registry, _ = plugin_services
        registry.install_from_git.return_value = ["Only HTTPS URLs are supported (got 'ftp://x')"]
        message = _call_tool_expect_error(mcp, "install_plugin", repository="ftp://x")
        assert "Only HTTPS URLs are supported" in message

    def test_install_without_plugin_id_or_repository_is_an_error(self, mcp, plugin_services):
        registry, _ = plugin_services
        message = _call_tool_expect_error(mcp, "install_plugin")
        assert "plugin_id" in message and "repository" in message
        registry.install_from_registry.assert_not_called()
        registry.install_from_git.assert_not_called()


class TestEnablePlugin:
    def test_enable_success(self, mcp, plugin_services):
        registry, config_manager = plugin_services
        result = _call_tool(mcp, "enable_plugin", plugin_id="openweather")
        assert result["status"] == "success"
        assert "enabled successfully" in result["message"]
        registry.enable_plugin.assert_called_once_with("openweather", before_change=ANY)
        config_manager.enable_plugin.assert_called_once_with("openweather")

    def test_enable_unknown_plugin_is_an_error(self, mcp, plugin_services):
        registry, config_manager = plugin_services
        registry.get_plugin.return_value = None
        _call_tool_expect_error(mcp, "enable_plugin", plugin_id="nope")
        config_manager.enable_plugin.assert_not_called()

    def test_enable_error(self, mcp, plugin_services):
        registry, _ = plugin_services
        registry.enable_plugin.side_effect = KeyError("openweather not found")
        _call_tool_expect_error(mcp, "enable_plugin", plugin_id="openweather")


class TestDisablePlugin:
    def test_disable_success(self, mcp, plugin_services):
        registry, config_manager = plugin_services
        result = _call_tool(mcp, "disable_plugin", plugin_id="openweather")
        assert "disabled successfully" in result["message"]
        registry.disable_plugin.assert_called_once_with("openweather", before_change=ANY)
        config_manager.disable_plugin.assert_called_once_with("openweather")

    def test_disable_unknown_plugin_is_an_error(self, mcp, plugin_services):
        registry, config_manager = plugin_services
        registry.get_plugin.return_value = None
        _call_tool_expect_error(mcp, "disable_plugin", plugin_id="nope")
        config_manager.disable_plugin.assert_not_called()


class TestUninstallPlugin:
    def test_uninstall_success(self, mcp, plugin_services):
        registry, config_manager = plugin_services
        result = _call_tool(mcp, "uninstall_plugin", plugin_id="openweather")
        assert "uninstalled successfully" in result["message"]
        registry.uninstall_external_plugin.assert_called_once_with("openweather", on_committed=ANY)
        # The registry purges stored configs inside its uninstall commit; a
        # second purge here would race a reinstall (test_plugin_service).
        config_manager.delete_plugin_config.assert_not_called()

    def test_uninstall_builtin_is_an_error(self, mcp, plugin_services):
        registry, _ = plugin_services
        registry.uninstall_external_plugin.return_value = ["Cannot uninstall a built-in plugin"]
        message = _call_tool_expect_error(mcp, "uninstall_plugin", plugin_id="date_time")
        assert "built-in" in message


class TestConfigurePlugin:
    def test_merges_with_existing_config(self, mcp, plugin_services):
        registry, config_manager = plugin_services
        result = _call_tool(
            mcp,
            "configure_plugin",
            plugin_id="openweather",
            config={"api_key": "new-key"},
        )
        assert result["status"] == "success"
        assert result["plugin_id"] == "openweather"
        registry.apply_stored_config.assert_called_once()
        plugin_id, merged = registry.apply_stored_config.call_args[0]
        assert plugin_id == "openweather"
        # Both the newly-set key and the previously-stored one.
        assert merged["api_key"] == "new-key"
        assert merged["units"] == "imperial"
        # And it reaches disk, which is the whole of #1588.
        config_manager.set_plugin_config.assert_called_once_with("openweather", merged)

    def test_returns_masked_config(self, mcp, plugin_services):
        result = _call_tool(
            mcp,
            "configure_plugin",
            plugin_id="openweather",
            config={"api_key": "new-key"},
        )
        assert result["config"]["api_key"] == "***"

    def test_validation_errors_are_reported_not_swallowed(self, mcp, plugin_services):
        registry, config_manager = plugin_services
        registry.validate_plugin_config.return_value = ["station_id is required"]
        message = _call_tool_expect_error(
            mcp,
            "configure_plugin",
            plugin_id="openweather",
            config={"station_id": ""},
        )
        assert "station_id is required" in message
        config_manager.set_plugin_config.assert_not_called()

    def test_configure_error(self, mcp, plugin_services):
        _, config_manager = plugin_services
        config_manager.get_plugin_config.side_effect = KeyError("plugin not found")
        message = _call_tool_expect_error(
            mcp,
            "configure_plugin",
            plugin_id="nonexistent",
            config={"api_key": "x"},
        )
        assert "Error configuring plugin" in message


class TestGetTemplateVariables:
    def test_returns_nested_dict(self, mcp, mock_registry):
        with patch("src.plugins.get_plugin_registry", return_value=mock_registry):
            result = _call_tool(mcp, "get_template_variables")
        data = result
        assert "openweather" in data
        assert "temperature" in data["openweather"]


class TestGetPluginData:
    def test_returns_live_values(self, mcp):
        from src.plugins.base import PluginResult

        mock_reg = MagicMock()
        mock_reg.fetch_plugin_data.return_value = PluginResult(
            available=True,
            data={"temperature": "72°F", "condition": "Sunny"},
        )
        with patch("src.plugins.get_plugin_registry", return_value=mock_reg):
            result = _call_tool(mcp, "get_plugin_data", plugin_id="openweather")
        data = result
        assert data["available"] is True
        assert data["data"]["temperature"] == "72°F"
        assert data["error"] is None

    def test_disabled_plugin_returns_error_field(self, mcp):
        from src.plugins.base import PluginResult

        mock_reg = MagicMock()
        mock_reg.fetch_plugin_data.return_value = PluginResult(
            available=False,
            error="Plugin not enabled: openweather",
        )
        with patch("src.plugins.get_plugin_registry", return_value=mock_reg):
            result = _call_tool(mcp, "get_plugin_data", plugin_id="openweather")
        data = result
        assert data["available"] is False
        assert "not enabled" in data["error"]


# ---------------------------------------------------------------------------
# Page tools
# ---------------------------------------------------------------------------


class TestListPages:
    def test_returns_page_list(self, mcp, mock_page_service):
        with patch("src.pages.service.get_page_service", return_value=mock_page_service):
            result = _call_tool(mcp, "list_pages")
        data = result
        assert isinstance(data, list)
        assert data[0]["id"] == "page-001"

    def test_error_returns_json_error(self, mcp):
        mock_svc = MagicMock()
        mock_svc.list_pages.side_effect = RuntimeError("service down")
        with patch("src.pages.service.get_page_service", return_value=mock_svc):
            message = _call_tool_expect_error(mcp, "list_pages")
        assert "list_pages" in message
        assert "service down" not in message, "raw exception text must not cross the MCP boundary"


class TestGetPage:
    def test_returns_page_details(self, mcp, mock_page_service):
        with patch("src.pages.service.get_page_service", return_value=mock_page_service):
            result = _call_tool(mcp, "get_page", page_id="page-001")
        data = result
        assert data["id"] == "page-001"
        assert "template" in data

    def test_not_found(self, mcp):
        mock_svc = MagicMock()
        mock_svc.get_page.return_value = None
        with patch("src.pages.service.get_page_service", return_value=mock_svc):
            message = _call_tool_expect_error(mcp, "get_page", page_id="missing")
        assert "not found" in message


class TestCreatePage:
    def test_creates_page_returns_id(self, mcp, mock_page_service):
        with patch("src.pages.service.get_page_service", return_value=mock_page_service):
            result = _call_tool(
                mcp,
                "create_page",
                name="My Page",
                template_lines=["Line 1", "Line 2", "Line 3", "Line 4", "Line 5", "Line 6"],
            )
        data = result
        assert data["status"] == "success"
        assert "page_id" in data

    def test_create_page_error(self, mcp):
        mock_svc = MagicMock()
        mock_svc.create_page.side_effect = ValueError("invalid template")
        with patch("src.pages.service.get_page_service", return_value=mock_svc):
            message = _call_tool_expect_error(
                mcp,
                "create_page",
                name="Bad Page",
                template_lines=["only one line"],
            )
        assert "Error creating page" in message


class TestUpdatePage:
    def test_update_name(self, mcp, mock_page_service):
        with patch("src.pages.service.get_page_service", return_value=mock_page_service):
            result = _call_tool(
                mcp, "update_page", expected_revision="original-generation", page_id="page-001", name="New Name"
            )
        data = result
        assert data["status"] == "success"

    def test_not_found(self, mcp):
        mock_svc = MagicMock()
        mock_svc.update_page.return_value = None
        with patch("src.pages.service.get_page_service", return_value=mock_svc):
            message = _call_tool_expect_error(
                mcp, "update_page", expected_revision="original-generation", page_id="missing", name="x"
            )
        assert "not found" in message


class TestDeletePage:
    def test_delete_success(self, mcp, mock_page_service):
        with patch("src.pages.service.get_page_service", return_value=mock_page_service):
            result = _call_tool(mcp, "delete_page", expected_revision="original-generation", page_id="page-001")
        assert "deleted successfully" in result["message"]

    def test_delete_failure(self, mcp):
        """Uses a real DeleteResult, not a MagicMock with invented attributes.

        This test previously built ``MagicMock()`` and set ``.success`` and
        ``.message`` on it — neither of which ``DeleteResult`` defines. It
        therefore asserted that production code read attributes that do not
        exist, and passed. The tool really was reading ``result.success``,
        catching the AttributeError, and returning it as an error string, so
        delete_page never deleted anything over MCP.
        """
        from src.pages.service import DeleteResult, PageService

        mock_svc = create_autospec(PageService, instance=True)
        mock_svc.delete_page.return_value = DeleteResult(deleted=False)
        with patch("src.pages.service.get_page_service", return_value=mock_svc):
            message = _call_tool_expect_error(
                mcp, "delete_page", expected_revision="original-generation", page_id="page-001"
            )
        assert "not deleted" in message

    def test_delete_reports_default_page_creation(self, mcp):
        """Deleting the last page creates a default one; the client is told."""
        from src.pages.service import DeleteResult, PageService

        mock_svc = create_autospec(PageService, instance=True)
        mock_svc.delete_page.return_value = DeleteResult(
            deleted=True, default_page_created=True, new_page_id="page-new"
        )
        with patch("src.pages.service.get_page_service", return_value=mock_svc):
            result = _call_tool(mcp, "delete_page", expected_revision="original-generation", page_id="page-001")
        assert result["default_page_created"] is True
        assert result["new_page_id"] == "page-new"


class TestRenderPagePreview:
    def test_renders_plain_text(self, mcp):
        result = _call_tool(
            mcp,
            "render_page_preview",
            template_lines=["HELLO", "WORLD"],
            device_type="flagship",
        )
        assert "rendered" in result
        assert "HELLO" in result["rendered"]
        assert "WORLD" in result["rendered"]
        assert result["device_type"] == "flagship"
        assert isinstance(result["context_plugins"], list)

    def test_rejects_an_unknown_device_type(self, mcp):
        from src.mcp_server import ToolError

        with pytest.raises(ToolError, match="Unknown device type"):
            _call_tool(
                mcp,
                "render_page_preview",
                template_lines=["X"],
                device_type="not-a-device",
            )


# ---------------------------------------------------------------------------
# Schedule tools
# ---------------------------------------------------------------------------


class TestListSchedules:
    def test_returns_the_schedules_page_shape(self, mcp, mock_schedule_service):
        """The ScheduleListResponse shape, not a bare list: entries with
        today's resolved times plus the per-board default page and
        schedule-mode flag the Schedules page shows."""
        with patch("src.schedules.service.get_schedule_service", return_value=mock_schedule_service):
            result = _call_tool(mcp, "list_schedules")
        assert isinstance(result, dict)
        assert result["total"] == 1
        assert result["schedules"][0]["id"] == "sched-001"
        assert result["schedules"][0]["resolved_start_time"] == "08:00"
        assert result["schedules"][0]["resolved_end_time"] is None
        assert "default_page_id" in result and "schedule_enabled" in result


class TestCreateSchedule:
    def test_create_schedule_success(self, mcp, mock_schedule_service):
        with patch("src.schedules.service.get_schedule_service", return_value=mock_schedule_service):
            result = _call_tool(
                mcp,
                "create_schedule",
                page_id="page-001",
                start_time="08:00",
                day_pattern="weekdays",
            )
        data = result
        assert data["status"] == "success"
        assert "schedule_id" in data

    def test_create_schedule_error(self, mcp):
        mock_svc = MagicMock()
        mock_svc.create_schedule.side_effect = ValueError("invalid time format")
        with patch("src.schedules.service.get_schedule_service", return_value=mock_svc):
            message = _call_tool_expect_error(
                mcp,
                "create_schedule",
                page_id="page-001",
                start_time="not-a-time",
            )
        assert "Error creating schedule" in message


class TestUpdateSchedule:
    def test_update_success(self, mcp, mock_schedule_service):
        with patch("src.schedules.service.get_schedule_service", return_value=mock_schedule_service):
            result = _call_tool(
                mcp, "update_schedule", expected_revision="original-generation", schedule_id="sched-001", enabled=False
            )
        data = result
        assert data["status"] == "success"

    def test_not_found(self, mcp):
        mock_svc = MagicMock()
        mock_svc.update_schedule.return_value = None
        with patch("src.schedules.service.get_schedule_service", return_value=mock_svc):
            message = _call_tool_expect_error(
                mcp, "update_schedule", expected_revision="original-generation", schedule_id="missing"
            )
        assert "not found" in message


class TestDeleteSchedule:
    def test_delete_success(self, mcp, mock_schedule_service):
        with patch("src.schedules.service.get_schedule_service", return_value=mock_schedule_service):
            result = _call_tool(
                mcp, "delete_schedule", expected_revision="original-generation", schedule_id="sched-001"
            )
        assert "deleted successfully" in result["message"]


# ---------------------------------------------------------------------------
# Collection tools
# ---------------------------------------------------------------------------


class TestListCollections:
    def test_returns_collection_list(self, mcp, mock_collection_service):
        with patch("src.collections.service.get_collection_service", return_value=mock_collection_service):
            result = _call_tool(mcp, "list_collections")
        data = result
        assert data[0]["id"] == "collection-001"
        assert len(data[0]["page_ids"]) == 2


class TestCreateCollection:
    def test_create_success(self, mcp, mock_collection_service):
        with patch("src.collections.service.get_collection_service", return_value=mock_collection_service):
            result = _call_tool(
                mcp,
                "create_collection",
                name="Morning Show",
                page_ids=["page-001", "page-002"],
                interval_seconds=60,
            )
        data = result
        assert data["status"] == "success"
        assert "collection_id" in data


class TestUpdateCollection:
    def test_update_success(self, mcp, mock_collection_service):
        with patch("src.collections.service.get_collection_service", return_value=mock_collection_service):
            result = _call_tool(
                mcp,
                "update_collection",
                expected_revision="original-generation",
                collection_id="collection-001",
                name="Renamed",
            )
        data = result
        assert data["status"] == "success"

    def test_not_found(self, mcp):
        mock_svc = MagicMock()
        mock_svc.update_collection.return_value = None
        with patch("src.collections.service.get_collection_service", return_value=mock_svc):
            message = _call_tool_expect_error(
                mcp, "update_collection", expected_revision="original-generation", collection_id="missing"
            )
        assert "not found" in message


class TestDeleteCollection:
    def test_delete_success(self, mcp, mock_collection_service):
        with patch("src.collections.service.get_collection_service", return_value=mock_collection_service):
            result = _call_tool(
                mcp, "delete_collection", expected_revision="original-generation", collection_id="collection-001"
            )
        assert "deleted successfully" in result["message"]


# ---------------------------------------------------------------------------
# System tools
# ---------------------------------------------------------------------------


class TestGetSystemStatus:
    def test_returns_version_and_status(self, mcp, mock_registry):
        with (
            patch("src.mcp_server._service_running", False, create=True),
            patch("src.plugins.get_plugin_registry", return_value=mock_registry),
        ):
            # Patch the import inside the tool function
            import src.api_server as api_mod

            orig_running = getattr(api_mod, "_service_running", False)
            try:
                api_mod._service_running = True
                with patch("src.api_server.get_service", return_value=MagicMock()):
                    result = _call_tool(mcp, "get_system_status")
            finally:
                api_mod._service_running = orig_running
        data = result
        assert "version" in data
        assert "plugins_installed" in data

    def test_returns_plugin_counts(self, mcp, mock_registry):
        with patch("src.api_server.get_service", return_value=None):
            result = _call_tool(mcp, "get_system_status")
        data = result
        assert isinstance(data.get("plugins_installed"), int)


class TestGetSettingsSummary:
    def test_returns_settings_sections(self, mcp, mock_settings_service):
        with patch("src.settings.service.get_settings_service", return_value=mock_settings_service):
            result = _call_tool(mcp, "get_settings_summary")
        data = result
        # Should have at least one section
        assert len(data) > 0


class TestSetActivePage:
    """Issue #1559 — the tool called ConfigManager.set_active_page(), which
    does not exist, so every call was a no-op that returned an error string.

    These tests pin the tool to the same path the REST endpoint takes:
    persist via SettingsService, dismiss plugin triggers, push to the board.
    """

    def test_persists_selection_via_settings_service(self, mcp, api_stack):
        result = _call_tool(mcp, "set_active_page", page_id="page-001")

        assert result["status"] == "success", result
        api_stack["settings"].set_active_page_id.assert_called_once_with("page-001")

    def test_pushes_the_page_to_the_board(self, mcp, api_stack):
        """The docstring promises it immediately changes what's on the board."""
        result = _call_tool(mcp, "set_active_page", page_id="page-001")

        assert result["status"] == "success", result
        api_stack["client"].render.assert_called_once()

    def test_dismisses_plugin_triggers_so_the_choice_sticks(self, mcp, api_stack):
        """Without this a re-emitting plugin trigger overwrites the user's pick (#856)."""
        _call_tool(mcp, "set_active_page", page_id="page-001")

        api_stack["triggers"].dismiss_active_for_user_override.assert_called_once()

    def test_unknown_page_reports_error_and_persists_nothing(self, mcp, api_stack):
        api_stack["pages"].get_page.return_value = None

        message = _call_tool_expect_error(mcp, "set_active_page", page_id="no-such-page")

        assert "no-such-page" in message
        api_stack["settings"].set_active_page_id.assert_not_called()


class TestSetScheduleMode:
    """Same defect class as #1559: the tool called
    ScheduleService.set_schedule_enabled(), which lives on SettingsService.
    """

    def test_enable_persists_via_settings_service(self, mcp, autospec_settings_service):
        with patch("src.settings.service.get_settings_service", return_value=autospec_settings_service):
            result = _call_tool(mcp, "set_schedule_mode", enabled=True)

        assert result["status"] == "success", result
        assert result["enabled"] is True
        autospec_settings_service.set_schedule_enabled.assert_called_once_with(True)

    def test_disable_persists_via_settings_service(self, mcp, autospec_settings_service):
        with patch("src.settings.service.get_settings_service", return_value=autospec_settings_service):
            result = _call_tool(mcp, "set_schedule_mode", enabled=False)

        assert result["status"] == "success", result
        assert result["enabled"] is False
        autospec_settings_service.set_schedule_enabled.assert_called_once_with(False)


# ---------------------------------------------------------------------------
# MCP Resources
# ---------------------------------------------------------------------------


def _call_resource(mcp_instance: Any, uri: str) -> str:
    """Call a resource handler directly."""
    import asyncio

    mgr = mcp_instance._resource_manager
    # Resources are keyed by URI template
    for key, resource in mgr._resources.items():
        if key == uri or str(key) == uri:
            result = resource.fn()
            if asyncio.iscoroutine(result):
                result = asyncio.get_event_loop().run_until_complete(result)
            return result
    raise KeyError(f"Resource '{uri}' not found. Available: {list(mgr._resources.keys())}")


class TestMCPResources:
    def test_plugins_resource(self, mcp, mock_registry):
        with patch("src.plugins.get_plugin_registry", return_value=mock_registry):
            result = _call_resource(mcp, "fiestaboard://plugins")
        assert "OpenWeather" in result
        assert "openweather" in result

    def test_pages_resource(self, mcp, mock_page_service):
        with patch("src.pages.service.get_page_service", return_value=mock_page_service):
            result = _call_resource(mcp, "fiestaboard://pages")
        assert "Weather" in result
        assert "page-001" in result

    def test_variables_resource(self, mcp, mock_registry):
        with patch("src.plugins.get_plugin_registry", return_value=mock_registry):
            result = _call_resource(mcp, "fiestaboard://variables")
        assert "temperature" in result
        assert "openweather" in result

    def test_variables_resource_does_not_offer_arrays_as_substitutions(self, mcp, mock_registry):
        """An array variable is not printable, so the resource must not offer it as one.

        `{{mlb.games}}` renders the literal "???" (TemplateEngine returns that
        for a list or dict) and `{{= mlb.games }}` renders "#VALUE". The
        resource used to walk the catalog generically and advertise every entry
        — arrays included — as a `{{plugin.variable}}` substitution.
        """
        mock_registry.get_all_variables_with_metadata.return_value = {
            "mlb": {
                "games": {
                    "type": "array",
                    "description": "Today's games",
                    "item_fields": ["score1", "team1"],
                    "label_field": "team1",
                },
                "team_name": {"description": "Followed team", "example": "Giants"},
            }
        }
        with patch("src.plugins.get_plugin_registry", return_value=mock_registry):
            result = _call_resource(mcp, "fiestaboard://variables")

        assert "{{mlb.games}}" not in result
        # Both functions, not "either" — a disjunction lets half the line rot.
        assert "COUNT(mlb.games)" in result
        assert "FOREACH(mlb.games" in result
        assert "Today's games" in result
        # The plain variable alongside it is still a substitution.
        assert "{{mlb.team_name}}" in result

    def test_variables_resource_iterates_an_arrays_label_field(self, mcp, mock_registry):
        """The FOREACH example must use the manifest's label_field.

        `label_field` is the field the plugin considers an item's headline, so
        it is the one worth showing. Sorting the item fields and taking the
        first would pick `away_team` here, which teaches the model to iterate
        an arbitrary column.
        """
        mock_registry.get_all_variables_with_metadata.return_value = {
            "mlb": {
                "games": {
                    "type": "array",
                    "description": "Today's games",
                    "item_fields": ["away_team", "team1"],
                    "label_field": "team1",
                }
            }
        }
        with patch("src.plugins.get_plugin_registry", return_value=mock_registry):
            result = _call_resource(mcp, "fiestaboard://variables")

        assert "FOREACH(mlb.games, item.team1, 4)" in result
        assert "item.away_team" not in result

    def test_variables_resource_treats_item_fields_alone_as_an_array(self, mcp, mock_registry):
        """`type` is absent for an array a plugin declared without one.

        The branch is `type == "array" or item_fields` precisely so a catalog
        entry carrying item fields but no explicit type is still not offered as
        a substitution.
        """
        mock_registry.get_all_variables_with_metadata.return_value = {
            "mlb": {"games": {"description": "Today's games", "item_fields": ["team1"]}}
        }
        with patch("src.plugins.get_plugin_registry", return_value=mock_registry):
            result = _call_resource(mcp, "fiestaboard://variables")

        assert "{{mlb.games}}" not in result
        assert "COUNT(mlb.games)" in result

    def test_schedules_resource(self, mcp, mock_schedule_service):
        with patch("src.schedules.service.get_schedule_service", return_value=mock_schedule_service):
            result = _call_resource(mcp, "fiestaboard://schedules")
        assert "sched-001" in result
        assert "page-001" in result
        assert "08:00" in result

    def test_collections_resource(self, mcp, mock_collection_service):
        with patch("src.collections.service.get_collection_service", return_value=mock_collection_service):
            result = _call_resource(mcp, "fiestaboard://collections")
        assert "Daily" in result
        assert "collection-001" in result


# ---------------------------------------------------------------------------
# MCP Prompts
# ---------------------------------------------------------------------------


def _call_prompt(mcp_instance: Any, prompt_name: str, **kwargs: Any) -> str:
    """Call a prompt handler directly."""
    import asyncio

    mgr = mcp_instance._prompt_manager
    prompt = mgr._prompts.get(prompt_name)
    if prompt is None:
        raise KeyError(f"Prompt '{prompt_name}' not found. Available: {list(mgr._prompts.keys())}")
    result = prompt.fn(**kwargs)
    if asyncio.iscoroutine(result):
        result = asyncio.get_event_loop().run_until_complete(result)
    return result


class TestMCPPrompts:
    def test_setup_fiestaboard_prompt(self, mcp):
        result = _call_prompt(mcp, "setup_fiestaboard")
        assert "list_installed_plugins" in result
        assert "list_pages" in result

    def test_create_display_page_prompt_default_topic(self, mcp):
        result = _call_prompt(mcp, "create_display_page")
        assert "weather" in result.lower()
        assert "get_template_variables" in result

    def test_create_display_page_prompt_custom_topic(self, mcp):
        result = _call_prompt(mcp, "create_display_page", topic="stocks")
        assert "stocks" in result

    def test_schedule_my_day_prompt(self, mcp):
        result = _call_prompt(mcp, "schedule_my_day")
        assert "create_schedule" in result
        assert "set_schedule_mode" in result

    def test_build_a_collection_prompt(self, mcp):
        result = _call_prompt(mcp, "build_a_collection")
        assert "create_collection" in result
        assert "list_pages" in result

    def test_troubleshoot_display_prompt(self, mcp):
        result = _call_prompt(mcp, "troubleshoot_display")
        assert "get_system_status" in result
        assert "get_page" in result


# ---------------------------------------------------------------------------
# Error resilience: ensure no tool raises an unhandled exception
# ---------------------------------------------------------------------------


class TestToolErrorResilience:
    """Every tool maps a total service failure to a clean protocol error.

    #1765 contract reversal: tools used to catch everything and return a
    successful ``{"status": "error"}`` payload; now they raise ToolError so
    the framework sets ``CallToolResult.isError``. What this class still
    guards is the failure *shape*: no tool may leak an unhandled non-MCP
    exception, a traceback, or (for the tools whose errors are mapped, not
    domain-worded) the raw internal exception text.
    """

    @pytest.mark.parametrize(
        "tool_name,kwargs",
        [
            ("list_installed_plugins", {}),
            ("list_registry_plugins", {}),
            ("install_plugin", {"plugin_id": "x"}),
            ("enable_plugin", {"plugin_id": "x"}),
            ("disable_plugin", {"plugin_id": "x"}),
            ("uninstall_plugin", {"plugin_id": "x"}),
            ("configure_plugin", {"plugin_id": "x", "config": {}}),
            ("update_plugin", {"plugin_id": "x"}),
            ("get_template_variables", {}),
            ("get_plugin_data", {"plugin_id": "x"}),
            ("list_pages", {}),
            ("get_page", {"page_id": "x"}),
            ("create_page", {"name": "x", "template_lines": []}),
            ("update_page", {"page_id": "x"}),
            ("delete_page", {"page_id": "x"}),
            ("render_page_preview", {"template_lines": ["{{x.y}}"]}),
            ("list_schedules", {}),
            ("create_schedule", {"page_id": "x", "start_time": "08:00"}),
            ("update_schedule", {"schedule_id": "x"}),
            ("delete_schedule", {"schedule_id": "x"}),
            ("list_collections", {}),
            ("create_collection", {"name": "x", "page_ids": []}),
            ("update_collection", {"collection_id": "x"}),
            ("delete_collection", {"collection_id": "x"}),
            ("get_system_status", {}),
            ("get_settings_summary", {}),
            ("set_active_page", {"page_id": "x"}),
            ("set_schedule_mode", {"enabled": True}),
            ("validate_schedules", {}),
            ("set_default_page", {"page_id": "x"}),
            ("pause_board", {"board_id": "x"}),
            ("resume_board", {"board_id": "x"}),
        ],
    )
    def test_tool_fails_as_a_protocol_error_without_a_traceback(self, mcp, tool_name: str, kwargs: dict):
        """Each tool raises ToolError (never a bare exception) when all services fail.

        Pre-#1765 this test pinned the opposite: "returns a dict, never
        raises". That contract hid every failure from MCP clients behind
        isError=false. Reversed deliberately; the wire-level counterpart is
        TestProtocolIsError.
        """
        from mcp.server.mcpserver.exceptions import ToolError

        with (
            patch("src.plugins.get_plugin_registry", side_effect=RuntimeError("boom")),
            patch("src.pages.service.get_page_service", side_effect=RuntimeError("boom")),
            patch("src.schedules.service.get_schedule_service", side_effect=RuntimeError("boom")),
            patch("src.collections.service.get_collection_service", side_effect=RuntimeError("boom")),
            patch("src.settings.service.get_settings_service", side_effect=RuntimeError("boom")),
            patch("src.config_manager.get_config_manager", side_effect=RuntimeError("boom")),
            patch("src.api_server.get_service", side_effect=RuntimeError("boom")),
        ):
            try:
                result = _call_tool(mcp, tool_name, **kwargs)
            except ToolError as exc:
                message = str(exc)
                assert "Traceback" not in message
                assert message.strip(), "a protocol error must carry a usable message"
                return
        # A tool that still succeeds under the boom (get_settings_summary
        # swallows per-field failures, get_plugin_data reports availability
        # as data) must return a structured value, never a bare exception.
        assert isinstance(result, dict | list)


class TestPluginSystemUnavailable:
    def test_plugin_tools_report_plugin_system_unavailable(self, mcp, monkeypatch):
        """When the plugin subsystem cannot import, the mutating plugin tools
        must return the clean "Plugin system is not available." domain error
        the REST layer's 503 used to provide — not a raw ImportError
        ("No module named ...") that reads like an MCP server bug
        (#1865 review).
        """
        import sys

        monkeypatch.setitem(sys.modules, "src.plugins.service", None)

        # On this branch tool failures surface as protocol errors (ToolError
        # with the envelope's message), not {"status": "error"} payloads.
        message = _call_tool_expect_error(mcp, "enable_plugin", plugin_id="openweather")

        assert "Plugin system is not available" in message
        assert "No module named" not in message


# ---------------------------------------------------------------------------
# Protocol errors — issue #1765
# ---------------------------------------------------------------------------


class TestProtocolIsError:
    """MCP tool failures must set the protocol error flag (issue #1765).

    Before this contract every failure came back as a *successful* tool
    result whose payload happened to contain ``{"status": "error", ...}`` —
    invisible to an MCP client's error handling — and unexpected exceptions
    were stringified onto the wire verbatim.

    These tests go through the real JSON-RPC endpoint (TestClient against
    the mounted streamable-http app at ``/api/mcp/`` — the app carries
    ``root_path="/api"``, so ``/mcp/`` 404s by design) so the assertion is
    on the actual ``CallToolResult.isError`` bit, not an internal helper.
    """

    HEADERS = {"Accept": "application/json, text/event-stream", "Content-Type": "application/json"}

    # class-scoped: the app lifespan starts the MCP StreamableHTTP session
    # manager, whose .run() is once-per-instance — a second lifespan startup
    # in the same process raises. One client serves every test in the class.
    # @classmethod per pytest's class-scoped-fixture-as-instance-method
    # deprecation.
    @pytest.fixture(scope="class")
    @classmethod
    def rpc(cls):
        from src.api_server import app

        # conftest's autouse auth-off env fixture is function-scoped and runs
        # AFTER class-scoped setup, so the middleware would still gate the
        # class-time initialize handshake with 409 "Setup required".
        mp = pytest.MonkeyPatch()
        mp.setenv("FIESTABOARD_AUTH_ENABLED", "false")
        # Same ordering hazard for the #1762 data-dir seam: the lifespan
        # startup below constructs ConfigManager/services before the
        # function-scoped ``_isolated_data_dir`` fixture sets the env, so
        # without this the class handshake writes the developer's real
        # ``data/`` (caught by the CI checksum guard).
        with tempfile.TemporaryDirectory() as class_data_dir:
            mp.setenv("FIESTABOARD_DATA_DIR", class_data_dir)
            yield from cls._run_rpc_client(app, mp)

    @classmethod
    def _run_rpc_client(cls, app, mp):
        from fastapi.testclient import TestClient

        with TestClient(app) as client:
            init = client.post(
                "/api/mcp/",
                json={
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "initialize",
                    "params": {
                        "protocolVersion": "2025-06-18",
                        "capabilities": {},
                        "clientInfo": {"name": "pytest", "version": "0"},
                    },
                },
                headers=cls.HEADERS,
            )
            assert init.status_code == 200, init.text
            headers = dict(cls.HEADERS)
            sid = init.headers.get("mcp-session-id")
            if sid:
                headers["mcp-session-id"] = sid

            def call(name: str, arguments: dict):
                res = client.post(
                    "/api/mcp/",
                    json={
                        "jsonrpc": "2.0",
                        "id": 2,
                        "method": "tools/call",
                        "params": {"name": name, "arguments": arguments},
                    },
                    headers=headers,
                )
                assert res.status_code == 200, res.text
                body = res.json()
                assert "error" not in body, (
                    f"a tool failure must be a CallToolResult (isError), not a JSON-RPC error: {body}"
                )
                return body["result"]

            try:
                yield call
            finally:
                mp.undo()

    @staticmethod
    def _text(result: dict) -> str:
        return " ".join(c.get("text", "") for c in result.get("content", []))

    def test_domain_failure_sets_is_error_with_the_domain_message(self, rpc):
        mock_svc = MagicMock()
        mock_svc.get_page.return_value = None
        with patch("src.pages.service.get_page_service", return_value=mock_svc):
            result = rpc("get_page", {"page_id": "missing"})

        assert result.get("isError") is True, f"error flag not set: {result}"
        text = self._text(result)
        assert "Page 'missing' not found." in text
        assert "Traceback" not in text

    def test_error_result_is_text_only_behind_the_documented_prefix(self, rpc):
        """Pin the failure-path wire shape documented for MCP clients.

        The pre-#1765 error was ``isError: false`` plus
        ``structuredContent {"status": "error", "error": ...}``. The new one
        drops the structured field and carries the executor's own message in
        ``content[0].text`` behind a fixed prefix, which is what
        ``docs/internal/setup/MCP_CLIENTS.md`` tells a migrating client to
        read. Both halves are pinned here so a change in the shape — ours or
        an mcp SDK upgrade's — fails a test instead of quietly making the
        migration note wrong.
        """
        mock_svc = MagicMock()
        mock_svc.get_page.return_value = None
        with patch("src.pages.service.get_page_service", return_value=mock_svc):
            result = rpc("get_page", {"page_id": "missing"})

        assert result.get("isError") is True, f"error flag not set: {result}"
        assert "structuredContent" not in result, (
            f"the error path is documented as text-only; a structured payload reappeared: {result}"
        )
        assert [c.get("type") for c in result["content"]] == ["text"], (
            f"error content is documented as a single text block: {result}"
        )
        assert result["content"][0]["text"] == "Error executing tool get_page: Page 'missing' not found.", (
            f"the documented prefix or the domain message changed: {result}"
        )

    def test_executor_failure_sets_is_error(self, rpc):
        mock_svc = MagicMock()
        mock_svc.update_schedule.return_value = None
        with patch("src.schedules.service.get_schedule_service", return_value=mock_svc):
            result = rpc("update_schedule", {"schedule_id": "missing", "expected_revision": "original-generation"})

        assert result.get("isError") is True, f"error flag not set: {result}"
        assert "not found" in self._text(result)

    def test_unexpected_exception_is_concise_and_not_leaked(self, rpc):
        with patch("src.pages.service.get_page_service", side_effect=RuntimeError("secret internal xyzzy")):
            result = rpc("list_pages", {})

        assert result.get("isError") is True, f"error flag not set: {result}"
        text = self._text(result)
        assert "xyzzy" not in text, f"internal exception detail leaked to the MCP client: {text}"
        assert "Traceback" not in text
        assert "list_pages" in text, f"the failing tool is not named: {text}"

    def test_success_is_not_flagged_as_error(self, rpc, mock_page_service):
        with patch("src.pages.service.get_page_service", return_value=mock_page_service):
            result = rpc("list_pages", {})
        assert not result.get("isError"), f"a successful call was flagged as an error: {result}"

    def test_blocked_send_is_a_result_not_an_error(self, rpc):
        """Silence/pause blocks are policy, not failures — the model should
        relay them, so they stay ordinary results the payload explains."""
        from src.settings.service import SettingsService

        settings = create_autospec(SettingsService, instance=True)
        settings.get_primary_board_id.return_value = "b1"
        settings.get_board_settings.return_value = SimpleNamespace(boards=[{"id": "b1", "device_type": "flagship"}])
        settings.is_paused.return_value = True
        with (
            patch("src.api_server.get_service", return_value=MagicMock()),
            patch("src.settings.service.get_settings_service", return_value=settings),
            patch("src.config.Config.is_silence_mode_active", return_value=False),
        ):
            result = rpc("send_message", {"text": "HI"})

        assert not result.get("isError"), f"a policy block was flagged as a protocol error: {result}"
        assert result["structuredContent"]["status"] == "blocked"

    def test_a_write_the_send_floor_dropped_is_an_error_with_the_retry_hint_in_its_text(self, rpc):
        """#1931: unlike silence/pause, a write the board's send floor dropped
        is NOT policy to relay — the content never left the process. It is
        an ``isError`` result, and because the error path is text-only (no
        ``structuredContent``, and MCP has no ``Retry-After`` header) the
        retry window travels in the text."""
        from src.settings.service import SettingsService

        settings = create_autospec(SettingsService, instance=True)
        settings.get_primary_board_id.return_value = "b1"
        settings.get_board_settings.return_value = SimpleNamespace(boards=[{"id": "b1", "device_type": "flagship"}])
        settings.is_paused.return_value = False
        settings.get_transition_settings.return_value = SimpleNamespace(strategy=None, step_interval_ms=0, step_size=1)
        from tests.test_send_outcome import throttled_cloud_client

        board_client = throttled_cloud_client({"t": 1000.0})  # a REAL client, fresh into its window
        service = MagicMock()
        service.vb_client = board_client
        with (
            patch("src.api_server.get_service", return_value=service),
            patch("src.settings.service.get_settings_service", return_value=settings),
            patch("src.config.Config.is_silence_mode_active", return_value=False),
        ):
            result = rpc("send_message", {"text": "HI"})

        assert result.get("isError") is True, f"a dropped write was reported as delivered: {result}"
        assert "structuredContent" not in result
        text = self._text(result)
        assert "every 15s" in text, text
        assert "Retry in 15s" in text, text
