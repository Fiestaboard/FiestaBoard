"""Configuration file manager for FiestaBoard Display Service.

Manages reading and writing configuration to a JSON file with validation
and thread-safe file operations.

Supports:
- Plugin system (config.plugins.*) for data source integrations
- System features (config.features.*) — since #1761 only ``silence_schedule``
  lives there; the legacy per-integration feature blocks were retired and
  survive solely as raw input to the one-shot feature->plugin migration
"""

import copy
import json
import logging
import os
import shutil
import threading
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Optional

from src.paths import get_data_dir

# Import TimeService for migration
from .atomic_io import write_json_atomic
from .time_service import get_time_service

logger = logging.getLogger(__name__)

# Key under which we record the last app version that booted against this
# config. Used by the boot-time snapshot guard below.
APP_VERSION_SEEN_KEY = "app_version_seen"

# The silence-schedule keys that can be overridden per board (issue #1788).
# Anything outside this tuple (notably ``by_board`` itself) is never copied
# into a per-board entry.
SILENCE_SCHEDULE_KEYS = (
    "enabled",
    "start_time",
    "end_time",
    "mode",
    "page_id",
    "indicator_text",
    "indicator_position",
    # Issue #1944. Missing from this list, a board-scoped write dropped it.
    "show_queued_on_exit",
)

# Mapping from legacy feature keys to plugin IDs.
# silence_schedule is a system feature and is NOT migrated here.
FEATURE_TO_PLUGIN_MAP = {
    "weather": "weather",
    "date_time": "date_time",
    "home_assistant": "home_assistant",
    "guest_wifi": "guest_wifi",
    "star_trek_quotes": "star_trek_quotes",
    "air_fog": "air_fog",
    "muni": "muni",
    "surf": "surf",
    "baywheels": "baywheels",
    "traffic": "traffic",
    "stocks": "stocks",
}

# Fields excluded from feature-to-plugin migration (handled by manifest defaults)
MIGRATION_EXCLUDED_FIELDS = {"color_rules"}

# Plugin renames applied on startup. Maps an obsolete plugin id to its
# replacement id. Each entry is a one-shot, idempotent rename of the
# `plugins.<old_id>` config block to `plugins.<new_id>`.
PLUGIN_ID_RENAMES: dict[str, str] = {
    # v2.0.0 of the bike share plugin generalised to all Lyft-operated
    # GBFS systems (Bay Wheels, CitiBike, Capital Bikeshare, Biketown,
    # Divvy, ...) and renamed the plugin id.
    "baywheels": "lyft_bike_share",
}


# Per-rename adjustments to the migrated settings dict. Each handler
# receives a deep-copied settings dict and returns the adjusted dict
# that will be written under the new plugin id. Used to drop fields
# that no longer exist in the new manifest and seed new defaults.
def _adjust_baywheels_to_lyft_bike_share(cfg: dict[str, Any]) -> dict[str, Any]:
    """Adjust a v1 baywheels config to fit the v2 lyft_bike_share schema.

    - Promotes the legacy singular ``station_id`` into ``station_ids`` if
      the list is empty (so users with the old single-station setup
      keep monitoring the same station).
    - Drops the deprecated singular ``station_id`` and ``station_name``
      fields, which were removed in v2.0.0.
    - Seeds a default ``gbfs_base_url`` (Bay Wheels) if not present, so
      existing users keep pointing at the same feed without manual
      reconfiguration.
    """
    legacy_id = cfg.pop("station_id", None)
    cfg.pop("station_name", None)

    station_ids = cfg.get("station_ids")
    if not station_ids and legacy_id:
        cfg["station_ids"] = [legacy_id]

    cfg.setdefault("gbfs_base_url", "https://gbfs.baywheels.com/gbfs/en")
    return cfg


PLUGIN_RENAME_ADJUSTERS: dict[str, Any] = {
    "baywheels": _adjust_baywheels_to_lyft_bike_share,
}

# ---------------------------------------------------------------------------
# config.json schema versioning (CLAUDE.md "Page Schema Versioning", applied
# to config.json).
#
# Every other store under ``data/`` records an integer ``schema_version`` and
# runs ordered migrations keyed on it. ``config.json`` did not: its two
# structural migrations were guarded by *heuristics* — "is there a
# ``plugins.weather`` entry yet?", "is ``features.silence_schedule.by_board``
# present?" — which CLAUDE.md forbids precisely because a heuristic cannot
# distinguish "not migrated yet" from "migrated, then deliberately changed by
# the user". The features->plugins pass demonstrated that failure directly: a
# user who uninstalled a plugin that had a legacy ``features.*`` block got it
# silently re-created on the next boot, every boot, forever.
#
# Rules (same as every other store):
#   * migrations operate on the raw config dict, before any typed access;
#   * they are idempotent and safe to re-run;
#   * they return how many entries they touched, for the log line;
#   * a backup of the pre-migration file is written once, before the first
#     migration runs;
#   * ``CURRENT_SCHEMA_VERSION`` is bumped when a migration is appended.
#
# NOT run here (deliberately): the two silence-schedule migrations
# (``migrate_silence_schedule_to_utc`` / ``migrate_silence_schedule_to_per_board``).
# Both need collaborators that do not exist at config-load time and that reach
# back into ``ConfigManager`` — the timezone-aware ``TimeService`` (whose
# construction reads ``Config.GENERAL_TIMEZONE``) and the settings service's
# board list (documented deadlock, see ``migrate_silence_schedule_to_per_board``).
# They stay deferred, run once per process from ``src.config``, and keep their
# structural guards; see the note on each.
SCHEMA_VERSION_KEY = "schema_version"


def _migrate_v0_to_v1(config: dict[str, Any]) -> int:
    """Migration 0 -> 1: copy legacy ``features.<id>`` blocks into ``plugins.<id>``.

    For each known legacy feature present in the stored config that has no
    corresponding ``plugins.*`` entry, the feature settings are copied under
    the plugin id so the v2 plugin system picks them up.

    Returns the number of features migrated.
    """
    features = config.get("features")
    plugins = config.get("plugins")
    if not isinstance(features, dict):
        return 0
    if not isinstance(plugins, dict):
        plugins = {}
        config["plugins"] = plugins

    migrated = 0
    for feature_key, plugin_id in FEATURE_TO_PLUGIN_MAP.items():
        feature_cfg = features.get(feature_key)
        if not feature_cfg or not isinstance(feature_cfg, dict):
            continue
        if plugin_id in plugins:
            continue
        plugins[plugin_id] = {k: copy.deepcopy(v) for k, v in feature_cfg.items() if k not in MIGRATION_EXCLUDED_FIELDS}
        logger.info(f"Auto-migrated feature '{feature_key}' -> plugin '{plugin_id}'")
        migrated += 1
    return migrated


def _migrate_v1_to_v2(config: dict[str, Any]) -> int:
    """Migration 1 -> 2: apply the plugin id renames in ``PLUGIN_ID_RENAMES``.

    ``plugins.<old_id>`` moves to ``plugins.<new_id>`` (running an optional
    adjuster to drop/rename fields). If both ids exist the old block is
    dropped rather than overwriting the user's newer config.

    Returns the number of plugin config blocks processed.
    """
    plugins = config.get("plugins")
    if not isinstance(plugins, dict) or not plugins:
        return 0

    renamed = 0
    for old_id, new_id in PLUGIN_ID_RENAMES.items():
        if old_id not in plugins:
            continue

        old_cfg = plugins[old_id]
        if not isinstance(old_cfg, dict):
            # Unexpected shape; drop it silently rather than raise.
            plugins.pop(old_id, None)
            continue

        if new_id in plugins:
            # User already has the new plugin configured; drop the stale old
            # entry without overwriting their config.
            plugins.pop(old_id, None)
            logger.info(f"Plugin rename '{old_id}' -> '{new_id}': new id already present, dropping stale old config")
            renamed += 1
            continue

        adjuster = PLUGIN_RENAME_ADJUSTERS.get(old_id)
        new_cfg = copy.deepcopy(old_cfg)
        if adjuster is not None:
            try:
                new_cfg = adjuster(new_cfg)
            except Exception as e:  # pragma: no cover - defensive
                logger.warning(
                    f"Adjuster for plugin rename '{old_id}' -> '{new_id}' failed ({e}); falling back to a plain rename"
                )
                new_cfg = copy.deepcopy(old_cfg)

        plugins[new_id] = new_cfg
        plugins.pop(old_id, None)
        renamed += 1
        logger.info(f"Renamed plugin config '{old_id}' -> '{new_id}'")

    return renamed


#: Ordered ``(target_version, fn)`` pairs. Append, never reorder or renumber.
MIGRATIONS: list[tuple[int, Callable[[dict[str, Any]], int]]] = [
    (1, _migrate_v0_to_v1),
    (2, _migrate_v1_to_v2),
]

#: The schema version this build writes. Bump when appending to MIGRATIONS.
CURRENT_SCHEMA_VERSION = 2

# ---------------------------------------------------------------------------
# Read-time env-var overlay for plugin config (issue #1761).
#
# Historically these env vars were written into the legacy ``features.*``
# blocks and persisted — which made them silent no-ops on any install already
# migrated to the plugin system, and left stale values on disk after the
# variable was unset. They are now a pure overlay: applied when plugin config
# is READ (``get_plugin_config`` / ``get_all_plugin_configs``, the choke
# point the plugin registry and API read through), never persisted, and the
# stored value returns as soon as the variable is unset.
#
# Semantics:
#   * An env var wins over the stored value while it is set.
#   * Placeholder values (``your_api_key_here`` etc.) are ignored, and so are
#     the sample values env.example used to ship (#2108, see
#     ``ENV_EXAMPLE_SHIPPED_VALUES``).
#   * Overriding a different saved value logs one WARNING per variable (not
#     per read — the overlay is recomputed on every read).
#   * Unparseable numeric/JSON values are ignored with a warning.
#   * The overlay only augments plugins that already have a stored config
#     entry — it never conjures a config for an uninstalled plugin.
#   * The overlay applies ONLY to the base plugin id. Named instances
#     (``weather:sf``) never inherit it — a base env var would otherwise
#     override the per-instance settings that make the instance distinct.
#
# Board-connection and general env vars (BOARD_*, TIMEZONE, ...) are a
# separate mechanism and keep their seed-once-into-config.json behavior in
# ``_apply_env_overrides``.


def _env_csv(value: str) -> list[str]:
    """Parse a comma-separated env value into a list of stripped items."""
    return [item.strip() for item in value.split(",") if item.strip()]


def _env_json(value: str) -> Any:
    """Parse a JSON env value (e.g. HOME_ASSISTANT_ENTITIES)."""
    return json.loads(value)


# env var -> (plugin id, plugin config key, parser)
ENV_PLUGIN_OVERRIDES: dict[str, tuple[str, str, Any]] = {
    # Weather
    "WEATHER_API_KEY": ("weather", "api_key", str),
    "WEATHER_PROVIDER": ("weather", "provider", str),
    "WEATHER_LOCATION": ("weather", "location", str),
    # Guest WiFi
    "GUEST_WIFI_SSID": ("guest_wifi", "ssid", str),
    "GUEST_WIFI_PASSWORD": ("guest_wifi", "password", str),
    "GUEST_WIFI_REFRESH_SECONDS": ("guest_wifi", "refresh_seconds", int),
    # Home Assistant
    "HOME_ASSISTANT_BASE_URL": ("home_assistant", "base_url", str),
    "HOME_ASSISTANT_ACCESS_TOKEN": ("home_assistant", "access_token", str),
    "HOME_ASSISTANT_TIMEOUT": ("home_assistant", "timeout", int),
    "HOME_ASSISTANT_REFRESH_SECONDS": ("home_assistant", "refresh_seconds", int),
    "HOME_ASSISTANT_ENTITIES": ("home_assistant", "entities", _env_json),
    # Star Trek quotes
    "STAR_TREK_QUOTES_RATIO": ("star_trek_quotes", "ratio", str),
    # Muni
    "MUNI_API_KEY": ("muni", "api_key", str),
    "MUNI_REFRESH_SECONDS": ("muni", "refresh_seconds", int),
    # Traffic
    "GOOGLE_ROUTES_API_KEY": ("traffic", "api_key", str),
    "TRAFFIC_REFRESH_SECONDS": ("traffic", "refresh_seconds", int),
    # Bike share (the baywheels plugin was renamed to lyft_bike_share; the
    # env var keeps its historical name)
    "BAYWHEELS_REFRESH_SECONDS": ("lyft_bike_share", "refresh_seconds", int),
    # Surf
    "SURF_LATITUDE": ("surf", "latitude", float),
    "SURF_LONGITUDE": ("surf", "longitude", float),
    "SURF_REFRESH_SECONDS": ("surf", "refresh_seconds", int),
    # Air quality / fog
    "PURPLEAIR_API_KEY": ("air_fog", "purpleair_api_key", str),
    "PURPLEAIR_SENSOR_ID": ("air_fog", "purpleair_sensor_id", str),
    "OPENWEATHERMAP_API_KEY": ("air_fog", "openweathermap_api_key", str),
    "AIR_FOG_LATITUDE": ("air_fog", "latitude", float),
    "AIR_FOG_LONGITUDE": ("air_fog", "longitude", float),
    "AIR_FOG_REFRESH_SECONDS": ("air_fog", "refresh_seconds", int),
    # Stocks
    "FINNHUB_API_KEY": ("stocks", "finnhub_api_key", str),
    "STOCKS_TIME_WINDOW": ("stocks", "time_window", str),
    "STOCKS_REFRESH_SECONDS": ("stocks", "refresh_seconds", int),
    "STOCKS_SYMBOLS": ("stocks", "symbols", _env_csv),
}

