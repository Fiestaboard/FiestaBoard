"""The tool catalog: what the model is taught, and what the parser accepts.

Replaces the hand-written tool grammar that used to live in
:mod:`src.ai.chat`. That text described a parallel set of "chat ops" that
could — and did — drift from the MCP tools. Now the catalog is built from
the same descriptors ``MCPServer.list_tools()`` publishes, so the chat
teaches exactly the tools the MCP server serves, with the same names,
arguments and annotations.

Two jobs:

- :meth:`ToolCatalog.render_addendum` — the system-prompt section listing
  every tool the surface carries (:meth:`ToolCatalog.for_surface`).
  Compact on purpose (first paragraph + the docstring's ``Args:`` block +
  a generated one-line signature): the catalog is ~80 tools and every
  byte is paid for on every turn.
- :meth:`ToolCatalog.validate` — the check the streaming fence parser runs
  on a completed block. Name, shape, required keys and top-level primitive
  types; anything deeper is the MCP server's pydantic validation at call
  time, which the loop feeds back to the model.
"""

from __future__ import annotations

import difflib
import json
import re
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any, Literal

from src.ops.registry import ALWAYS_PAUSE, ALWAYS_PAUSE_ARGS, ALWAYS_PAUSE_SETTINGS

from .mcp_bridge import ToolDescriptor

ChatSurface = Literal["editor", "global"]

# The native TV trial is content control, not an administration console.
# An allowlist keeps newly added MCP administration tools out by default.
TV_TOOLS = frozenset(
    {
        "ask_user",
        "list_pages",
        "get_page",
        "create_page",
        "update_page",
        "delete_page",
        "render_page_preview",
        "preview_saved_page",
        "validate_template",
        "list_formula_functions",
        "list_installed_plugins",
        "get_template_variables",
        "get_plugin_data",
        "get_plugin_demo_page",
        "list_panels",
        "get_display_info",
        "get_current_display",
        "get_active_page",
        "get_board_content",
        "get_silence_status",
        "list_schedules",
        "validate_schedules",
        "create_schedule",
        "update_schedule",
        "delete_schedule",
        "set_default_page",
        "set_schedule_mode",
        "list_collections",
        "create_collection",
        "update_collection",
        "delete_collection",
        "set_active_page",
        "send_message",
        "pause_board",
        "resume_board",
        "blank_board",
        "fill_board",
    }
)
TV_BOARD_TOOLS = frozenset(
    {
        "render_page_preview",
        "preview_saved_page",
        "get_display_info",
        "get_current_display",
        "get_active_page",
        "get_board_content",
        "get_silence_status",
        "list_schedules",
        "validate_schedules",
        "create_schedule",
        "update_schedule",
        "set_default_page",
        "set_schedule_mode",
        "set_active_page",
        "send_message",
        "pause_board",
        "resume_board",
        "blank_board",
        "fill_board",
    }
)

#: Names the chat used to accept and the model may still emit from habit.
#: Listed once in the addendum and named in the validator's rejection so the
#: closest-match hint has something to point at.
RETIRED_OPS: tuple[str, ...] = (
    "replace_page",
    "apply_patch",
    "suggest_variables",
    "navigate_to_page",
    "navigate_to_schedule",
    "update_task_list",
    "update_plugin_config",
)

_RETIRED_REPLACEMENTS = {
    "replace_page": "create_page or update_page",
    "apply_patch": "update_page",
    "suggest_variables": "get_template_variables",
    "navigate_to_page": "create_page or update_page (the app opens the page for the user)",
    "navigate_to_schedule": "create_schedule (the app opens the schedule for the user)",
    "update_task_list": "nothing — progress is shown from the tools you call",
    "update_plugin_config": "configure_plugin",
}

