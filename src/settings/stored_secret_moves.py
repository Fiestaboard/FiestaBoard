"""A stored secret never follows a connection change the caller chose.

Checked by the tool executors (``update_board``, ``configure_display``,
``run_display_action``, ``configure_plugin``), whose writes merge into the
stored settings: a key the call leaves out is kept, and would be sent to the
new address. The web UI's REST routes are not affected.

For a display, the write is simulated with the same pure steps ``set_boards``
uses (restore echoed masks, merge the two shapes, normalise). A stored secret
that survives into the result under different connection fields (see
``src/auth/key_reentry.py``), and which the call did not carry itself, refuses
the write (``key_required``).
"""

from __future__ import annotations

import copy
from typing import Any

MASK = "***"


def simulate_board_write(incoming: dict[str, Any], stored: dict[str, Any]) -> dict[str, Any]:
    """The stored board *incoming* would become, without saving anything."""
    from src.devices import BoardInstance
    from src.settings.board_shape import merge_board_write
    from src.settings.service import restore_masked_board_secrets

    board = copy.deepcopy(incoming)
    restore_masked_board_secrets(board, copy.deepcopy(stored))
    return BoardInstance.from_dict(merge_board_write(board, copy.deepcopy(stored))).to_dict()


def moves_a_stored_secret(incoming: dict[str, Any], stored: dict[str, Any], sent: Any = None) -> bool:
    """True when this write sends a stored secret to a new endpoint and the request did not carry it.

    *sent* is what the caller actually sent, when *incoming* has already been
    merged onto the stored board (a saved-board action); default *incoming*.
    Only connection fields count (``src/auth/key_reentry.py``): moving tiles
    around, switching one off, or editing an output's non-connection
    settings keeps each key with its host and needs no re-entry.
    """
    from src.auth.key_reentry import moves_a_secret
    from src.settings.board_shape import board_view
    from src.settings.service import BoardSettings

    try:
        after = simulate_board_write(incoming, stored)
        masked_before = BoardSettings._mask_board(stored)
        if masked_before == BoardSettings._mask_board(after):
            return False
        return moves_a_secret(
            board_view(stored),
            board_view(after),
            masked_before,
            incoming if sent is None else sent,
            extra_keys=("output",),
        )
    except (ValueError, TypeError, KeyError):
        return False  # the real write refuses it with its own error


def action_moves_a_stored_secret(edits: dict[str, Any], stored: dict[str, Any]) -> bool:
    """:func:`moves_a_stored_secret` for a saved-board action's edited ``output_config``.

    Merged onto the stored board the way ``src.outputs.actions.saved_board``
    merges it (edits over the stored ``output_config``).
    """
    stored_config = stored.get("output_config")
    merged = {**stored, "output_config": {**(stored_config if isinstance(stored_config, dict) else {}), **edits}}
    return moves_a_stored_secret(merged, stored, sent=edits)


def plugin_config_needs_key(plugin_id: str, config: Any, *, merge: bool) -> bool:
    """True when saving *config* for plugin *plugin_id* would send a stored secret to a new endpoint.

    The same rule as a display's (``src/auth/key_reentry.py``): changing the
    plugin's address, protocol or sign-in fields while its key comes back
    masked, or is left out of a merged update, needs the key typed again.
    *merge* is True for ``configure_plugin``, which merges into the stored
    config (so an omitted key is kept); the REST route replaces it. Secrets
    supplied by environment variables count as stored ones.
    """
    if not isinstance(config, dict):
        return False
    from src.auth.key_reentry import moves_a_secret
    from src.config_manager import get_config_manager, unmask_sensitive_values
    from src.plugins.registry import get_plugin_settings_schema

    # The manifest's own secret annotations count, not only legacy key names.
    # Resolved before any config read: the registry lock precedes the config lock.
    schema = get_plugin_settings_schema(plugin_id)
    manager = get_config_manager()
    stored = manager.get_plugin_config(plugin_id, include_env_overrides=False) or {}
    live = manager.get_plugin_config(plugin_id) or {}
    if not live:
        return False
    env_only = {key: value for key, value in live.items() if stored.get(key) != value}
    saved = unmask_sensitive_values({**stored, **config} if merge else config, stored, schema)
    # The masked view every plugin read answers with (PluginService.mask_config),
    # falling back to legacy names when the manifest is unavailable.
    masked = _expand_masked_containers(manager._mask_sensitive(live, schema=schema), live)
    # Judged twice: as the plugin runs now (environment values on top) and as
    # saved (what it runs with once an environment variable is removed).
    return moves_a_secret(live, {**saved, **env_only}, masked, config) or moves_a_secret(live, saved, masked, config)


def _expand_masked_containers(masked: Any, raw: Any) -> Any:
    """*masked* with each whole-object secret spelled out leaf by leaf.

    A secret object or list reads back as one ``"***"`` and an echoed ``"***"``
    restores all of it, so every string inside it is a stored key for the
    re-entry rule (which compares scalar leaves).
    """
    if masked == MASK and isinstance(raw, (dict, list)):
        return _mask_strings(raw)
    if isinstance(masked, dict) and isinstance(raw, dict):
        return {key: _expand_masked_containers(value, raw.get(key)) for key, value in masked.items()}
    if isinstance(masked, list) and isinstance(raw, list) and len(masked) == len(raw):
        return [_expand_masked_containers(value, item) for value, item in zip(masked, raw, strict=True)]
    return masked


def _mask_strings(value: Any) -> Any:
    """*value* with every non-empty string leaf masked; numbers and booleans are never secrets."""
    if isinstance(value, dict):
        return {name: _mask_strings(item) for name, item in value.items()}
    if isinstance(value, list):
        return [_mask_strings(item) for item in value]
    return MASK if isinstance(value, str) and value else value
