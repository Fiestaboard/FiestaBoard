"""What the in-app chat may run, checked by the hub at ``call_tool``.

The chat drives the hub through the same MCP tools an external client uses
(:mod:`src.ai.mcp_bridge`), but it is a different caller: its tool calls are
written by a model that reads untrusted text, and they arrive through a
browser route. :class:`ChatToolPolicy` holds the rules that apply to the
chat and not to ``/mcp``. :class:`PolicedToolBackend` applies them on every
call, fresh or resumed, so no path through the agent loop skips them.

The rules:

- **Every tool has a tier, and a tool without one does not exist for the
  chat.** :data:`CHAT_TOOL_TIERS` names every MCP tool (``src/mcp_server.py``,
  ``src/mcp_displays.py``) and every chat-only tool. A tool that is added
  without a row is neither taught nor run: it fails closed until someone
  decides how the chat may use it. ``tests/ai/test_approvals_and_policy.py``
  fails when the table and the tool list drift apart.
- **The table can only make a tool stricter than its annotations.** A tool
  in the ``approve`` or ``system`` tier is taught as destructive, so the
  agent loop pauses on it even if its MCP annotations were relaxed by
  mistake. The ``system`` tier is :data:`src.ops.registry.ALWAYS_PAUSE`,
  which pauses in every approval mode; calls that become system-gated only
  with certain arguments are :func:`src.ops.registry.always_pauses`'s job.
- **No Git installs from the chat.** ``install_plugin`` with ``repository``
  (or ``branch``) clones a repository and imports it into the hub process.
  That stays on the Integrations page ("Add from Git", which calls
  ``POST /plugins/install``) where the user types the URL themselves. The
  chat can still install from the curated registry.

A per-credential allow-list (the phone's, :mod:`src.ai.phone_tools`) is a
separate backend inside this one; this policy applies to every caller.
"""

from __future__ import annotations

from dataclasses import replace
from typing import Any, Literal

from .mcp_bridge import ToolBackend, ToolDescriptor, ToolOutcome

Tier = Literal["read", "write", "approve", "system"]

#: Reads the hub; runs without a pause.
READ: Tier = "read"
#: Changes something another call can put back; runs without a pause.
WRITE: Tier = "write"
#: Destructive; pauses unless the install is on "auto" or the conversation
#: said "don't ask again".
APPROVE: Tier = "approve"
#: Restarts, updates or powers off the host, or loads plugin code; pauses in
#: every approval mode (:data:`src.ops.registry.ALWAYS_PAUSE`).
SYSTEM: Tier = "system"

_READ = (
    # Chat-only: asking the user runs nothing.
    "ask_user",
    # Pages.
    "list_pages",
    "get_page",
    "render_page_preview",
    "preview_saved_page",
    "validate_template",
    "list_formula_functions",
    "export_page",
    "get_current_display",
    "get_template_variables",
    "get_active_page",
    "list_staff_picks",
    # Schedules and collections.
    "list_schedules",
    "validate_schedules",
    "list_collections",
    # What the displays show.
    "get_board_content",
    "get_temporary_override",
    "get_silence_status",
    # Displays and TVs.
    "list_panels",
    "list_display_outputs",
    "get_display_info",
    "detect_board_size",
    # Plugins.
    "list_installed_plugins",
    "list_registry_plugins",
    "list_plugin_instances",
    "list_plugin_options",
    "get_plugin_manifest",
    "list_plugin_errors",
    "get_plugin_data",
    "get_plugin_demo_page",
    "list_pending_plugin_updates",
    # Settings, status and diagnostics (credentials masked).
    "get_settings_summary",
    "get_system_status",
    "check_for_update",
    "export_backup",
    "test_ai_provider",
    "run_network_diagnostics",
)

_WRITE = (
    # Pages.
    "create_page",
    "update_page",
    "set_active_page",
    "import_page",
    "import_staff_pick",
    # Schedules and collections.
    "create_schedule",
    "update_schedule",
    "set_default_page",
    "set_schedule_mode",
    "create_collection",
    "update_collection",
    # What the displays show.
    "send_message",
    "set_temporary_override",
    "cancel_temporary_override",
    "pause_board",
    "resume_board",
    "identify_tile",
    "blank_board",
    "fill_board",
    "show_board_debug_info",
    "clear_board_cache",
    "force_refresh",
    # Displays and TVs. A connection change through update_board or
    # configure_display always pauses (src.ops.registry.ALWAYS_PAUSE_ARGS).
    "add_board",
    "update_board",
    "create_display",
    "configure_display",
    "create_panel",
    "update_panel",
    # Plugins: enabling and configuring what is installed.
    "enable_plugin",
    "disable_plugin",
    "configure_plugin",
    "create_plugin_instance",
    "create_plugin_demo_page",
    "check_plugin_updates",
    # Settings. The system and credential categories always pause
    # (src.ops.registry.ALWAYS_PAUSE_SETTINGS).
    "update_setting",
)