#: Tools a surface neither teaches nor accepts (#2036). The addendum is paid
#: for on every turn, so each surface carries only the tools it is for. The
#: editor chat edits one page; the system/hardware tier (Settings → System,
#: Network, Backup) is for the global drawer, and costs the editor ~1.6 kB.
_SURFACE_OMITTED_TOOLS: dict[ChatSurface, frozenset[str]] = {
    "editor": frozenset(
        {
            "restart_system",
            "shutdown_system",
            "trigger_system_update",
            "check_for_update",
            "get_system_status",
            "export_backup",
            "disconnect_wifi",
            "forget_wifi_network",
            "run_network_diagnostics",
            "create_display",
            "configure_display",
            "run_display_action",
        }
    ),
}

_JSON_TYPES = {
    "string": str,
    "integer": int,
    "number": (int, float),
    "boolean": bool,
    "array": list,
    "object": dict,
}


class ToolCallValidationError(ValueError):
    """A fenced block does not describe a call the catalog accepts."""


@dataclass(frozen=True)
class ParsedToolCall:
    """A validated ``{"op": ..., "args": {...}}`` block."""

    name: str
    args: dict[str, Any]


class ToolCatalog:
    """The tools one chat turn may call."""

    def __init__(self, descriptors: Iterable[ToolDescriptor], *, target_board_id: str | None = None) -> None:
        self._target_board_id = target_board_id
        self._by_name: dict[str, ToolDescriptor] = {}
        for descriptor in descriptors:
            self._by_name[descriptor.name] = descriptor

    @property
    def names(self) -> list[str]:
        return list(self._by_name)

    def get(self, name: str) -> ToolDescriptor | None:
        return self._by_name.get(name)

    def for_surface(self, surface: ChatSurface) -> ToolCatalog:
        """The tools ``surface`` teaches, and so the only ones its parser accepts."""
        omitted = _SURFACE_OMITTED_TOOLS.get(surface, frozenset())
        return ToolCatalog(
            (d for name, d in self._by_name.items() if name not in omitted), target_board_id=self._target_board_id
        )

    def for_tv(self, board_id: str) -> ToolCatalog:
        return ToolCatalog((d for name, d in self._by_name.items() if name in TV_TOOLS), target_board_id=board_id)

    # -- validation ---------------------------------------------------------

    def validate(self, payload: object) -> ParsedToolCall:
        """Check a parsed fence body against the catalog."""
        if not isinstance(payload, dict):
            raise ToolCallValidationError("Tool call must be a JSON object.")
        name = payload.get("op", payload.get("tool"))
        if not isinstance(name, str) or not name:
            raise ToolCallValidationError("Tool call is missing the required 'op' string.")
        descriptor = self._by_name.get(name)
        if descriptor is None:
            raise ToolCallValidationError(self._unknown_tool_message(name))
        args = payload.get("args", {})
        if args is None:
            args = {}
        if not isinstance(args, dict):
            raise ToolCallValidationError("'args' must be a JSON object.")
        args = dict(args)
        if self._target_board_id is not None and name in TV_BOARD_TOOLS:
            if args.get("board_id") not in (None, self._target_board_id):
                raise ToolCallValidationError(
                    "This action must target the selected TV board; select another TV to change it."
                )
            args["board_id"] = self._target_board_id

        schema = descriptor.input_schema or {}
        properties = schema.get("properties") or {}
        missing = [key for key in schema.get("required") or [] if key not in args]
        if missing:
            raise ToolCallValidationError(f"{name} is missing required args: {', '.join(missing)}.")
        for key, value in args.items():
            expected = (properties.get(key) or {}).get("type")
            py_type = _JSON_TYPES.get(expected) if isinstance(expected, str) else None
            if py_type is None or value is None:
                continue
            if isinstance(value, bool) and py_type in (int, (int, float)):
                # JSON booleans are not numbers, whatever Python thinks.
                raise ToolCallValidationError(f"{name}.{key} must be a {expected}, got a boolean.")
            if not isinstance(value, py_type):
                raise ToolCallValidationError(f"{name}.{key} must be a {expected}, got {type(value).__name__}.")
        return ParsedToolCall(name=name, args=dict(args))

    def _unknown_tool_message(self, name: str) -> str:
        if name in _RETIRED_REPLACEMENTS:
            return f"Unknown tool {name!r}: that op was retired. Use {_RETIRED_REPLACEMENTS[name]} instead."
        closest = difflib.get_close_matches(name, self.names, n=3, cutoff=0.5)
        hint = f" Closest: {', '.join(closest)}." if closest else ""
        return f"Unknown tool {name!r}.{hint}"

    # -- the taught text ----------------------------------------------------

    def render_addendum(self, surface: ChatSurface, *, skip_destructive_pause: bool = False) -> str:
        """The system-prompt section that teaches the tools.

        ``skip_destructive_pause`` is the effective approval policy (#2021):
        the install is in Auto, or the conversation said "don't ask again".
        The model is then told destructive tools run immediately — except
        the system tier, which is described as gated in every mode — so it
        does not narrate a pause that will not happen.
        """
        intro = _EDITOR_SURFACE_INTRO if surface == "editor" else _GLOBAL_SURFACE_INTRO
        tools = self.for_surface(surface)._by_name.values()
        sections = [_render_tool(d, skip_destructive_pause) for d in tools]
        retired = ", ".join(RETIRED_OPS)
        destructive_rule = _RULE_DESTRUCTIVE_AUTO if skip_destructive_pause else _RULE_DESTRUCTIVE_ASK
        return (
            "\n\nCHAT MODE — TOOLS\n\n"
            + intro
            + _HOW_TO_CALL
            + _RULES_HEAD
            + destructive_rule
            + _RULES_TAIL
            + f"\nRETIRED (never emit these): {retired}.\n"
            + "\nAVAILABLE TOOLS\n\n"
            + "\n".join(sections)
        )