# The plugin sample values env.example shipped up to v9.10.0, verbatim: the
# right-hand side of each line, inline comment included (#2108).
#
# Those lines were live, so ``cp env.example .env`` set every one of them, and
# since #1761 each silently replaced the matching setting saved in the UI
# (Home Assistant pointed at 192.168.1.100, the weather at San Francisco, ...).
# env.example now ships them commented out, but .env files copied before that
# still carry them, so a value equal to its shipped sample is treated like a
# ``your_*_here`` placeholder and ignored.
#
# This is a frozen historical record, not derived from env.example: the file
# no longer sets these, and the point is to recognise what OLD copies contain.
# ``*_API_KEY`` placeholders are omitted — ``_is_placeholder`` covers them.
#
# The ``*_REFRESH_SECONDS`` / ``HOME_ASSISTANT_TIMEOUT`` samples are included
# on purpose. They equal each plugin's own default, so ignoring them changes
# nothing for an install that never touched the setting, while honouring them
# would overwrite an interval the user chose in the UI. The cost is that
# someone who deliberately sets, say, ``STOCKS_REFRESH_SECONDS=300`` to force
# the default back has to do it in the UI instead; the ignore is logged once.
ENV_EXAMPLE_SHIPPED_VALUES: dict[str, str] = {
    "WEATHER_PROVIDER": "weatherapi  # Options: weatherapi, openweathermap",
    "WEATHER_LOCATION": "San Francisco, CA",
    "GUEST_WIFI_SSID": "GuestNetwork",
    "GUEST_WIFI_PASSWORD": "YourPasswordHere",
    "GUEST_WIFI_REFRESH_SECONDS": "60",
    "HOME_ASSISTANT_BASE_URL": "http://192.168.1.100:8123",
    "HOME_ASSISTANT_ENTITIES": (
        '[{"entity_id": "binary_sensor.front_door", "name": "Front Door"}, '
        '{"entity_id": "cover.garage_door", "name": "Garage"}]'
    ),
    "HOME_ASSISTANT_TIMEOUT": "5",
    "HOME_ASSISTANT_REFRESH_SECONDS": "30",
    "STAR_TREK_QUOTES_RATIO": "3:5:9",
    "MUNI_REFRESH_SECONDS": "60",
    "TRAFFIC_REFRESH_SECONDS": "300",
    "BAYWHEELS_REFRESH_SECONDS": "60",
    "SURF_LATITUDE": "37.7599  # Ocean Beach, SF (default)",
    "SURF_LONGITUDE": "-122.5121  # Ocean Beach, SF (default)",
    "SURF_REFRESH_SECONDS": "600  # 10 minutes",
    # Empty value followed by a comment: Compose passes the comment text
    # itself through as the value.
    "PURPLEAIR_SENSOR_ID": "  # Optional: specific sensor ID",
    "AIR_FOG_LATITUDE": "37.7749  # San Francisco (default)",
    "AIR_FOG_LONGITUDE": "-122.4194  # San Francisco (default)",
    "AIR_FOG_REFRESH_SECONDS": "300  # 5 minutes",
    "STOCKS_SYMBOLS": 'GOOG  # Comma-separated list of stock symbols (max 5, e.g., "GOOG,AAPL,MSFT,TSLA,NVDA")',
    "STOCKS_TIME_WINDOW": (
        '1 Day  # Options: "1 Day", "5 Days", "1 Month", "3 Months", "6 Months", "1 Year", "2 Years", "5 Years", "ALL"'
    ),
    "STOCKS_REFRESH_SECONDS": "300  # How often to fetch stock data (default: 5 minutes)",
}


def _is_shipped_example_value(env_var: str, raw: str, parse: Any) -> bool:
    """True if *raw* is the sample value env.example shipped for *env_var*.

    Recognises the line as each loader delivers it: with the inline comment
    dropped (Compose ``env_file``, python-dotenv), verbatim with the comment
    (``docker run --env-file``), or — for an empty value followed by a
    comment — the comment text itself. Values are also compared after
    parsing, so ``37.77490`` or re-spaced entity JSON still match.
    """
    shipped = ENV_EXAMPLE_SHIPPED_VALUES.get(env_var)
    if shipped is None:
        return False
    value = shipped.split(" #", 1)[0].strip()
    if raw in (shipped.strip(), value):
        return True
    if not value:
        return False
    try:
        return bool(parse(raw) == parse(value))
    except (ValueError, json.JSONDecodeError):
        return False


# What has already been logged about the overlay, so a message appears once
# per variable instead of on every config read. Keyed on the inputs that
# make the message true (variable, its value and, for overrides, the saved
# value it beats), so changing any of them logs again.
_warned_env_overrides: set[tuple[str, ...]] = set()
_warned_env_overrides_lock = threading.Lock()


def _log_once(key: tuple[str, ...], level: int, message: str, *args: Any) -> None:
    with _warned_env_overrides_lock:
        if key in _warned_env_overrides:
            return
        _warned_env_overrides.add(key)
    logger.log(level, message, *args)


# Default configuration schema

DEFAULT_CONFIG: dict[str, Any] = {
    "board": {
        "api_mode": "local",
        "local_api_key": "",
        "cloud_key": "",
        "note_array_token": "",
        "host": "",
        "transition_strategy": None,
        "transition_interval_ms": None,
        "transition_step_size": None,
    },
    "features": {
        "silence_schedule": {
            "enabled": False,
            "start_time": "20:00",  # 8pm (will be migrated to UTC ISO format)
            "end_time": "07:00",  # 7am (will be migrated to UTC ISO format)
            # Behavior while silence is active:
            #   "indicator" - clear the board and show custom text centered (default)
            #   "freeze"    - leave whatever is currently on the board, stop updating
            #   "page"      - render the chosen page once, then stop updating
            "mode": "freeze",
            # Custom text to display when mode == "indicator"
            "indicator_text": "SNOOZING",
            # Position of indicator text on board: center, top-left, top-right, bottom-left, bottom-right
            "indicator_position": "center",
            # Page id to display when mode == "page" (variables are frozen at silence-start)
            "page_id": None,
            # Issue #1944: hold a send refused during the window and show it
            # when the window ends. MUST stay in DEFAULT_CONFIG for the same
            # reason as by_board below: set_feature() drops unknown keys, and
            # did drop this one until it was listed here.
            "show_queued_on_exit": False,
            # Per-board overrides (issue #1788): board_id -> partial dict of the
            # seven keys above. A board with no entry inherits the values above,
            # which act as the install-wide default. MUST stay in DEFAULT_CONFIG:
            # set_feature() whitelists keys against it and would otherwise drop
            # this one silently.
            "by_board": {},
        },
    },
    "general": {
        "timezone": "America/Los_Angeles",  # User's timezone for display purposes
        "refresh_interval_seconds": 300,
        "output_target": "board",
        "instance_name": "",  # Friendly name for this FiestaBoard install
        "time_format": "12h",  # "12h" or "24h" for web UI time display
        "date_format": "MM/DD/YYYY",  # "MM/DD/YYYY", "DD/MM/YYYY", or "YYYY-MM-DD"
        "welcome_message": "",  # Custom board greeting; empty = use default
    },
    # AI provider configuration for the "Gen AI" page-generation feature.
    # BYO-LLM: users supply their own OpenAI-compatible endpoint, key,
    # and list of model identifiers. We never bundle a key. Keys are
    # masked in API responses via SENSITIVE_FIELDS below.
    "ai_providers": {
        "enabled": False,
        "providers": [],
        "default_provider_id": None,
    },
    # Plugin configurations
    # Each plugin's config is stored under plugins.<plugin_id>
    # Example: plugins.weather = {enabled: true, api_key: "...", ...}
    "plugins": {},
}

# Fields that should be masked in API responses
SENSITIVE_FIELDS = {
    "api_key",
    "local_api_key",
    "cloud_key",
    "note_array_token",
    "access_token",
    "password",
    "finnhub_api_key",
    "purpleair_api_key",
    "openweathermap_api_key",
    "client_id",
    "client_secret",
}

# What the API substitutes for a sensitive value on the way out. Anything that
# comes back from a settings form carries this rather than the real secret.
MASKED_VALUE = "***"


def mask_ai_provider_headers(block: Any) -> Any:
    """Copy an AI settings block with custom header values kept private."""
    result = copy.deepcopy(block)
    if not isinstance(result, dict) or not isinstance(result.get("providers"), list):
        return result
    for provider in result["providers"]:
        if not isinstance(provider, dict) or "headers" not in provider:
            continue
        headers = provider["headers"]
        provider["headers"] = (
            {name: MASKED_VALUE if value else value for name, value in headers.items()}
            if isinstance(headers, dict)
            else {}
        )
    return result


def restore_ai_provider_headers(provider: dict[str, Any], stored: list[Any]) -> None:
    """Restore header echoes only from an unambiguous provider and header."""
    headers = provider.get("headers")
    if not isinstance(headers, dict) or MASKED_VALUE not in headers.values():
        return
    matches = [p for p in stored if isinstance(p, dict) and p.get("id") == provider.get("id")]
    previous = matches[0].get("headers") if provider.get("id") and len(matches) == 1 else None
    for name, value in headers.items():
        if value != MASKED_VALUE:
            continue
        found = (
            [v for k, v in previous.items() if k.casefold() == name.casefold()] if isinstance(previous, dict) else []
        )
        if len(found) != 1 or found[0] == MASKED_VALUE:
            raise ValueError("Re-enter the private header value for this provider.")
        headers[name] = copy.deepcopy(found[0])


def unmask_sensitive_values(
    values: dict[str, Any], stored: dict[str, Any], schema: dict[str, Any] | None = None
) -> dict[str, Any]:
    """Return *values* with every masked sensitive field restored from *stored*.

    The browser never holds a real secret: :meth:`ConfigManager._mask_sensitive`
    replaces schema-declared secrets and :data:`SENSITIVE_FIELDS` entries
    with :data:`MASKED_VALUE`
    before the config leaves the process. Anything the form posts back
    therefore says ``"***"`` where the API key used to be, and writing that
    through — or handing it to a plugin — replaces a working credential with
    three asterisks.

    A masked key at a path that *does* exist in *stored* but holds nothing
    resolves to ``""`` rather than being dropped, matching the persisted-config
    behaviour this was extracted from: the field was explicitly submitted, so
    it should end up present and empty rather than silently absent. That is a
    key with no secret behind it, not a secret being erased.

    Nested dicts and lists are walked too, mirroring
    :meth:`ConfigManager._mask_sensitive`, which masks at any depth. A flat
    un-mask left every nested secret — a plugin's ``sources[0].api_key``, say —
    reading ``"***"`` on the way out and persisting ``"***"`` on the way back
    in (issue #1743).

    Inside a list, a secret is restored only into the element it belongs to.
    See :func:`_match_stored_element` for how an element is identified and what
    happens when it cannot be.

    Args:
        values: Incoming settings, possibly carrying masked placeholders.
        stored: The currently persisted settings to restore secrets from.
        schema: Optional manifest settings schema; legacy names always apply.

    Returns:
        A new dict; *values* is not mutated.
    """
    return _unmask_node(values, stored, schema or {})


# Sentinel for "no stored counterpart could be identified for this node", as
# distinct from "the stored counterpart is known and holds nothing". The first
# means guessing; the second is an ordinary absent value.
_UNMATCHED = object()

# Fields that identify a list element across an edit, most specific first.
IDENTITY_FIELDS = ("id", "name", "key")


