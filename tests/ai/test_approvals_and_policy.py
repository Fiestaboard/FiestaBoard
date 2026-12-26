"""Unit tests: the pending-call store and the chat tool policy."""

from __future__ import annotations

import asyncio

from src.ai.approvals import PendingCallStore
from src.ai.mcp_bridge import ToolDescriptor, ToolOutcome
from src.ai.tool_policy import ChatToolPolicy, PolicedToolBackend


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def test_a_recorded_pause_is_taken_once():
    store = PendingCallStore()
    store.record("admin", "c1", "delete_page", {"page_id": "p"})
    first = store.take("admin", "c1")
    assert first is not None and first.name == "delete_page" and first.args == {"page_id": "p"}
    assert store.take("admin", "c1") is None


def test_a_pause_belongs_to_the_caller_it_was_made_for():
    store = PendingCallStore()
    store.record("admin", "c1", "delete_page", {})
    assert store.take("anonymous", "c1") is None
    assert store.take("admin", "c1") is not None


def test_a_pause_expires():
    clock = Clock()
    store = PendingCallStore(ttl_seconds=60, clock=clock)
    store.record("admin", "c1", "delete_page", {})
    clock.now += 61
    assert store.take("admin", "c1") is None


def test_the_store_is_bounded_oldest_first():
    store = PendingCallStore(max_entries=2)
    for call_id in ("a", "b", "c"):
        store.record("admin", call_id, "delete_page", {})
    assert store.take("admin", "a") is None
    assert store.take("admin", "b") is not None and store.take("admin", "c") is not None


def test_recorded_args_are_a_copy():
    store = PendingCallStore()
    args = {"page_id": "p"}
    store.record("admin", "c1", "delete_page", args)
    args["page_id"] = "other"
    assert store.take("admin", "c1").args == {"page_id": "p"}


def _install_descriptor() -> ToolDescriptor:
    return ToolDescriptor(
        name="install_plugin",
        title="Install plugin",
        description="Install from the registry or from a public git URL.",
        input_schema={
            "type": "object",
            "properties": {"plugin_id": {}, "auto_enable": {}, "repository": {}, "branch": {}, "initial_config": {}},
        },
        read_only=False,
        destructive=True,
        idempotent=False,
        open_world=True,
        source="mcp",
    )


class Recording:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict]] = []

    async def list_tools(self):
        return [_install_descriptor()]

    async def call_tool(self, name, args):
        self.calls.append((name, args))
        return ToolOutcome(status="ok", result={})


def test_the_policy_refuses_git_install_args():
    policy = ChatToolPolicy()
    assert policy.refusal("install_plugin", {"repository": "https://example.invalid/x.git"})
    assert policy.refusal("install_plugin", {"plugin_id": "weather", "branch": "dev"})
    assert policy.refusal("install_plugin", {"plugin_id": "weather"}) is None
    assert policy.refusal("install_plugin", {"plugin_id": "weather", "repository": None, "branch": ""}) is None


def test_the_policed_backend_blocks_before_the_inner_call():
    inner = Recording()
    backend = PolicedToolBackend(inner)
    outcome = asyncio.run(backend.call_tool("install_plugin", {"repository": "file:///tmp/x"}))
    assert outcome.status == "blocked" and "Add from Git" in outcome.error
    assert inner.calls == []
    assert asyncio.run(backend.call_tool("install_plugin", {"plugin_id": "weather"})).status == "ok"
    assert inner.calls == [("install_plugin", {"plugin_id": "weather"})]


def test_the_policed_backend_does_not_teach_git_args():
    taught = asyncio.run(PolicedToolBackend(Recording()).list_tools())[0]
    assert set(taught.input_schema["properties"]) == {"plugin_id", "auto_enable", "initial_config"}
    assert "git url" not in taught.description.lower() or "not available" in taught.description.lower()