# ---------------------------------------------------------------------------
# Rendering
# ---------------------------------------------------------------------------


_EDITOR_SURFACE_INTRO = (
    "SURFACE — You are the chat panel inside the page editor. The user is\n"
    "editing one page, sent above as `current_page`. If it has an `id`, the\n"
    "page is saved: call update_page with that id to change it. If it has\n"
    "no `id`, it is an unsaved draft: call create_page with the whole\n"
    "draft plus your change: template, geometry, canvases, formatting, duration\n"
    "and transition settings. The app opens the saved page\n"
    "and drops the draft. Only make a second page when they clearly ask\n"
    "for a new one.\n"
    "For a current_page draft use its supplied revision; never replace it with a later read.\n"
    "If an existing draft lacks a revision, ask the user to reload and reconcile before saving.\n"
)

_GLOBAL_SURFACE_INTRO = (
    "SURFACE — You are the global chat drawer, available on every screen.\n"
    "There may be no page in focus. When the user asks to make, build or\n"
    "design something, call create_page — the app opens the result for\n"
    "them. Use update_page only when `current_page` is present and they\n"
    "are iterating on it.\n"
)

_HOW_TO_CALL = (
    "\nTo act, emit a fenced JSON block with the language tag `fiestaboard`:\n\n"
    "```fiestaboard\n"
    '{"op": "create_page", "args": {"name": "Morning", "template_lines": [""]}}\n'
    "```\n"
)

_RULES_HEAD = (
    "\nRULES\n"
    "- Before editing/deleting content, read it and keep its original revision\n"
    "  with the draft through approval. Send expected_revision; for defaults use\n"
    "  default_page_revision from list_schedules. On conflict keep the draft and\n"
    "  ask the user to reconcile. Never fetch a fresh token to retry a stale draft.\n"
    "- One tool block per response, unless the tool is read-only — then you\n"
    "  may call several. Read-only tools are free: call them before guessing\n"
    "  what exists.\n"
    "- Each tool's result comes back to you as a user message starting with\n"
    '  "[Tool result]". It is automated, not a new request: read it and\n'
    "  continue the task or summarise what was done. Do not narrate every\n"
    "  step.\n"
    # The other half of #2042: a turn that only *says* it will act leaves
    # the user with a promise and nothing done. Act first, report after.
    "- Never say you will act and then stop: emit the block in that reply.\n"
)