_APPROVE = (
    "delete_page",
    "delete_schedule",
    "delete_collection",
    "delete_panel",
    "remove_board",
    "run_display_action",
    "uninstall_plugin",
    "delete_plugin_instance",
    "disconnect_wifi",
    "forget_wifi_network",
)

_SYSTEM = (
    "restart_system",
    "shutdown_system",
    "trigger_system_update",
    "install_plugin",
    "update_plugin",
    "update_all_plugins",
)

#: The chat's tier for every tool it can reach. A name with no row is
#: neither taught nor run.
CHAT_TOOL_TIERS: dict[str, Tier] = {
    **dict.fromkeys(_READ, READ),
    **dict.fromkeys(_WRITE, WRITE),
    **dict.fromkeys(_APPROVE, APPROVE),
    **dict.fromkeys(_SYSTEM, SYSTEM),
}

#: Arguments the chat may not pass, per tool.
CHAT_REFUSED_ARGS: dict[str, frozenset[str]] = {
    "install_plugin": frozenset({"repository", "branch"}),
}

GIT_INSTALL_REFUSAL = (
    "Installing a plugin from a Git repository is not available in chat. "
    "Use Integrations → Add from Git, or install a plugin from the registry by its id."
)


def unknown_tool_refusal(name: str) -> str:
    return f"{name} is not available in chat."


class ChatToolPolicy:
    """The chat's rules over tool names and arguments."""

    def refusal(self, name: str, args: dict[str, Any]) -> str | None:
        """Why the chat may not run ``name(args)``, or ``None`` if it may."""
        if name not in CHAT_TOOL_TIERS:
            return unknown_tool_refusal(name)
        refused = CHAT_REFUSED_ARGS.get(name, frozenset())
        if any(args.get(key) not in (None, "") for key in refused):
            return GIT_INSTALL_REFUSAL
        return None

    def taught(self, descriptor: ToolDescriptor) -> ToolDescriptor | None:
        """The descriptor as the chat teaches it, or ``None`` if it is not taught.

        Refused arguments are dropped from the schema, and a tool whose tier
        pauses is marked destructive whatever its annotations say.
        """
        tier = CHAT_TOOL_TIERS.get(descriptor.name)
        if tier is None:
            return None
        if tier in (APPROVE, SYSTEM) and not descriptor.requires_approval:
            descriptor = replace(descriptor, destructive=True, read_only=False)
        refused = CHAT_REFUSED_ARGS.get(descriptor.name)
        if not refused:
            return descriptor
        schema = dict(descriptor.input_schema or {})
        schema["properties"] = {k: v for k, v in (schema.get("properties") or {}).items() if k not in refused}
        if "required" in schema:
            schema["required"] = [k for k in schema["required"] if k not in refused]
        description = descriptor.description
        if descriptor.name == "install_plugin":
            description = (
                "Install a plugin from the FiestaBoard registry by its plugin_id (from list_registry_plugins()). "
                + ("Installing from a Git URL is not available in chat; point the user to Integrations → Add from Git.")
            )
        return replace(descriptor, input_schema=schema, description=description)


class PolicedToolBackend:
    """A tool backend whose every call passes :class:`ChatToolPolicy` first."""

    def __init__(self, inner: ToolBackend, policy: ChatToolPolicy | None = None) -> None:
        self._inner = inner
        self._policy = policy or ChatToolPolicy()

    async def list_tools(self) -> list[ToolDescriptor]:
        taught = (self._policy.taught(d) for d in await self._inner.list_tools())
        return [d for d in taught if d is not None]

    async def call_tool(self, name: str, args: dict[str, Any]) -> ToolOutcome:
        reason = self._policy.refusal(name, args)
        if reason is not None:
            return ToolOutcome(status="blocked", error=reason)
        return await self._inner.call_tool(name, args)


__all__ = [
    "APPROVE",
    "CHAT_REFUSED_ARGS",
    "CHAT_TOOL_TIERS",
    "READ",
    "SYSTEM",
    "WRITE",
    "ChatToolPolicy",
    "PolicedToolBackend",
]