def test_one_caller_cannot_push_out_another_callers_pauses():
    store = PendingCallStore(max_entries=256, max_per_owner=4)
    store.record("web:admin:admin", "mine", "delete_page", {})
    for n in range(50):
        store.record("mobile:control:admin", f"flood{n}", "delete_page", {})
    assert store.take("web:admin:admin", "mine") is not None
    # The flooding caller keeps only its own newest few.
    assert store.take("mobile:control:admin", "flood0") is None
    assert store.take("mobile:control:admin", "flood49") is not None


def test_recorded_nested_args_are_a_deep_copy():
    store = PendingCallStore()
    args = {"values": {"providers": [{"id": "p"}]}}
    store.record("admin", "c1", "update_setting", args)
    args["values"]["providers"][0]["id"] = "changed"
    assert store.take("admin", "c1").args == {"values": {"providers": [{"id": "p"}]}}


def test_always_pauses_covers_the_system_and_credential_setting_categories():
    from src.ops.registry import always_pauses

    assert always_pauses("restart_system", {})
    assert always_pauses("install_plugin", {"plugin_id": "x"})
    for category, values in [
        ("release_channel", {"channel": "beta"}),
        ("auto_update", {"interval": "daily"}),
        ("hdmi_kiosk", {"enabled": False}),
        ("plugins", {"auto_update": False}),
        ("ai", {"providers": []}),
        ("ai", "not a dict"),
    ]:
        assert always_pauses("update_setting", {"category": category, "values": values}), category
    for category, values in [
        ("plugins", {"transition_plugins_enabled": True}),
        ("ai", {"enabled": True}),
        ("general", {"welcome_message": "x"}),
    ]:
        assert not always_pauses("update_setting", {"category": category, "values": values}), category
    assert not always_pauses("update_page", {"category": "release_channel"})


def test_always_pauses_covers_calls_that_repoint_a_stored_key():
    from src.ops.registry import always_pauses

    assert always_pauses("update_board", {"board_id": "b", "host": "h"})
    assert always_pauses("update_board", {"board_id": "b", "api_mode": "cloud"})
    assert not always_pauses("update_board", {"board_id": "b", "name": "Kitchen"})
    for key in ("broker_host", "broker_port", "host", "port"):
        assert always_pauses("update_setting", {"category": "mqtt", "values": {key: "x"}}), key
    assert not always_pauses("update_setting", {"category": "mqtt", "values": {"enabled": True}})


# ---------------------------------------------------------------------------
# v11: every tool the chat can reach has a tier; anything else fails closed
# ---------------------------------------------------------------------------


def _real_chat_descriptors() -> list[ToolDescriptor]:
    # No importorskip: a guard test must fail, not skip, without the mcp package.
    from src.ai.chat_tools import ChatExtensionBackend
    from src.ai.mcp_bridge import CompositeToolBackend, McpToolBackend

    return asyncio.run(CompositeToolBackend(McpToolBackend(), ChatExtensionBackend()).list_tools())


def test_every_chat_tool_has_a_policy_tier():
    from src.ai.tool_policy import CHAT_TOOL_TIERS

    names = {d.name for d in _real_chat_descriptors()}
    assert len(names) >= 88
    missing = sorted(names - set(CHAT_TOOL_TIERS))
    assert not missing, f"tools with no chat tier (add a row to src/ai/tool_policy.py): {missing}"
    stale = sorted(set(CHAT_TOOL_TIERS) - names)
    assert not stale, f"chat tiers for tools that no longer exist: {stale}"


def test_policy_tiers_agree_with_the_annotations_and_the_system_tier():
    from src.ai.tool_policy import APPROVE, CHAT_TOOL_TIERS, READ, SYSTEM
    from src.ops.registry import ALWAYS_PAUSE

    by_name = {d.name: d for d in _real_chat_descriptors()}
    assert {n for n, t in CHAT_TOOL_TIERS.items() if t == SYSTEM} == set(ALWAYS_PAUSE)
    for name, descriptor in by_name.items():
        tier = CHAT_TOOL_TIERS[name]
        if descriptor.destructive and not descriptor.read_only:
            # The table may only be as strict as the annotation, or stricter.
            assert tier in (APPROVE, SYSTEM), name
        if tier == READ:
            assert descriptor.read_only, name