_RULE_DESTRUCTIVE_ASK = (
    "- Tools marked DESTRUCTIVE pause until the user approves. Tools marked\n"
    '  SYSTEM always do. A result of "denied" means do not retry; ask how\n'
    "  to proceed.\n"
    "- When you emit a DESTRUCTIVE or SYSTEM call, stop after the call.\n"
    "  Say what you are about to do and why. Do not say you have done it:\n"
    "  nothing has run yet, and the user may say no. Report what actually\n"
    "  happened once the result comes back.\n"
)

_RULE_DESTRUCTIVE_AUTO = (
    "- Tools marked DESTRUCTIVE run immediately in this conversation: the\n"
    "  user chose not to be asked. Tools marked SYSTEM (restart, shutdown,\n"
    "  update, plugin installs and updates) still pause until the user\n"
    '  approves. A result of "denied" means do not retry; ask how to proceed.\n'
)

_RULES_TAIL = (
    '- "interrupted" means the user stopped you while that tool was running;\n'
    "  check with a read-only tool before repeating a non-idempotent call.\n"
    # A FiestaPanel's grid is auto-fit from a TV's diagonal, so the model
    # cannot know it — and the flagship default silently authors a page that
    # renders one Note wide on the panel.
    "- Read get_display_info for the target board's actual geometry, character set,\n"
    "  markup and canvas support before authoring; follow those capabilities.\n"
    "- A page is authored for one board shape. For a FiestaPanel, take that\n"
    "  shape from list_panels first — never the flagship default.\n"
    "- Use ask_user when a request is ambiguous instead of guessing.\n"
    "- Never guess API keys or credentials; ask the user for them.\n"
)


#: How the addendum names the setting categories that always pause.
_SYSTEM_SETTINGS = ", ".join(
    category if keys is None else ", ".join(f"{category}.{key}" for key in sorted(keys))
    for category, keys in ALWAYS_PAUSE_SETTINGS.items()
)


def _render_tool(d: ToolDescriptor, skip_destructive_pause: bool = False) -> str:
    if d.read_only:
        marker = "[read-only]"
    elif d.name in ALWAYS_PAUSE:
        marker = "[DESTRUCTIVE, SYSTEM: user must approve]"
    elif d.name == "update_setting":
        marker = f"[writes; SYSTEM for {_SYSTEM_SETTINGS}: user must approve]"
    elif d.name == "configure_plugin":
        marker = "[writes; SYSTEM when it changes an address or sign-in field: user must approve]"
    elif d.name in ALWAYS_PAUSE_ARGS:
        marker = f"[writes; SYSTEM with {', '.join(sorted(ALWAYS_PAUSE_ARGS[d.name]))}: user must approve]"
    elif d.requires_approval and skip_destructive_pause:
        marker = "[DESTRUCTIVE: runs immediately]"
    elif d.requires_approval:
        marker = "[DESTRUCTIVE: user must approve]"
    else:
        marker = "[writes: runs immediately]"
    description = _compact_description(d.description)
    signature = _signature_line(d.input_schema)
    lines = [f"### {d.name}" if _title_restates_the_name(d) else f"### {d.name} — {d.title}", marker]
    if description:
        lines.append(description)
    if signature:
        lines.append(f"Args: {signature}")
    return "\n".join(lines) + "\n"


def _title_restates_the_name(d: ToolDescriptor) -> bool:
    """Whether a tool's MCP title only re-spells its name.

    85 of the server's 86 titles do ("create_page" → "Create page"), and
    printing them costs ~1.8 kB of the 40 kB addendum budget (#2036) to
    tell the model nothing it cannot read off the name. The one that says
    something ("ask_user" → "Ask the user") still gets its header.
    """
    title = (d.title or "").strip().lower()
    return not title or title == d.name.replace("_", " ").strip().lower()