def _match_stored_element(item: Any, stored_list: list[Any], schema: Any = None) -> Any:
    """Return the stored element *item* is confidently the same as, or ``_UNMATCHED``.

    Positional matching is not safe here: deleting, reordering, or inserting a
    list element shifts every later index, and the secret restored into an
    element would then be its neighbour's. A wrong-but-plausible credential is
    worse than a visibly broken one — it fails as an auth error the user blames
    on the provider, whereas ``"***"`` fails loudly and locally.

    So an element is matched only on evidence: a unique hit on the first
    :data:`IDENTITY_FIELDS` key it carries, or — when it carries none — a
    unique stored element whose non-sensitive keys are all equal to its own.
    Anything else (no candidate, several candidates, a renamed identity) is
    ``_UNMATCHED``, and every masked field below it keeps the sentinel for the
    schema layer to reject.
    """
    if not isinstance(item, dict):
        return _UNMATCHED

    candidates = [element for element in stored_list if isinstance(element, dict)]

    for field in IDENTITY_FIELDS:
        if (
            field in item
            and not _secret_schema(_property_schema(schema, field), field)
            and isinstance(item[field], (str, int))
            and not isinstance(item[field], bool)
        ):
            matches = [element for element in candidates if element.get(field) == item[field]]
            return matches[0] if len(matches) == 1 else _UNMATCHED

    signature = _non_sensitive_keys(item, schema)
    matches = [element for element in candidates if _non_sensitive_keys(element, schema) == signature]
    return matches[0] if len(matches) == 1 else _UNMATCHED


# A schema branch the walker cannot follow (``allOf``, ``$ref``,
# ``patternProperties``, tuple ``items``, a malformed ``properties``...). It
# could declare a secret anywhere below it, so everything below it is treated
# as secret: every string is masked on the way out and every echoed ``"***"``
# under it is restored (or refused), the same as a declared secret.
_OPAQUE: dict[str, Any] = {"secret": True}

# Keywords the walker understands, plus annotations and value constraints that
# cannot introduce a schema branch. Any other keyword makes its node opaque.
_WALKABLE_KEYWORDS = frozenset(
    {
        "$schema",
        "$id",
        "$anchor",
        "$comment",
        "title",
        "description",
        "type",
        "default",
        "examples",
        "enum",
        "enumNames",
        "const",
        "required",
        "readOnly",
        "writeOnly",
        "deprecated",
        "format",
        "pattern",
        "minLength",
        "maxLength",
        "minimum",
        "maximum",
        "exclusiveMinimum",
        "exclusiveMaximum",
        "multipleOf",
        "minItems",
        "maxItems",
        "uniqueItems",
        "minProperties",
        "maxProperties",
        "properties",
        "items",
        "additionalProperties",
        "secret",
    }
)


def _resolve_schema(schema: Any) -> Any:
    """*schema* when the walker can follow it, else :data:`_OPAQUE` (fail closed)."""
    if schema is None or schema is _OPAQUE:
        return schema
    if not isinstance(schema, dict):
        return {}
    for keyword in schema:
        if keyword not in _WALKABLE_KEYWORDS and not keyword.startswith(("ui:", "x-")):
            return _OPAQUE
    if not isinstance(schema.get("properties", {}), dict):
        return _OPAQUE
    if not isinstance(schema.get("items", {}), (dict, bool)):
        return _OPAQUE
    if not isinstance(schema.get("additionalProperties", {}), (dict, bool)):
        return _OPAQUE
    return schema


def _secret_schema(schema: Any, key: str = "") -> bool:
    return key in SENSITIVE_FIELDS or (
        isinstance(schema, dict) and (schema.get("secret") is True or schema.get("ui:widget") == "password")
    )


def _property_schema(schema: Any, key: str) -> Any:
    schema = _resolve_schema(schema)
    if schema is _OPAQUE:
        return _OPAQUE
    if not isinstance(schema, dict):
        return {}
    additional = schema.get("additionalProperties", {})
    return _resolve_schema(schema.get("properties", {}).get(key, additional if isinstance(additional, dict) else {}))


def _item_schema(schema: Any) -> Any:
    schema = _resolve_schema(schema)
    if schema is _OPAQUE:
        return _OPAQUE
    items = schema.get("items", {}) if isinstance(schema, dict) else {}
    return _resolve_schema(items if isinstance(items, dict) else {})


def _mask_opaque(obj: Any) -> Any:
    """Every non-empty string under an opaque schema branch, masked; structure kept."""
    if isinstance(obj, dict):
        return {key: _mask_opaque(value) for key, value in obj.items()}
    if isinstance(obj, list):
        return [_mask_opaque(item) for item in obj]
    return MASKED_VALUE if isinstance(obj, str) and obj else obj


def _non_sensitive_keys(element: Any, schema: Any = None) -> Any:
    """Recursive public signature; masked values cannot identify array elements."""
    if isinstance(element, dict):
        return {
            key: _non_sensitive_keys(value, _property_schema(schema, key))
            for key, value in element.items()
            if not _secret_schema(_property_schema(schema, key), key)
        }
    if isinstance(element, list):
        return (
            []
            if _secret_schema(_item_schema(schema))
            else [_non_sensitive_keys(item, _item_schema(schema)) for item in element]
        )
    return element


def _unmask_node(value: Any, stored: Any, schema: Any = None, key: str = "") -> Any:
    """Restore only confidently identified stored secrets, never an env overlay."""
    schema = _resolve_schema(schema)
    if _secret_schema(schema, key) and value == MASKED_VALUE:
        return MASKED_VALUE if stored is _UNMATCHED else stored if stored is not None else ""
    if isinstance(value, dict):
        stored_dict = stored if isinstance(stored, dict) else {}
        return {
            name: _unmask_node(
                item,
                _UNMATCHED if stored is _UNMATCHED else stored_dict.get(name),
                _property_schema(schema, name),
                name,
            )
            for name, item in value.items()
        }
    if isinstance(value, list):
        item_schema = _item_schema(schema)
        stored_list = stored if isinstance(stored, list) else []
        return [
            _unmask_node(item, _match_stored_element(item, stored_list, item_schema), item_schema) for item in value
        ]
    return value


def has_masked_placeholder(value: Any, schema: Any = None, key: str = "") -> bool:
    """Detect unresolved secret sentinels, conservatively when schema is unknown."""
    schema = _resolve_schema(schema)
    if value == MASKED_VALUE and (schema is None or _secret_schema(schema, key)):
        return True
    if isinstance(value, dict):
        return any(
            has_masked_placeholder(item, None if schema is None else _property_schema(schema, name), name)
            for name, item in value.items()
        )
    if isinstance(value, list):
        return any(has_masked_placeholder(item, None if schema is None else _item_schema(schema)) for item in value)
    return False