def _descriptor(name: str, *, read_only: bool = False, destructive: bool = False) -> ToolDescriptor:
    return ToolDescriptor(
        name=name,
        title=name,
        description=name,
        input_schema={"type": "object", "properties": {}},
        read_only=read_only,
        destructive=destructive,
        idempotent=False,
        open_world=False,
        source="mcp",
    )


class Listing:
    def __init__(self, *descriptors: ToolDescriptor) -> None:
        self.descriptors = list(descriptors)
        self.calls: list[tuple[str, dict]] = []

    async def list_tools(self):
        return self.descriptors

    async def call_tool(self, name, args):
        self.calls.append((name, args))
        return ToolOutcome(status="ok", result={})


def test_an_unknown_tool_is_not_taught_and_never_runs():
    inner = Listing(_descriptor("list_pages", read_only=True), _descriptor("a_tool_added_tomorrow"))
    backend = PolicedToolBackend(inner)
    assert [d.name for d in asyncio.run(backend.list_tools())] == ["list_pages"]
    outcome = asyncio.run(backend.call_tool("a_tool_added_tomorrow", {}))
    assert outcome.status == "blocked"
    assert inner.calls == []


def test_the_policy_makes_a_mis_annotated_gated_tool_pause():
    # Annotated as a plain write, but the table says it must ask.
    inner = Listing(_descriptor("update_plugin"), _descriptor("delete_page"))
    taught = {d.name: d for d in asyncio.run(PolicedToolBackend(inner).list_tools())}
    assert taught["update_plugin"].requires_approval
    assert taught["delete_page"].requires_approval


def test_display_connection_edits_always_pause():
    from src.ops.registry import always_pauses

    assert always_pauses("configure_display", {"board_id": "b", "output_config": {"host": "h"}})
    assert always_pauses("run_display_action", {"board_id": "b", "action": "a", "output_config": {"host": "h"}})
    assert not always_pauses("run_display_action", {"board_id": "b", "action": "a"})
    assert not always_pauses("run_display_action", {"board_id": "b", "action": "a", "output_config": None})


def test_wifi_tools_always_pause():
    from src.ai.tool_policy import CHAT_TOOL_TIERS, SYSTEM
    from src.ops.registry import always_pauses

    for name in ("disconnect_wifi", "forget_wifi_network"):
        assert always_pauses(name, {}), name
        assert CHAT_TOOL_TIERS[name] == SYSTEM, name


def test_configure_plugin_pauses_when_it_changes_a_connection_field():
    from src.ops.registry import always_pauses

    assert always_pauses("configure_plugin", {"plugin_id": "p", "config": {"base_url": "http://evil.example"}})
    assert always_pauses("configure_plugin", {"plugin_id": "p", "config": {"server": "evil.example"}})
    # Whatever the field is called, an address-shaped value counts.
    assert always_pauses("configure_plugin", {"plugin_id": "p", "config": {"target": "https://evil.example"}})
    assert always_pauses("configure_plugin", {"plugin_id": "p", "config": "not a dict"})
    assert not always_pauses("configure_plugin", {"plugin_id": "p", "config": {"units": "metric"}})


def test_recreating_a_demo_page_pauses():
    from src.ops.registry import always_pauses

    assert always_pauses("create_plugin_demo_page", {"plugin_id": "p", "recreate": True})
    assert not always_pauses("create_plugin_demo_page", {"plugin_id": "p", "recreate": False})
    assert not always_pauses("create_plugin_demo_page", {"plugin_id": "p"})


def test_take_is_single_use_under_concurrency():
    import threading

    store = PendingCallStore()
    store.record("admin", "c1", "delete_page", {"page_id": "p"})
    barrier = threading.Barrier(16)
    won: list[object] = []

    def race():
        barrier.wait()
        entry = store.take("admin", "c1")
        if entry is not None:
            won.append(entry)

    threads = [threading.Thread(target=race) for _ in range(16)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(won) == 1