def _compact_description(description: str) -> str:
    """First paragraph plus the ``Args:`` block, nothing else.

    FastMCP ships the whole docstring as the description, and the ``Args:``
    text is the only place parameters are explained (the JSON Schema has no
    per-property descriptions). Trailing paragraphs — return shapes, tips —
    are useful to a human reader but cost tokens on every turn.

    Convention (#2036): anything the in-app chat model MUST know goes in the
    first paragraph (or, for a parameter, in ``Args:``). A tool with no
    ``Args:`` block loses every paragraph after the first; see
    :func:`dropped_paragraphs` and the ratchet in
    ``tests/ai/test_tool_catalog.py`` that guards it.
    """
    text = (description or "").strip()
    if not text:
        return ""
    paragraphs = _paragraphs(text)
    first = " ".join(line.strip() for line in paragraphs[0].splitlines())
    args_block = next((p for p in paragraphs[1:] if p.lstrip().startswith("Args:")), None)
    if args_block is None:
        return first
    args_lines = [line.strip() for line in args_block.splitlines()]
    return first + "\n" + "\n".join(args_lines)


def _paragraphs(text: str) -> list[str]:
    return re.split(r"\n\s*\n", text)


def dropped_paragraphs(description: str) -> list[str]:
    """The paragraphs of ``description`` that :func:`_compact_description` drops.

    Everything after the first paragraph that is not the ``Args:`` block.
    External MCP clients see these; in-app chat never does (#2036).
    """
    text = (description or "").strip()
    if not text:
        return []
    rest = _paragraphs(text)[1:]
    # Mirror _compact_description exactly: only the FIRST ``Args:`` block is
    # rendered, so any later one is dropped too.
    args_idx = next((i for i, p in enumerate(rest) if p.lstrip().startswith("Args:")), None)
    return [p for i, p in enumerate(rest) if i != args_idx]


def _signature_line(schema: dict[str, Any]) -> str:
    properties = schema.get("properties") or {}
    required = set(schema.get("required") or [])
    parts: list[str] = []
    for key, spec in properties.items():
        spec = spec if isinstance(spec, dict) else {}
        type_name = _type_name(spec)
        if key in required:
            parts.append(f"{key}*: {type_name}")
        elif spec.get("default") is not None:
            # A null default is what omitting the arg means, which ``?``
            # already says; printing it cost ~930 B of the addendum (#2036).
            parts.append(f"{key}?: {type_name} = {json.dumps(spec['default'])}")
        else:
            parts.append(f"{key}?: {type_name}")
    return ", ".join(parts)


def _type_name(spec: dict[str, Any]) -> str:
    ref = spec.get("$ref")
    if isinstance(ref, str) and ref.startswith("#/$defs/"):
        # Name structured arguments without repeating their large definitions
        # on every turn. Pixel displays learn Canvas from the shared reference.
        return ref.rsplit("/", 1)[-1].replace("~1", "/").replace("~0", "~")
    if "enum" in spec:
        return " | ".join(json.dumps(v) for v in spec["enum"])
    type_ = spec.get("type")
    if type_ == "array":
        items = spec.get("items")
        return f"array of {_type_name(items)}" if isinstance(items, dict) else "array"
    if isinstance(type_, list):
        return " | ".join(str(t) for t in type_ if t != "null") or "any"
    if isinstance(type_, str):
        title = spec.get("title")
        if type_ == "object" and isinstance(title, str) and re.fullmatch(r"[A-Z][A-Za-z0-9_]*", title):
            return title
        return type_
    any_of = spec.get("anyOf")
    if isinstance(any_of, list):
        names = [_type_name(s) for s in any_of if isinstance(s, dict) and s.get("type") != "null"]
        return " | ".join(dict.fromkeys(names)) or "any"
    return "any"


__all__ = ["RETIRED_OPS", "ParsedToolCall", "ToolCallValidationError", "ToolCatalog"]