class ConfigManager:
    """Manages configuration file read/write operations."""

    _instance: Optional["ConfigManager"] = None
    _lock = threading.Lock()

    def __new__(cls, config_path: str | None = None) -> "ConfigManager":
        """Singleton pattern to ensure only one config manager exists."""
        if cls._instance is None:
            with cls._lock:
                if cls._instance is None:
                    cls._instance = super().__new__(cls)
                    cls._instance._initialized = False
                    # Initialised once per singleton lifetime (NOT in __init__,
                    # which can re-run before _initialized flips — see the latch
                    # in _maybe_snapshot_on_version_change). A re-entrant
                    # ConfigManager() during the first __init__ (plugin-registry
                    # init reaches back through get_config_manager) would
                    # otherwise reset this to False and silently disable the
                    # post-upgrade auto-restore (#1102).
                    cls._instance._version_changed_on_load = False
                    # Monotonic write counter (issue #1752). Initialised here
                    # (not __init__) for the same re-entrancy reason as above:
                    # a nested ConfigManager() during the first __init__ must
                    # not reset it mid-save. Consumers (the silence-window
                    # cache in src/config.py) treat "generation unchanged" as
                    # "config unchanged", so it must bump on EVERY save.
                    cls._instance._config_generation = 0
        return cls._instance

    def __init__(self, config_path: str | None = None) -> None:
        """Initialize the config manager.

        Args:
            config_path: Path to the config file. Defaults to config.json in project root.
        """
        if self._initialized:
            return

        # Re-entrant so a method that needs the whole read-modify-write to be
        # atomic (``migrate_silence_schedule_to_utc``) can hold it across the
        # public accessors, which take it again.  A plain Lock would deadlock
        # there, which is why that migration reached for the class-level
        # singleton lock instead and blocked ConfigManager() everywhere (#1746).
        self._file_lock = threading.RLock()

        # Determine config file path
        if config_path:
            self._config_path = Path(config_path)
        else:
            # Default to data directory
            self._config_path = get_data_dir() / "config.json"

        self._config: dict[str, Any] = {}
        self._raw_features: dict[str, Any] = {}
        self._load_or_create()
        self._run_schema_migrations()
        self._apply_env_overrides()
        self._initialized = True

    def _load_or_create(self) -> None:
        """Load config from file or create with defaults if missing."""
        with self._file_lock:
            loaded = self._read_config_or_recover() if self._config_path.exists() else None
            if loaded is not None:
                self._config = loaded
                logger.info(f"Loaded config from {self._config_path}")

                # Back up the file exactly as found — before the defaults
                # merge resaves it and before any migration rewrites it —
                # whenever it is behind the current schema version. Doing
                # this here rather than in _run_schema_migrations is what
                # makes the backup a copy of the *stored* bytes rather
                # than of the merged rewrite.
                stored_version = self._schema_version_of(self._config)
                if stored_version < CURRENT_SCHEMA_VERSION:
                    self._backup_before_migration(stored_version)

                # Take a pre-init safety snapshot BEFORE any migration or
                # merge touches the loaded data. This covers every upgrade
                # path (docker compose pull, FiestaUpdater button, FiestaPi
                # button, watchtower, manual swap) — anything that brings
                # up a new binary against an existing data dir. See
                # issue #948 (integrations lost on upgrade).
                self._maybe_snapshot_on_version_change()

                # Snapshot features actually present before merge fills in defaults
                self._raw_features = self._deep_copy(self._config.get("features", {}))

                # Merge with defaults to handle missing keys
                self._config = self._merge_with_defaults(self._config)
                self._stamp_app_version_seen()
                self._save_internal()
            else:
                if not self._config_path.exists():
                    logger.info(f"Config file not found, creating defaults at {self._config_path}")
                self._config = self._deep_copy(DEFAULT_CONFIG)
                self._apply_profile_defaults()
                self._stamp_app_version_seen()
                # A config built from defaults has nothing to migrate.
                self._stamp_schema_version()
                self._save_internal()

    def _read_config_or_recover(self) -> dict[str, Any] | None:
        """The stored config, or what a corrupt file can be recovered to.

        A file that is not a JSON object used to be overwritten with defaults
        (invalid JSON) or to crash every start (``[1, 2, 3]``). It is now moved
        aside and replaced by the newest valid pre-restore snapshot; ``None``
        (no snapshot) means start from defaults. See src/storage/corrupt.py.
        """
        try:
            with self._config_path.open() as f:
                loaded = json.load(f)
        except ValueError as e:
            reason = f"invalid JSON: {e}"
        else:
            if isinstance(loaded, dict):
                return loaded
            reason = "top level is not a JSON object"
        from src import __version__ as current_version
        from src.storage.corrupt import quarantine_corrupt_file

        recovered = quarantine_corrupt_file(self._config_path, label="Config", reason=reason)
        if recovered is not None:
            # An old snapshot is not an upgrade: its app_version_seen would
            # latch version_changed_on_load, and the orphan-plugin reconcile
            # and post-upgrade auto-restore that follow could reinstall
            # plugins removed since the snapshot was taken (FABLE-2733 S2).
            recovered[APP_VERSION_SEEN_KEY] = current_version
        return recovered

    # ── boot-time safety snapshot (issue #948) ──────────────────────────
    #
    # Whenever the app version on disk differs from the one we just booted,
    # snapshot data/ to data/update-backups/ BEFORE we touch anything. The
    # existing /system/update/rollback flow already knows how to list and
    # restore these files — by reusing the `pre-update-<ts>.json` naming
    # convention we get rollback for free, regardless of which upgrade
    # path the user took (compose pull, FiestaUpdater, FiestaPi button…).

    def _stamp_app_version_seen(self) -> None:
        """Record the running app version into the loaded config dict.

        Caller is responsible for persisting via ``_save_internal``.
        """
        from src import __version__ as current_version

        self._config[APP_VERSION_SEEN_KEY] = current_version

    # Files captured in the pre-init snapshot. Mirrors backup/service.py's
    # DATA_FILES but is intentionally inlined: BackupService.build_backup()
    # eagerly initialises the plugin registry, which during ConfigManager
    # init recurses back through __init__ and corrupts self._config_path.
    # A flat dict of file payloads is enough for the rollback flow to
    # restore from.
    _PRE_INIT_SNAPSHOT_FILES = (
        "config.json",
        "settings.json",
        "pages.json",
        "collections.json",
        "schedules.json",
    )

    def _maybe_snapshot_on_version_change(self) -> None:
        """If the running version differs from what was last seen, write a
        pre-init snapshot of ``data/*.json`` to ``update-backups/``.

        No-op when:
          * the version matches (no upgrade happened),
          * there is no prior version AND no meaningful user data (fresh
            install — nothing to back up).

        Failures are swallowed: the snapshot is a safety net, never a
        gate that could prevent the app from booting.

        Implementation note: we deliberately bypass BackupService here.
        Its ``build_backup`` calls ``_collect_installed_plugins`` →
        ``get_plugin_registry`` → ``PluginRegistry.initialize`` →
        ``get_config_manager`` — which during ``ConfigManager.__init__``
        re-enters this singleton with the *default* config path and
        clobbers the one the caller passed in. We hand-roll a minimal
        snapshot to keep the safety net free of that init-time recursion.
        """
        from src import __version__ as current_version

        seen = self._config.get(APP_VERSION_SEEN_KEY)
        # Latch: once True for this process it stays True. A second load (e.g. a
        # re-entrant get_config_manager() during plugin-registry init, or an
        # explicit reload()) runs AFTER _stamp_app_version_seen has rewritten
        # app_version_seen to the current version — recomputing from scratch
        # would clear the flag and silently disable the auto-restore (#1102).
        self._version_changed_on_load = self._version_changed_on_load or (seen is not None and seen != current_version)
        if seen == current_version:
            return

        # Treat as a "first boot" if there's neither a recorded version nor
        # any user-authored data worth backing up. A fresh install legitimately
        # has neither, and dumping an empty backup just clutters the rollback
        # picker.
        has_user_data = bool(
            self._config.get("plugins")
            or self._config.get("features", {}).get("silence_schedule")
            or self._config.get("board", {}).get("local_api_key")
            or self._config.get("board", {}).get("cloud_key")
        )
        if seen is None and not has_user_data:
            return

        try:
            data_dir = self._config_path.parent
            snapshot_dir = data_dir / "update-backups"
            snapshot_dir.mkdir(parents=True, exist_ok=True)

            data_payload: dict[str, Any] = {}
            for filename in self._PRE_INIT_SNAPSHOT_FILES:
                source = data_dir / filename
                if not source.is_file():
                    data_payload[filename[:-5]] = None
                    continue
                try:
                    data_payload[filename[:-5]] = json.loads(source.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    data_payload[filename[:-5]] = None

            doc = {
                "fiestaboard_backup": True,
                "schema_version": 1,
                "exported_at": datetime.now(UTC).isoformat(),
                "app_version": current_version,
                "data": data_payload,
                "installed_plugins": [],
                "_fiestaupdater": {
                    "previous_digest": None,
                    "previous_image": None,
                    "previous_version": seen or "unknown",
                    "current_version": current_version,
                    "trigger": "boot-version-change",
                },
            }

            # Match the existing pre-update-<ts>.json shape so the same
            # rollback endpoint can list and restore these snapshots
            # without any extra plumbing.
            now = datetime.now(UTC)
            ts = now.strftime("%Y%m%dT%H%M%S") + f".{now.microsecond // 1000:03d}Z"
            target = snapshot_dir / f"pre-update-{ts}.json"

            # Belt-and-braces against same-millisecond collisions when
            # multiple boot snapshots fire from a tight test/CI loop.
            for bump in range(1, 1000):
                if not target.exists():
                    break
                ms = (now.microsecond // 1000 + bump) % 1000
                ts = now.strftime("%Y%m%dT%H%M%S") + f".{ms:03d}Z"
                target = snapshot_dir / f"pre-update-{ts}.json"

            write_json_atomic(target, doc)

            # These accumulate one file per version change forever otherwise
            # (58 files / 1.3 MB observed live). Same retention as the
            # pre-update snapshots this shares a directory and a filename
            # shape with; imported lazily because update_service pulls in the
            # backup service, which reaches back into this module.
            from src.system.update_service import prune_snapshot_dir

            pruned = prune_snapshot_dir(snapshot_dir)

            logger.info(
                "Version change detected (%s -> %s); pre-init snapshot written to %s%s",
                seen or "<unknown>",
                current_version,
                target.name,
                f" ({pruned} older snapshot(s) pruned)" if pruned else "",
            )
        except Exception:
            logger.warning(
                "Could not write pre-init snapshot for version change %s -> %s",
                seen or "<unknown>",
                current_version,
                exc_info=True,
            )

    def _apply_profile_defaults(self) -> None:
        """Apply install-profile-specific overrides at fresh-config creation
        time only.

        On the FiestaPi flashable image (`FIESTABOARD_PROFILE=pi`), default
        the friendly instance name to "FiestaPi" so the sidebar/browser tab
        show something meaningful out of the box. Users can rename via
        Settings; we only set this when creating a brand-new config so a
        deliberate clear from the UI isn't reset on every restart.
        """
        profile = os.getenv("FIESTABOARD_PROFILE", "docker").strip().lower() or "docker"
        if profile == "pi":
            general = self._config.setdefault("general", {})
            if not general.get("instance_name"):
                general["instance_name"] = "FiestaPi"

    def _deep_copy(self, obj: Any) -> Any:
        """Create a deep copy of a nested dict/list structure."""
        if isinstance(obj, dict):
            return {k: self._deep_copy(v) for k, v in obj.items()}
        if isinstance(obj, list):
            return [self._deep_copy(item) for item in obj]
        return obj

    # Fields that should be replaced entirely (not recursively merged)
    REPLACE_FIELDS = {"color_rules"}

    def _merge_with_defaults(self, config: dict[str, Any]) -> dict[str, Any]:
        """Recursively merge config with defaults to handle missing keys.

        Note: Some fields like 'color_rules' are replaced entirely rather than
        recursively merged, so user deletions are preserved.
        """
        result = self._deep_copy(DEFAULT_CONFIG)

        def merge(base: dict, update: dict, path: str = "") -> dict:
            for key, value in update.items():
                current_path = f"{path}.{key}" if path else key
                # Check if this field should be replaced entirely
                if key in self.REPLACE_FIELDS:
                    base[key] = self._deep_copy(value)
                elif key in base and isinstance(base[key], dict) and isinstance(value, dict):
                    merge(base[key], value, current_path)
                else:
                    base[key] = value
            return base

        return merge(result, config)

    # ── schema migrations (see the module-level MIGRATIONS list) ─────────

    @staticmethod
    def _schema_version_of(config: dict[str, Any]) -> int:
        """Read the stored schema version, treating anything odd as 0."""
        version = config.get(SCHEMA_VERSION_KEY, 0)
        if isinstance(version, bool) or not isinstance(version, int):
            return 0
        return version

    def _stamp_schema_version(self) -> None:
        """Mark the in-memory config as current. Caller persists."""
        self._config[SCHEMA_VERSION_KEY] = CURRENT_SCHEMA_VERSION

    def _backup_before_migration(self, version: int) -> None:
        """Copy the pre-migration file to ``config.json.v{N}_backup``, once.

        Mirrors :meth:`src.storage.json_store.JsonStore._backup_before_migration`.
        Best-effort: a failed backup is logged, never fatal — refusing to boot
        because a spare copy could not be written would be worse than booting
        without one.
        """
        if not self._config_path.exists():
            return
        backup_path = self._config_path.with_suffix(f"{self._config_path.suffix}.v{version}_backup")
        if backup_path.exists():
            return
        try:
            shutil.copy2(self._config_path, backup_path)
            logger.info(f"Created pre-migration backup at {backup_path}")
        except Exception as e:
            logger.warning(f"Could not create backup: {e}")

    def _run_schema_migrations(self) -> None:
        """Run every migration the stored config is behind, then stamp + save.

        Ordered and gated on the integer ``schema_version`` — never on
        heuristics (CLAUDE.md). A config already at
        ``CURRENT_SCHEMA_VERSION`` is a no-op, so a second boot re-runs
        nothing and a user's deliberate edit is never undone.
        """
        with self._file_lock:
            version = self._schema_version_of(self._config)
            if version >= CURRENT_SCHEMA_VERSION:
                return

            # The pre-migration backup is taken in ``_load_or_create``, which
            # is the only place that still holds the file as it was stored.
            for target_version, migrate_fn in MIGRATIONS:
                if version >= target_version:
                    continue
                count = migrate_fn(self._config)
                logger.info(
                    "config schema migration v%d->v%d: %d entr%s affected",
                    version,
                    target_version,
                    count,
                    "y" if count == 1 else "ies",
                )
                version = target_version

            self._stamp_schema_version()
            self._save_internal()
            logger.info("config.json is now at schema_version %d", CURRENT_SCHEMA_VERSION)

    @property
    def config_generation(self) -> int:
        """Monotonic counter bumped on every config save (issue #1752).

        Caches keyed on ``(manager, generation)`` — the parsed silence-window
        cache in :mod:`src.config` — use this to detect writes without taking
        the file lock or deep-copying config sections on every read.
        """
        return self._config_generation

    def _save_internal(self, candidate: dict[str, Any] | None = None) -> None:
        """Internal save without acquiring lock (called from locked context).

        Writes go through :func:`src.atomic_io.write_json_atomic` (process-
        scoped staging file + ``os.replace``) so a mid-write crash (OOM,
        SIGKILL, power loss) never leaves a truncated config file (see #1304)
        and concurrent processes never collide on a fixed staging name.

        ``if_changed``: the boot path calls this unconditionally after the
        defaults merge, and on a normal restart the merge changes nothing —
        measured, config.json's md5 is identical before and after. That was one
        fsync + rename per restart for no content change, and the same is true
        of any PUT that stores the value already stored. Only the disk write is
        conditional; the generation bump below is not.
        """
        # Staged callers publish and invalidate only after a successful save.
        # Legacy no-argument callers already mutated live state, so they
        # bump BEFORE the write (and regardless of its outcome): the in-memory
        # config this process reads from has already changed by the time any
        # caller reaches a save, so generation-keyed caches must invalidate
        # even when the disk write fails (issue #1752). This must NOT become
        # conditional on the write happening — a caller that mutated the config
        # and then wrote identical bytes still changed what this process reads
        # if the file on disk was ahead of it.
        if candidate is None:
            self._config_generation = getattr(self, "_config_generation", 0) + 1
        try:
            data = self._config if candidate is None else candidate
            changed = write_json_atomic(self._config_path, data, if_changed=True)
            if candidate is not None:
                self._config = candidate
                self._config_generation = getattr(self, "_config_generation", 0) + 1
            if changed:
                logger.debug(f"Saved config to {self._config_path}")
            else:
                logger.debug(f"Config unchanged on disk; skipped rewrite of {self._config_path}")
        except OSError as e:
            logger.error(f"Failed to save config: {e}")
            raise

    @staticmethod
    def _is_placeholder(value: str) -> bool:
        """Return True if a string looks like an unedited .env placeholder.

        Recognises patterns such as ``your_api_key_here``, ``changeme``,
        ``replace_me``, ``example_key``, etc.  These ship in the default
        ``.env`` / ``env.example`` and should never be treated as real
        configuration.
        """
        v = value.lower().strip()
        if v.startswith(("your_", "your-")):
            return True
        if v.endswith(("_here", "-here")):
            return True
        return v in ("changeme", "replace_me", "replace-me", "example", "placeholder")

    def _apply_env_overrides(self) -> None:
        """Apply board/general environment variable overrides to config.

        Only sets values if they're empty in config (allows env vars to provide defaults).
        Environment variables take precedence for initial setup but UI changes are preserved.
        Placeholder values from .env (e.g. ``your_api_key_here``) are ignored.

        Plugin env vars (``WEATHER_API_KEY`` and friends) are NOT handled
        here anymore: since #1761 they are a read-time overlay applied in
        :meth:`get_plugin_config` / :meth:`get_all_plugin_configs` — never
        persisted, active only while the variable is set. This method keeps
        only the board-connection and general settings, which by design
        seed ``config.json`` once on first boot.
        """
        changed = False

        # Ensure structures exist
        if "board" not in self._config:
            self._config["board"] = {}
        if "general" not in self._config:
            self._config["general"] = {}

        def apply_str(config: dict, key: str, env_var: str, alt_env_var: str | None = None) -> bool:
            value = os.getenv(env_var, "").strip()
            if not value and alt_env_var:
                value = os.getenv(alt_env_var, "").strip()
            if value and ConfigManager._is_placeholder(value):
                logger.debug(f"Ignoring placeholder value for {env_var}")
                return False
            if value and not config.get(key):
                config[key] = value
                logger.info(f"Applied {env_var} from environment variable")
                return True
            return False

        def apply_int(config: dict, key: str, env_var: str, alt_env_var: str | None = None) -> bool:
            value = os.getenv(env_var, "").strip()
            if not value and alt_env_var:
                value = os.getenv(alt_env_var, "").strip()
            if value and config.get(key) is None:
                try:
                    config[key] = int(value)
                    logger.info(f"Applied {env_var} from environment variable")
                    return True
                except ValueError:
                    logger.warning(f"Invalid {env_var} value: {value}")
            return False

        board_config = self._config["board"]
        general_config = self._config["general"]

        # ==================== Board Configuration ====================
        changed |= apply_str(board_config, "api_mode", "BOARD_API_MODE", "FB_API_MODE")
        changed |= apply_str(board_config, "local_api_key", "BOARD_LOCAL_API_KEY", "FB_LOCAL_API_KEY")
        changed |= apply_str(board_config, "host", "BOARD_HOST", "FB_HOST")
        changed |= apply_str(board_config, "cloud_key", "BOARD_READ_WRITE_KEY", "FB_READ_WRITE_KEY")
        changed |= apply_str(board_config, "note_array_token", "BOARD_NOTE_ARRAY_TOKEN")
        changed |= apply_str(board_config, "transition_strategy", "BOARD_TRANSITION_STRATEGY", "FB_TRANSITION_STRATEGY")
        changed |= apply_int(
            board_config, "transition_interval_ms", "BOARD_TRANSITION_INTERVAL_MS", "FB_TRANSITION_INTERVAL_MS"
        )
        changed |= apply_int(
            board_config, "transition_step_size", "BOARD_TRANSITION_STEP_SIZE", "FB_TRANSITION_STEP_SIZE"
        )

        # ==================== General Configuration ====================
        changed |= apply_str(general_config, "timezone", "TIMEZONE")
        changed |= apply_int(general_config, "refresh_interval_seconds", "REFRESH_INTERVAL_SECONDS")
        changed |= apply_str(general_config, "output_target", "OUTPUT_TARGET")

        # Save if any changes were made
        if changed:
            with self._file_lock:
                self._save_internal()

    def reload(self) -> None:
        """Reload configuration from file.

        Runs pending schema migrations too, so a config.json swapped in
        out-of-band (backup restore, rollback) is brought up to the current
        version by the reload rather than only by the next process start.
        """
        self._load_or_create()
        self._run_schema_migrations()
        self._apply_env_overrides()
        logger.info("Configuration reloaded from file")

    @property
    def lock(self) -> threading.RLock:
        """The manager's file lock, for callers that write ``config.json``
        out-of-band (the backup restore) and must not interleave with a
        concurrent ``_save_internal`` (#1860)."""
        return self._file_lock

    @property
    def version_changed_on_load(self) -> bool:
        """True if this process loaded an existing config from an older app version.

        False on fresh installs, corrupt-config resets, and same-version restarts.
        Drives the post-upgrade auto-restore so it only runs on a real upgrade boot.
        """
        return self._version_changed_on_load

    def get_all(self) -> dict[str, Any]:
        """Get full configuration (internal use - includes secrets)."""
        with self._file_lock:
            return self._deep_copy(self._config)

    def get_all_masked(self) -> dict[str, Any]:
        """Get full configuration with sensitive fields masked."""
        config = self.get_all()
        masked = self._mask_sensitive(config)
        if isinstance(config.get("plugins"), dict):
            masked["plugins"] = {key: self.mask_plugin_config(key, value) for key, value in config["plugins"].items()}
        if "ai_providers" in masked:
            masked["ai_providers"] = mask_ai_provider_headers(masked["ai_providers"])
        return masked

    def mask_plugin_config(self, plugin_id: str, config: Any) -> dict[str, Any]:
        """Project stored or effective plugin settings without bootstrapping plugins."""
        from src.plugins.registry import get_plugin_settings_schema

        schema = get_plugin_settings_schema(plugin_id)
        if schema is None or not isinstance(config, dict):
            return {}
        masked = self._mask_sensitive(config, schema=schema)
        return masked if isinstance(masked, dict) else {}

    def _mask_sensitive(self, obj: Any, path: str = "", schema: Any = None) -> Any:
        """Recursively mask schema-declared secrets and legacy sensitive names.

        A branch the schema walker cannot follow has every string masked.
        """
        schema = _resolve_schema(schema)
        if schema is _OPAQUE:
            return _mask_opaque(obj)
        if _secret_schema(schema):
            return MASKED_VALUE if obj else obj
        if isinstance(obj, dict):
            result = {}
            for key, value in obj.items():
                child = _property_schema(schema, key)
                if child is not _OPAQUE and _secret_schema(child, key):
                    result[key] = MASKED_VALUE if value else value
                else:
                    result[key] = self._mask_sensitive(value, schema=child)
            return result
        if isinstance(obj, list):
            return [self._mask_sensitive(item, schema=_item_schema(schema)) for item in obj]
        return obj

    def get_board(self) -> dict[str, Any]:
        """Get board configuration."""
        with self._file_lock:
            # Support both old "board_legacy" and new "board" keys for migration
            config = self._config.get("board") or self._config.get("board_legacy", {})
            return self._deep_copy(config)

    def set_board(self, settings: dict[str, Any]) -> None:
        """Update board configuration.

        Args:
            settings: Partial board settings to update.
        """
        with self._file_lock:
            if "board" not in self._config:
                self._config["board"] = {}

            # Only update provided fields
            for key, value in settings.items():
                if key in DEFAULT_CONFIG["board"]:
                    # IMPORTANT: Don't overwrite real values with masked placeholders
                    if key in SENSITIVE_FIELDS and value == "***":
                        logger.debug(f"Preserving existing value for masked field: board.{key}")
                        continue
                    self._config["board"][key] = value

            self._save_internal()
        logger.info("Board settings updated")

    def reset_board_config(self) -> None:
        """Reset board configuration to defaults, bypassing env-var re-application.

        Unlike calling ``set_board`` with empty fields followed by ``Config.reload()``,
        this method writes the default board values and does **not** re-apply
        ``_apply_env_overrides``.  This puts the backend back into first-run mode
        regardless of what ``BOARD_HOST``/``BOARD_LOCAL_API_KEY`` env vars are set to,
        which is the behaviour the setup-wizard integration test needs.
        """
        with self._file_lock:
            self._config["board"] = dict(DEFAULT_CONFIG["board"].items())
            self._save_internal()
        logger.info("Board config reset to defaults (first-run mode, env overrides skipped)")

    def get_feature(self, feature_name: str) -> dict[str, Any] | None:
        """Get configuration for a specific feature.

        Args:
            feature_name: Name of the feature (e.g., 'weather', 'guest_wifi').

        Returns:
            Feature configuration dict or None if not found.
        """
        with self._file_lock:
            features = self._config.get("features", {})
            if feature_name in features:
                return self._deep_copy(features[feature_name])
            # If feature not in config but exists in defaults, return default
            if feature_name in DEFAULT_CONFIG.get("features", {}):
                return self._deep_copy(DEFAULT_CONFIG["features"][feature_name])
            return None

    def set_feature(self, feature_name: str, settings: dict[str, Any]) -> bool:
        """Update configuration for a specific feature.

        Args:
            feature_name: Name of the feature.
            settings: Partial feature settings to update.

        Returns:
            True if successful, False if feature doesn't exist.
        """
        with self._file_lock:
            if "features" not in self._config:
                self._config["features"] = {}

            if feature_name not in DEFAULT_CONFIG.get("features", {}):
                logger.warning(f"Unknown feature: {feature_name}")
                return False

            if feature_name not in self._config["features"]:
                self._config["features"][feature_name] = self._deep_copy(DEFAULT_CONFIG["features"][feature_name])

            # Only update provided fields
            for key, value in settings.items():
                # Allow any key that exists in defaults, 'enabled', or 'color_rules'
                if key in DEFAULT_CONFIG["features"].get(feature_name, {}) or key in ("enabled", "color_rules"):
                    # IMPORTANT: Don't overwrite real values with masked placeholders
                    # If the incoming value is "***" (our masking placeholder) and the field
                    # is a sensitive field, preserve the existing value
                    if key in SENSITIVE_FIELDS and value == "***":
                        # Keep the existing value, don't overwrite with the mask
                        logger.debug(f"Preserving existing value for masked field: {feature_name}.{key}")
                        continue
                    self._config["features"][feature_name][key] = value

            self._save_internal()
        logger.info(f"Feature '{feature_name}' settings updated")
        return True

    def get_general(self) -> dict[str, Any]:
        """Get general configuration."""
        with self._file_lock:
            return self._deep_copy(self._config.get("general", {}))

    def set_general(self, settings: dict[str, Any]) -> bool:
        """Update general configuration.

        Args:
            settings: Partial general settings to update.

        Returns:
            True if settings were saved successfully, False otherwise.
        """
        renamed = False
        try:
            with self._file_lock:
                had_general = "general" in self._config
                previous = self._config.get("general", {})
                updated = self._deep_copy(previous)
                renamed = "instance_name" in settings and settings["instance_name"] != previous.get("instance_name")

                for key, value in settings.items():
                    if key in DEFAULT_CONFIG.get("general", {}):
                        # Don't overwrite real values with masked placeholders
                        if key in SENSITIVE_FIELDS and value == "***":
                            logger.debug(f"Preserving existing value for masked field: general.{key}")
                            continue
                        updated[key] = value

                self._config["general"] = updated
                try:
                    self._save_internal()
                except Exception:
                    # Keep rollback inside the reader/writer lock so a rejected
                    # timezone cannot leak into a later save or suppress the
                    # TimeService reset on a successful retry.
                    if had_general:
                        self._config["general"] = previous
                    else:
                        self._config.pop("general", None)
                    raise
            logger.info("General settings updated")
        except Exception as e:
            logger.error(f"Failed to update general settings: {e}")
            return False
        if renamed:
            _refresh_mdns_advertisement()
        return True

    def get_ai_providers(self) -> dict[str, Any]:
        """Get the AI providers configuration block.

        Returns the full block (enabled flag, providers list, default id).
        Caller is responsible for masking before returning to the API
        (use ``get_ai_providers_masked``).
        """
        with self._file_lock:
            block = self._deep_copy(
                self._config.get(
                    "ai_providers",
                    {
                        "enabled": False,
                        "providers": [],
                        "default_provider_id": None,
                    },
                )
            )
        # Installs that predate #2021 have no approval_mode; they ask, as
        # they always did. A hand-edited value outside {ask, auto} is also
        # read as "ask" (logged once) so GET /settings/ai and the chat loop
        # never disagree — the response model would otherwise 500.
        block["approval_mode"] = self._coerce_approval_mode(block.get("approval_mode"))
        # Per-turn runaway caps. Absent on every install that predates
        # them, which is what the None means: the agent keeps its own
        # defaults rather than inventing a number here.
        for key in ("max_model_calls", "max_tool_calls"):
            block[key] = self._coerce_turn_cap(key, block.get(key))
        return block

    #: The only approval modes; mirrors ``AiApprovalMode`` in src/settings/models.py.
    _AI_APPROVAL_MODES = ("ask", "auto")
    _warned_bad_approval_mode = False

    #: Bounds for the per-turn caps; mirrors ``MIN_TURN_CAP`` / ``MAX_TURN_CAP``
    #: in src/ai/agent.py. A cap of 0 would end every turn before its first
    #: model call, so the floor is 1.
    _AI_TURN_CAP_MIN = 1
    _AI_TURN_CAP_MAX = 10_000
    #: Immutable on purpose: a class-level mutable ``set`` would be shared by
    #: every ConfigManager in the process, so one instance's warning silenced
    #: all later ones (an xdist ordering flake in the "logged once" test,
    #: #2031). Each instance rebinds its own copy, like the bool flag above.
    _warned_bad_turn_cap: frozenset[str] = frozenset()

    def _coerce_turn_cap(self, key: str, value: Any) -> int | None:
        """``value`` clamped into the cap bounds, or None when unset/unusable.

        None is meaningful: it means "this install has no opinion", and the
        agent's own default applies. Anything non-integer (or a bool, which
        is an int in Python and would silently read as 1) is warned about
        once per key per process and then treated as unset.
        """
        if value is None:
            return None
        if isinstance(value, bool) or not isinstance(value, int):
            if key not in self._warned_bad_turn_cap:
                logger.warning("ai_providers.%s %r is not an integer; ignoring it", key, value)
                self._warned_bad_turn_cap = self._warned_bad_turn_cap | {key}
            return None
        return max(self._AI_TURN_CAP_MIN, min(value, self._AI_TURN_CAP_MAX))

    def _coerce_approval_mode(self, value: Any) -> str:
        """``value`` if it is a known mode, else ``"ask"`` (warned once per process)."""
        if value in self._AI_APPROVAL_MODES:
            return value
        if value is not None and not self._warned_bad_approval_mode:
            logger.warning("ai_providers.approval_mode %r is not 'ask' or 'auto'; treating it as 'ask'", value)
            self._warned_bad_approval_mode = True
        return "ask"

    def get_ai_providers_masked(self) -> dict[str, Any]:
        """Get AI provider configuration with keys and custom headers masked."""
        return mask_ai_provider_headers(self._mask_sensitive(self.get_ai_providers()))

    def get_ai_provider(self, provider_id: str) -> dict[str, Any] | None:
        """Return the unmasked provider dict for ``provider_id``, or None."""
        block = self.get_ai_providers()
        for provider in block.get("providers", []):
            if isinstance(provider, dict) and provider.get("id") == provider_id:
                return provider
        return None

    def set_ai_providers(self, settings: dict[str, Any]) -> dict[str, Any]:
        """Update the AI providers configuration block.

        Accepts a partial dict with any of: ``enabled`` (bool),
        ``providers`` (list of provider dicts), ``default_provider_id``,
        ``approval_mode`` (``"ask"`` | ``"auto"``; anything else is stored as
        ``"ask"``, the same coercion the reader applies).

        For ``providers``, the list replaces the stored list, but for any
        provider whose ``api_key`` field is the mask placeholder ``"***"``
        we look up the existing provider with the same ``id`` and
        preserve its real key (matching the behavior used elsewhere for
        masked sensitive fields).

        Returns the updated, masked config block.
        """
        with self._file_lock:
            existing = self._config.setdefault(
                "ai_providers",
                {"enabled": False, "providers": [], "default_provider_id": None},
            )
            existing_by_id = {
                p.get("id"): p for p in existing.get("providers", []) if isinstance(p, dict) and p.get("id")
            }

            # Resolve all private echoes before changing any settings. An
            # unresolved header must not leave a partially applied edit.
            cleaned: list[dict[str, Any]] | None = None
            if "providers" in settings and isinstance(settings["providers"], list):
                cleaned = []
                for raw in settings["providers"]:
                    if not isinstance(raw, dict):
                        continue
                    provider = self._deep_copy(raw)
                    pid = provider.get("id")
                    headers = provider.get("headers")
                    if isinstance(headers, dict) and MASKED_VALUE in headers.values():
                        matches = [p for p in settings["providers"] if isinstance(p, dict) and p.get("id") == pid]
                        if len(matches) != 1:
                            raise ValueError("Each provider with private header values must have a unique ID.")
                    if provider.get("api_key") == "***" and pid in existing_by_id:
                        provider["api_key"] = existing_by_id[pid].get("api_key", "")
                    restore_ai_provider_headers(provider, existing.get("providers", []))
                    cleaned.append(provider)

            if "enabled" in settings:
                existing["enabled"] = bool(settings["enabled"])

            if "default_provider_id" in settings:
                value = settings["default_provider_id"]
                existing["default_provider_id"] = value if value else None

            if "approval_mode" in settings:
                # Same rule as the read side: anything unknown means "ask".
                existing["approval_mode"] = self._coerce_approval_mode(settings["approval_mode"])

            # Same clamp as the read side. An explicit null clears the
            # override and hands the turn back to the agent's defaults.
            for cap_key in ("max_model_calls", "max_tool_calls"):
                if cap_key in settings:
                    coerced = self._coerce_turn_cap(cap_key, settings[cap_key])
                    if coerced is None:
                        existing.pop(cap_key, None)
                    else:
                        existing[cap_key] = coerced

            if cleaned is not None:
                existing["providers"] = cleaned

            self._save_internal()

        logger.info("AI providers settings updated")
        return self.get_ai_providers_masked()

    def get_color_rules(self, feature_name: str, field_name: str) -> list:
        """Get color rules for a specific feature field.

        Args:
            feature_name: Name of the feature (e.g., 'weather').
            field_name: Name of the field (e.g., 'temp').

        Returns:
            List of color rule dicts, or empty list if none defined.
        """
        feature = self.get_feature(feature_name)
        if not feature:
            return []

        color_rules = feature.get("color_rules", {})
        return color_rules.get(field_name, [])

    @staticmethod
    def _clean_color_rules(rules: Any) -> dict[str, list]:
        """Usable rules from a stored ``color_rules`` block, keyed by lowercased field.

        ``color_rules`` isn't shape-validated on save (API, MCP), and the engine
        lowercases the field it looks up, so drop anything it can't evaluate
        rather than let one bad value fail the whole render.
        """
        if not isinstance(rules, dict):
            return {}
        cleaned: dict[str, list] = {}
        for field, field_rules in rules.items():
            if not isinstance(field_rules, list):
                continue
            usable = [
                dict(rule)
                for rule in field_rules
                if isinstance(rule, dict)
                and isinstance(rule.get("color", ""), str)
                and isinstance(rule.get("condition", "=="), str)
            ]
            if usable:
                cleaned[str(field).lower()] = usable
        return cleaned

    def get_instance_color_rules(self, plugin_id: str) -> dict[str, list]:
        """Rules saved for one plugin instance by the web UI's Dynamic Colors editor.

        Reads only ``color_rules`` (no full-config copy, no env overlay, which
        never carries rules): this runs for every colored variable on every render.
        """
        with self._file_lock:
            rules = self._config.get("plugins", {}).get(plugin_id, {}).get("color_rules")
            return self._clean_color_rules(rules)

    def get_legacy_color_rules(self, base_plugin_id: str) -> dict[str, list]:
        """Rules kept under the legacy ``features.<id>.color_rules`` block."""
        with self._file_lock:
            feature = self._config.get("features", {}).get(base_plugin_id)
            return self._clean_color_rules(feature.get("color_rules") if isinstance(feature, dict) else None)

    def get_effective_color_rules(
        self,
        plugin_id: str,
        base_plugin_id: str,
        field_name: str,
        instance_rules: dict[str, list] | None = None,
    ) -> list:
        """The instance's rules for a field, else the legacy per-feature rules."""
        if instance_rules is None:
            instance_rules = self.get_instance_color_rules(plugin_id)
        field = field_name.lower()
        return instance_rules.get(field) or self.get_legacy_color_rules(base_plugin_id).get(field, [])

    def validate(self) -> tuple[bool, list[str]]:
        """Validate the current configuration.

        Returns:
            Tuple of (is_valid, list of error messages).
        """
        errors = []
        config = self.get_all()

        # Validate board settings (support both old and new key names)
        board = config.get("board") or config.get("board_legacy", {})
        api_mode = board.get("api_mode", "local")

        if api_mode == "cloud":
            if not board.get("cloud_key"):
                errors.append("Board cloud_key is required when api_mode is 'cloud'")
        else:
            if not board.get("local_api_key"):
                errors.append("Board local_api_key is required when api_mode is 'local'")
            if not board.get("host"):
                errors.append("Board host is required when api_mode is 'local'")

        # If the legacy board config is empty but any board instance configured
        # via the multi-board settings service has connection credentials, the
        # service can start fine — _build_board_clients() prefers settings.boards
        # over Config when present. Without this, users who set up their board
        # through Settings (rather than the first-run wizard) get stuck in a
        # startup retry loop with the legacy-config validation errors above,
        # even though the UI's /config/validate endpoint considers them
        # configured. (issue #1102)
        #
        # Board credentials live on settings.boards (#1760): the legacy block
        # is never read to build a client, so once any board exists there it
        # must not gate startup either once a board is set up — a board whose
        # output is a plugin (a Pixoo) never fills it, and one misconfigured
        # board is that board's own error (#1813), not the whole service's.
        if errors and (self._has_board_instance() or self._has_configured_board_instance()):
            board_error_prefixes = ("Board cloud_key", "Board local_api_key", "Board host")
            errors = [e for e in errors if not e.startswith(board_error_prefixes)]

        return (len(errors) == 0, errors)

    @staticmethod
    def _has_board_instance() -> bool:
        """Return True if any board in the multi-board settings service is set
        up (:func:`~src.devices.board_is_set_up`): configured, or with
        connection details entered — not the empty placeholder a fresh
        install seeds."""
        try:
            from .devices import board_is_set_up
            from .settings.service import get_settings_service

            boards = get_settings_service().get_board_settings().boards or []
        except Exception:
            return False
        return any(board_is_set_up(board) for board in boards)

    @staticmethod
    def _has_configured_board_instance() -> bool:
        """Return True if any board in the multi-board settings service has connection creds."""
        try:
            from .devices import BoardInstance
            from .settings.service import get_settings_service

            board_settings = get_settings_service().get_board_settings()
        except Exception:
            return False

        for board_dict in board_settings.boards or []:
            try:
                instance = BoardInstance.from_dict(board_dict)
            except Exception:
                continue
            if instance.is_connection_configured:
                return True
        return False

    @staticmethod
    def _needs_utc_migration(start_time: Any, end_time: Any) -> bool:
        """True when a window pair is still in the legacy local "HH:MM" format.

        Old format: "20:00" (5 chars). New format: "20:00+00:00" (11 chars).
        """
        return (
            isinstance(start_time, str)
            and isinstance(end_time, str)
            and len(start_time) == 5
            and ":" in start_time
            and len(end_time) == 5
            and ":" in end_time
        )

    def migrate_silence_schedule_to_utc(self) -> bool:
        """Migrate silence_schedule times from old HH:MM format to UTC ISO format.

        This method detects if a silence window is using the old local time format
        (e.g., "20:00") and converts it to the new UTC ISO format (e.g., "04:00+00:00").

        Held under ``_file_lock`` — the lock that guards config data — for the
        whole read-modify-write.  It previously took the class-level ``_lock``,
        which only guards singleton construction: that both left the migration's
        read racing other config writers and stalled every thread calling
        ``ConfigManager()`` for the duration of the disk I/O (#1746).

        Deferred rather than version-keyed like the ``MIGRATIONS`` list: it
        needs ``get_time_service()``, whose construction resolves
        ``Config.GENERAL_TIMEZONE`` and so re-enters ``ConfigManager`` — it
        cannot run inside ``ConfigManager.__init__``.

        The 5-char heuristic is applied **per window** — to the install-wide
        default and to every ``by_board`` entry independently (issue #1788).
        Applying it once for the whole feature would strand every per-board
        window in local time as soon as the global one had been migrated.

        Idempotent: a window already in UTC ISO format is left untouched.

        Returns:
            True if any window was migrated, False if no migration was needed.
        """
        with self._file_lock:
            silence_config = self.get_feature("silence_schedule")
            by_board = silence_config.get("by_board")
            if not isinstance(by_board, dict):
                by_board = {}

            global_needs = self._needs_utc_migration(
                silence_config.get("start_time", ""), silence_config.get("end_time", "")
            )
            board_needs = [
                board_id
                for board_id, entry in by_board.items()
                if isinstance(entry, dict)
                and self._needs_utc_migration(entry.get("start_time", ""), entry.get("end_time", ""))
            ]

            if not global_needs and not board_needs:
                logger.debug("Silence schedule already in UTC format, no migration needed")
                return False

            # Get timezone for conversion (try general.timezone first, then datetime.timezone)
            general_config = self.get_general()
            timezone = general_config.get("timezone")

            if not timezone:
                # Fall back to the legacy date_time feature timezone, read raw
                # from whatever is still stored in an old config file. This is
                # an upgrade path: the features.* blocks are retired (#1761)
                # but a pre-migration install may still carry the value.
                legacy_datetime = self._config.get("features", {}).get("date_time") or {}
                timezone = legacy_datetime.get("timezone", "America/Los_Angeles")

            logger.info(f"Migrating silence schedule from local time to UTC using timezone: {timezone}")

            time_service = get_time_service()

            if global_needs:
                start_time = silence_config["start_time"]
                end_time = silence_config["end_time"]
                silence_config["start_time"] = time_service.local_to_utc_iso(start_time, timezone)
                silence_config["end_time"] = time_service.local_to_utc_iso(end_time, timezone)
                logger.info(
                    "Migrating install-wide silence window: %s → %s, %s → %s",
                    start_time,
                    silence_config["start_time"],
                    end_time,
                    silence_config["end_time"],
                )

            for board_id in board_needs:
                entry = by_board[board_id]
                entry["start_time"] = time_service.local_to_utc_iso(entry["start_time"], timezone)
                entry["end_time"] = time_service.local_to_utc_iso(entry["end_time"], timezone)
            if board_needs:
                silence_config["by_board"] = by_board
                logger.info("Migrated %d per-board silence window(s) to UTC", len(board_needs))

            success = self.set_feature("silence_schedule", silence_config)

            if success:
                logger.info("Successfully migrated silence schedule to UTC")
            else:
                logger.error("Failed to save migrated silence schedule")

            return success

    def set_silence_schedule_for_board(self, board_id: str, values: dict[str, Any]) -> bool:
        """Write one board's silence-schedule override (issue #1788).

        Only ``features.silence_schedule.by_board[board_id]`` is touched — the
        install-wide default (the top-level keys) is left alone so other boards
        keep resolving to it.

        Args:
            board_id: Board whose override to write.
            values: Full or partial dict of the seven silence keys.

        Returns:
            True if the write was persisted.
        """
        with self._file_lock:
            features = self._config.setdefault("features", {})
            silence = features.setdefault(
                "silence_schedule", self._deep_copy(DEFAULT_CONFIG["features"]["silence_schedule"])
            )
            by_board = silence.get("by_board")
            if not isinstance(by_board, dict):
                by_board = {}
            entry = dict(by_board.get(board_id) or {}) if isinstance(by_board.get(board_id), dict) else {}
            entry.update({k: v for k, v in values.items() if k in SILENCE_SCHEDULE_KEYS})
            by_board[board_id] = entry
            silence["by_board"] = by_board
            # The file is per-board from this save on. Keep the on-disk
            # snapshot in step (as prune does), or the deferred
            # migrate_silence_schedule_to_per_board guard still sees a
            # pre-#1788 file and, at the first enabled silence check, replaces
            # every board's window with the install-wide one. On a fresh
            # install that wiped the first quiet hours anyone set.
            self._raw_features.setdefault("silence_schedule", {})["by_board"] = self._deep_copy(by_board)
            self._save_internal()
        logger.info("Silence schedule for board %s updated", board_id)
        return True

    def prune_silence_schedule_for_board(self, board_id: str) -> bool:
        """Drop one board's silence-schedule override (issue #1788 review).

        Used in two places:

        * ``SettingsService.remove_board`` — a removed board must not leave an
          orphan entry behind. Harmless on its own (``resolve_silence_schedule``
          falls back cleanly for an unknown id) but the orphans accumulate.
        * The install-wide write path — see
          ``PUT /settings/silence-schedule``. A single-board install has no
          meaningful distinction between "the install default" and "this
          board", so a lingering override there can only shadow the value the
          user just saved.

        Returns:
            True if an entry was removed (and the config resaved).
        """
        with self._file_lock:
            silence = self._config.get("features", {}).get("silence_schedule")
            if not isinstance(silence, dict):
                return False
            by_board = silence.get("by_board")
            if not isinstance(by_board, dict) or board_id not in by_board:
                return False
            by_board.pop(board_id)
            # Stamp the on-disk snapshot as per-board (as the migration and
            # set_silence_schedule_for_board do), even if it was empty, so the
            # deferred migration guard can never re-seed and clobber the
            # remaining boards' windows, whatever order things run in.
            self._raw_features.setdefault("silence_schedule", {})["by_board"] = self._deep_copy(by_board)
            self._save_internal()
        logger.info("Pruned silence schedule override for board %s", board_id)
        return True

    def migrate_silence_schedule_to_per_board(self) -> int:
        """Seed per-board silence overrides from the install-wide values (issue #1788).

        Before #1788 the silence schedule was a single global window. On the
        first boot after upgrading, every configured board is given an explicit
        copy of it so nothing changes behaviourally.

        ``config.json`` now HAS an integer schema_version runner
        (``MIGRATIONS`` / ``_run_schema_migrations``), but this migration
        cannot use it: it needs the configured board ids, which come from the
        settings service, which reaches back into ``ConfigManager`` — see the
        deadlock note below. It therefore runs deferred (once per process,
        from ``src.config``) and keeps a structural guard: ``self._raw_features``
        — the features section as it existed **on disk before** the defaults
        merge (which would otherwise supply an empty ``by_board`` and make
        every install look migrated). A ``by_board`` key in the stored file
        means this install has already been migrated. That cannot double-apply, and it also means a user who
        deliberately deletes a board's override does not get it silently
        re-seeded on the next boot (the resolution rule already falls back to
        the install-wide values for them).

        Returns:
            Number of boards seeded (0 when nothing needed migrating).
        """
        # Resolve the board list BEFORE taking the file lock. ``_file_lock`` is
        # a plain (non-reentrant) ``threading.Lock`` and
        # ``get_settings_service()`` constructs a ``SettingsService`` whose
        # ``__init__`` reads ``FB_TRANSITION_STRATEGY`` ->
        # ``Config._get_board()`` -> ``ConfigManager.get_board()``, which takes
        # that same lock. Calling it from inside the ``with`` block deadlocks
        # the whole process: the lock is never released, so every config read
        # blocks forever with no exception and no timeout. Every production
        # caller happens to warm the settings service first, which is the only
        # reason this was latent rather than a hang on boot.
        board_ids = self._configured_board_ids()

        with self._file_lock:
            stored = self._raw_features.get("silence_schedule")
            if isinstance(stored, dict) and isinstance(stored.get("by_board"), dict):
                logger.debug("Silence schedule already per-board, no migration needed")
                return 0

            features = self._config.setdefault("features", {})
            silence = features.setdefault(
                "silence_schedule", self._deep_copy(DEFAULT_CONFIG["features"]["silence_schedule"])
            )
            legacy = {k: silence[k] for k in SILENCE_SCHEDULE_KEYS if k in silence}
            silence["by_board"] = {board_id: dict(legacy) for board_id in board_ids}
            # Mark the stored snapshot as migrated too, so a second call in the
            # same process short-circuits without re-reading the file.
            self._raw_features.setdefault("silence_schedule", {})["by_board"] = self._deep_copy(silence["by_board"])
            self._save_internal()

        if board_ids:
            logger.info(
                "Migrated silence schedule to per-board: seeded %d board(s) from the install-wide window",
                len(board_ids),
            )
        else:
            logger.info("Migrated silence schedule to per-board: seeded 0 board(s) (none configured)")
        return len(board_ids)

    @staticmethod
    def _configured_board_ids() -> list[str]:
        """Board ids from the multi-board settings service (empty on any failure)."""
        try:
            from .settings.service import get_settings_service

            boards = get_settings_service().get_board_settings().boards or []
        except Exception:  # pragma: no cover - defensive: never break boot
            logger.warning("Could not read board settings for silence migration", exc_info=True)
            return []
        return [str(b["id"]) for b in boards if isinstance(b, dict) and b.get("id")]

    # ==================== Plugin Configuration Methods ====================

    @staticmethod
    def _plugin_env_overrides(plugin_id: str) -> dict[str, Any]:
        """Current env-var overrides for one plugin (issue #1761).

        Computed from ``os.environ`` on every call so that unsetting a
        variable immediately reverts reads to the stored value. Named
        instances (``weather:sf``) never receive overrides: the env vars are
        named for the base plugin, and inheriting them would clobber the
        very settings that distinguish an instance (#1864 review).
        """
        if ":" in plugin_id:
            return {}
        overrides: dict[str, Any] = {}
        for env_var, (target_id, key, parse) in ENV_PLUGIN_OVERRIDES.items():
            if target_id != plugin_id:
                continue
            raw = os.getenv(env_var, "").strip()
            if not raw:
                continue
            if ConfigManager._is_placeholder(raw):
                logger.debug(f"Ignoring placeholder value for {env_var}")
                continue
            if _is_shipped_example_value(env_var, raw, parse):
                _log_once(
                    ("example", env_var, raw),
                    logging.INFO,
                    "Ignoring %s: it is the sample value from env.example, not a setting. "
                    "Remove it from .env, or set the value in the UI.",
                    env_var,
                )
                continue
            try:
                overrides[key] = parse(raw)
            except (ValueError, json.JSONDecodeError):
                logger.warning(f"Invalid {env_var} value: {raw!r} — ignoring override")
        return overrides

    @staticmethod
    def _apply_plugin_env_overlay(plugin_id: str, config: dict[str, Any]) -> None:
        """Layer the env overlay onto *config* in place, warning on overrides.

        A variable that replaces a different value saved in the UI is the
        #2108 trap — the UI shows one value while the plugin runs on another
        — so it is logged as a WARNING, once per variable and saved value
        (this runs on every read). Only names are logged, never values: the
        key may be a secret.
        """
        overrides = ConfigManager._plugin_env_overrides(plugin_id)
        for key, value in overrides.items():
            if key not in config or config[key] == value:
                continue
            env_var = next(
                var
                for var, (target, target_key, _p) in ENV_PLUGIN_OVERRIDES.items()
                if target == plugin_id and target_key == key
            )
            saved = json.dumps(config[key], sort_keys=True, default=str)
            _log_once(
                ("override", env_var, os.getenv(env_var, ""), saved),
                logging.WARNING,
                "%s is set in the environment and overrides the '%s' setting saved for plugin '%s'. "
                "The saved value is ignored while the variable is set; remove it from .env and "
                "recreate the container to use the value from the UI.",
                env_var,
                key,
                plugin_id,
            )
        config.update(overrides)

    @staticmethod
    def get_plugin_env_overrides(plugin_id: str) -> dict[str, Any]:
        """Public read of the current env-var overlay for one plugin.

        For callers seeding LIVE plugin config objects (the plugin registry)
        or reporting which keys are env-controlled (the API's
        ``env_overridden_keys``). Never persist the result.
        """
        return ConfigManager._plugin_env_overrides(plugin_id)

    def get_plugin_config(self, plugin_id: str, include_env_overrides: bool = True) -> dict[str, Any] | None:
        """Get configuration for a specific plugin.

        Environment-variable overrides (:data:`ENV_PLUGIN_OVERRIDES`) are
        layered on top of the stored values at read time — they are never
        persisted, and disappear as soon as the variable is unset. Callers
        on a read-merge-write path (un-masking "***" against stored config,
        or persisting a merged config) must pass
        ``include_env_overrides=False`` so an env secret can never leak
        into ``config.json``.

        Args:
            plugin_id: Plugin identifier (e.g., 'weather', 'stocks').
            include_env_overrides: Layer current env-var overrides over the
                stored values (default True — what plugins should run with).

        Returns:
            Plugin configuration dict or None if not found.
        """
        with self._file_lock:
            plugins = self._config.get("plugins", {})
            if plugin_id not in plugins:
                return None
            config = self._deep_copy(plugins[plugin_id])
        if include_env_overrides:
            self._apply_plugin_env_overlay(plugin_id, config)
        return config

    def _restore_plugin_config(
        self, incoming: dict[str, Any], stored: dict[str, Any], schema: dict[str, Any] | None
    ) -> dict[str, Any]:
        """Restore masked settings before persistence; refuse unresolved placeholders."""
        restored = unmask_sensitive_values(incoming, stored, schema)
        if has_masked_placeholder(restored, schema):
            raise ValueError("Cannot save unresolved masked plugin settings; re-enter the affected values.")
        return restored

    def set_plugin_config(self, plugin_id: str, config: dict[str, Any]) -> bool:
        """Set configuration for a specific plugin.

        Args:
            plugin_id: Plugin identifier.
            config: Full plugin configuration (replaces existing).

        Returns:
            True if successful.
        """
        from src.plugins.registry import get_plugin_settings_schema

        # Registry operations can hold its lock while calling into config.
        # Resolve the schema before taking the file lock to preserve that order.
        schema = get_plugin_settings_schema(plugin_id)
        with self._file_lock:
            # Stage on a copy so a failed save leaves live config untouched.
            # Restore masked sensitive fields from what is stored, and refuse
            # unresolved placeholders, before staging anything.
            candidate = self._deep_copy(self._config)
            plugins = candidate.setdefault("plugins", {})
            existing = plugins.get(plugin_id, {})
            plugins[plugin_id] = self._restore_plugin_config(config, existing, schema)
            self._save_internal(candidate)

        logger.info(f"Plugin '{plugin_id}' configuration updated")
        return True

    def update_plugin_config(self, plugin_id: str, updates: dict[str, Any]) -> bool:
        """Update specific fields in a plugin's configuration.

        Args:
            plugin_id: Plugin identifier.
            updates: Partial configuration to merge.

        Returns:
            True if successful.
        """
        from src.plugins.registry import get_plugin_settings_schema

        # Registry operations can hold its lock while calling into config.
        # Resolve the schema before taking the file lock to preserve that order.
        schema = get_plugin_settings_schema(plugin_id)
        with self._file_lock:
            candidate = self._deep_copy(self._config)
            plugins = candidate.setdefault("plugins", {})

            # Merge updates, restoring masked sensitive fields from what is
            # already stored. Shares unmask_sensitive_values with
            # set_plugin_config: a flat top-level check here would go on
            # persisting "***" over secrets nested in dicts and lists, which is
            # exactly the drift that produced #1743. Restore before merging so
            # an unresolved placeholder raises with nothing staged or saved.
            existing = plugins.setdefault(plugin_id, {})
            existing.update(self._restore_plugin_config(updates, existing, schema))

            self._save_internal(candidate)

        logger.debug(f"Plugin '{plugin_id}' configuration updated")
        return True

    def is_plugin_enabled(self, plugin_id: str) -> bool:
        """Check if a plugin is enabled.

        Args:
            plugin_id: Plugin identifier.

        Returns:
            True if plugin is enabled, False otherwise.
        """
        config = self.get_plugin_config(plugin_id)
        if config:
            return config.get("enabled", False)
        return False

    def enable_plugin(self, plugin_id: str) -> bool:
        """Enable a plugin.

        Args:
            plugin_id: Plugin identifier.

        Returns:
            True if successful.
        """
        return self.update_plugin_config(plugin_id, {"enabled": True})

    def disable_plugin(self, plugin_id: str) -> bool:
        """Disable a plugin.

        Args:
            plugin_id: Plugin identifier.

        Returns:
            True if successful.
        """
        return self.update_plugin_config(plugin_id, {"enabled": False})

    def get_all_plugin_configs(self, include_env_overrides: bool = True) -> dict[str, dict[str, Any]]:
        """Get all plugin configurations.

        Environment-variable overrides are layered over each stored entry at
        read time (see :meth:`get_plugin_config`); the overlay never adds
        entries for plugins that have no stored config.

        Args:
            include_env_overrides: Layer current env-var overrides over the
                stored values (default True).

        Returns:
            Dict mapping plugin_id to configuration.
        """
        with self._file_lock:
            configs = self._deep_copy(self._config.get("plugins", {}))
        if include_env_overrides:
            for plugin_id, config in configs.items():
                if isinstance(config, dict):
                    self._apply_plugin_env_overlay(plugin_id, config)
        return configs

    def get_all_plugin_configs_masked(self) -> dict[str, dict[str, Any]]:
        """Get all plugin configurations with sensitive fields masked.

        Returns:
            Dict mapping plugin_id to masked configuration.
        """
        configs = self.get_all_plugin_configs()
        return {key: self.mask_plugin_config(key, config) for key, config in configs.items()}

    def prepare_plugin_instance_config(self, plugin_id: str) -> dict[str, Any] | None:
        """Commit an instance's presence and clear its removal marker together.

        Return its previous config for live adoption (None when absent).
        Absent or empty configs receive the fresh disabled default.
        Existing saved settings are preserved, including when the plugin is
        temporarily missing from the live registry.
        """
        with self._file_lock:
            candidate = self._deep_copy(self._config)
            plugins = candidate.setdefault("plugins", {})
            stored = self._deep_copy(plugins.get(plugin_id))
            if not stored:
                plugins[plugin_id] = {"enabled": False}
            removed = candidate.get("removed_plugins")
            if isinstance(removed, list):
                prefix = f"{plugin_id}:"
                kept = [
                    pid
                    for pid in removed
                    if isinstance(pid, str) and pid and pid != plugin_id and not pid.startswith(prefix)
                ]
                if kept:
                    candidate["removed_plugins"] = kept
                else:
                    candidate.pop("removed_plugins", None)
            if candidate != self._config:
                self._save_internal(candidate)
            return stored

    def delete_plugin_config(self, plugin_id: str) -> bool:
        """Delete configuration for a specific plugin.

        Removes the plugin entry from the plugins section and saves.

        Args:
            plugin_id: Plugin identifier (e.g., 'weather:sf').

        Returns:
            True if an entry was removed, False if not found.
        """
        with self._file_lock:
            plugins = self._config.get("plugins", {})
            if plugin_id not in plugins:
                logger.debug(f"No config entry to delete for plugin '{plugin_id}'")
                return False
            del plugins[plugin_id]
            self._save_internal()

        logger.info(f"Plugin '{plugin_id}' configuration deleted")
        return True

    def delete_plugin_instance_config(self, plugin_id: str) -> None:
        """Atomically remove an instance's config and record deliberate removal.

        Publish neither half in memory until the combined file commits, so a
        rejected delete remains retryable and cannot leak into another save.
        """
        with self._file_lock:
            candidate = self._deep_copy(self._config)
            candidate.get("plugins", {}).pop(plugin_id, None)
            removed = candidate.get("removed_plugins")
            removed = [pid for pid in removed if isinstance(pid, str) and pid] if isinstance(removed, list) else []
            candidate["removed_plugins"] = sorted({*removed, plugin_id})
            self._save_internal(candidate)

    def uninstall_plugin_config(self, plugin_id: str) -> list[str]:
        """Commit base/instance config removal and its tombstone together.

        Caller stages code removal before this write and retires live objects
        only after it returns. Failed writes publish neither partial config
        deletion nor the removal marker, and do not bump the generation.
        """
        if not isinstance(plugin_id, str) or not plugin_id:
            raise ValueError("plugin_id must be a nonempty string")
        with self._file_lock:
            candidate = self._deep_copy(self._config)
            plugins = candidate.get("plugins", {})
            prefix = f"{plugin_id}:"
            purged = [key for key in plugins if key == plugin_id or key.startswith(prefix)]
            candidate["plugins"] = {
                key: value for key, value in plugins.items() if key != plugin_id and not key.startswith(prefix)
            }
            removed = candidate.get("removed_plugins")
            removed = [pid for pid in removed if isinstance(pid, str) and pid] if isinstance(removed, list) else []
            candidate["removed_plugins"] = sorted({*removed, plugin_id})
            self._save_internal(candidate)
            return purged

    def get_enabled_plugins(self) -> list[str]:
        """Get list of enabled plugin IDs.

        Returns:
            List of plugin IDs that are enabled.
        """
        enabled = []
        for plugin_id, config in self.get_all_plugin_configs().items():
            if config.get("enabled", False):
                enabled.append(plugin_id)
        return enabled

    # ── plugin-migration bookkeeping (issue #937) ─────────────────────────────
    #
    # The v2→v3 migration that auto-installs orphaned external plugins must run
    # exactly once per install. Without this flag every boot would treat a
    # user-uninstalled plugin as orphaned and silently re-clone it, producing
    # the "sticky plugin" bug reported in #937.

    def is_v2_plugin_migration_done(self) -> bool:
        """Return True once the v2→v3 plugin migration has run on this install."""
        with self._file_lock:
            return bool(self._config.get("plugin_migrations", {}).get("v2_completed", False))

    def mark_v2_plugin_migration_done(self) -> None:
        """Persist that the v2→v3 plugin migration has run, so it does not run
        again on subsequent boots."""
        with self._file_lock:
            migrations = self._config.setdefault("plugin_migrations", {})
            if migrations.get("v2_completed") is True:
                return
            migrations["v2_completed"] = True
            self._save_internal()
        logger.info("v2 plugin migration marked as complete")

    # ── per-plugin retry list (issue #948) ────────────────────────────────────
    #
    # If the v2→v3 auto-install fails for a specific plugin (e.g. transient
    # network during the git clone), we record its id here. On the next boot
    # the migration retries JUST those ids — provided the user still has a
    # matching stored config. This keeps the #937 "don't resurrect deliberately
    # uninstalled plugins" invariant intact while letting a flaky first boot
    # recover instead of permanently stranding the user.

    def get_v2_plugin_failed_installs(self) -> list[str]:
        """Return the list of plugin ids that failed to install on a previous
        v2→v3 migration run."""
        with self._file_lock:
            raw = self._config.get("plugin_migrations", {}).get("v2_failed_installs")
            if not isinstance(raw, list):
                return []
            # Defensive filter: only return non-empty string ids.
            return [pid for pid in raw if isinstance(pid, str) and pid]

    def set_v2_plugin_failed_installs(self, plugin_ids: list[str]) -> None:
        """Persist the list of plugin ids that should be retried on the next boot.

        Passing an empty list clears the retry queue.
        """
        with self._file_lock:
            migrations = self._config.setdefault("plugin_migrations", {})
            current = migrations.get("v2_failed_installs") or []
            normalized = sorted({pid for pid in plugin_ids if isinstance(pid, str) and pid})
            if current == normalized:
                return
            if normalized:
                migrations["v2_failed_installs"] = normalized
            else:
                migrations.pop("v2_failed_installs", None)
            self._save_internal()
        if normalized:
            logger.info("v2 plugin migration: queued %d id(s) for retry: %s", len(normalized), normalized)
        else:
            logger.info("v2 plugin migration: retry queue cleared")

    def clear_v2_plugin_failed_installs(self) -> None:
        """Drop any persisted retry queue. Equivalent to ``set_v2_plugin_failed_installs([])``."""
        self.set_v2_plugin_failed_installs([])

    # ── deliberate-removal tombstones (issue #1394) ───────────────────────────
    #
    # When the user uninstalls a plugin (or deletes a named instance) we record
    # its id in a persistent top-level ``removed_plugins`` list. The post-upgrade
    # auto-restore and the v2→v3 reconcile consult this list so a pre-update
    # snapshot or an orphaned config entry can never resurrect something the
    # user deliberately removed. The tombstone is cleared when the user
    # explicitly reinstalls the plugin (or re-creates the instance).
    #
    # Compound instance keys use the ``base:label`` form (see
    # ``src.plugins.registry.INSTANCE_SEPARATOR``); a base-plugin tombstone
    # covers all of its instances.

    def get_removed_plugins(self) -> list[str]:
        """Return the list of deliberately removed plugin ids (tombstones)."""
        with self._file_lock:
            raw = self._config.get("removed_plugins")
            if not isinstance(raw, list):
                return []
            return [pid for pid in raw if isinstance(pid, str) and pid]

    def is_plugin_removed(self, plugin_id: str) -> bool:
        """Return True when *plugin_id* — or, for an instance key like
        ``weather:sf``, its base plugin — was deliberately removed."""
        removed = set(self.get_removed_plugins())
        if plugin_id in removed:
            return True
        base = plugin_id.split(":", 1)[0]
        return base != plugin_id and base in removed

    def mark_plugin_removed(self, plugin_id: str) -> None:
        """Persist a deliberate-removal tombstone for *plugin_id*."""
        if not isinstance(plugin_id, str) or not plugin_id:
            return
        with self._file_lock:
            current = self._config.get("removed_plugins")
            current = [pid for pid in current if isinstance(pid, str) and pid] if isinstance(current, list) else []
            if plugin_id in current:
                return
            self._config["removed_plugins"] = sorted({*current, plugin_id})
            self._save_internal()
        logger.info("Plugin '%s' tombstoned as deliberately removed", plugin_id)

    def clear_plugin_removed(self, plugin_id: str) -> None:
        """Drop the tombstone for *plugin_id*.

        For a base plugin id this also drops tombstones of its named
        instances (``plugin_id:*``), since reinstalling the base is the
        explicit user action that makes those ids installable again.
        """
        with self._file_lock:
            current = self._config.get("removed_plugins")
            if not isinstance(current, list):
                return
            prefix = f"{plugin_id}:"
            kept = [
                pid
                for pid in current
                if isinstance(pid, str) and pid and pid != plugin_id and not pid.startswith(prefix)
            ]
            if kept == current:
                return
            if kept:
                self._config["removed_plugins"] = kept
            else:
                self._config.pop("removed_plugins", None)
            self._save_internal()
        logger.info("Cleared deliberate-removal tombstone for plugin '%s'", plugin_id)

    # ── refused releases (output plugins, plan D8) ────────────────────────────
    #
    # An output plugin's release that failed verification or did not load is
    # rolled back; its commit is recorded here so the hourly update check
    # does not offer it again (src/plugins/update_refusals.py). A top-level
    # ``refused_plugin_updates`` map, absent until something is refused.

    def get_refused_plugin_update(self, plugin_id: str) -> dict[str, str] | None:
        """``{"sha", "reason"}`` of *plugin_id*'s refused release, or ``None``."""
        with self._file_lock:
            raw = self._config.get("refused_plugin_updates")
            entry = raw.get(plugin_id) if isinstance(raw, dict) else None
            if not isinstance(entry, dict) or not isinstance(entry.get("sha"), str) or not entry["sha"]:
                return None
            reason = entry.get("reason")
            return {"sha": entry["sha"], "reason": reason if isinstance(reason, str) else ""}

    def set_refused_plugin_update(self, plugin_id: str, sha: str, reason: str) -> None:
        """Persist that release *sha* of *plugin_id* was refused."""
        with self._file_lock:
            raw = self._config.get("refused_plugin_updates")
            refused = dict(raw) if isinstance(raw, dict) else {}
            entry = {"sha": sha, "reason": reason}
            if refused.get(plugin_id) == entry:
                return
            refused[plugin_id] = entry
            self._config["refused_plugin_updates"] = refused
            self._save_internal()
        logger.info("Plugin '%s': release %s refused and will not be offered again", plugin_id, sha[:12])

    def clear_refused_plugin_update(self, plugin_id: str) -> None:
        """Forget *plugin_id*'s refused release."""
        with self._file_lock:
            raw = self._config.get("refused_plugin_updates")
            if not isinstance(raw, dict) or plugin_id not in raw:
                return
            refused = {k: v for k, v in raw.items() if k != plugin_id}
            if refused:
                self._config["refused_plugin_updates"] = refused
            else:
                self._config.pop("refused_plugin_updates", None)
            self._save_internal()


# Global instance getter
def get_config_manager() -> ConfigManager:
    """Get the singleton ConfigManager instance."""
    return ConfigManager()


def _refresh_mdns_advertisement() -> None:
    """Re-announce the mDNS TXT ``name=`` after a rename (H13 PR 3); never fails a save."""
    try:
        from src.system.mdns import refresh_mdns_advertisement

        refresh_mdns_advertisement()
    except Exception:
        logger.debug("Could not schedule an mDNS TXT refresh", exc_info=True)
