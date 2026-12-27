"""Plugin registry - singleton for managing all loaded plugins.

The PluginRegistry is the central point for:
- Loading and unloading plugins (built-in and external)
- Getting plugin instances by ID
- Managing plugin configurations
- Providing plugin data to other services
- Installing plugins from the registry or arbitrary git URLs
"""

import logging
import re
import threading
import time
from collections.abc import Callable, Collection
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import wait as futures_wait
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Optional

from src.devices import BoardContext
from src.outputs.first_party import is_first_party_output
from src.outputs.seed import install_from_seed

from .base import OptionsRequest, OptionsResult, PluginBase, PluginResult, normalise
from .errors import PluginOperationFailed
from .loader import PluginLoader, retire_plugin_object
from .manifest import PluginManifest, VariableMetadata, color_rule_fields
from .previews import load_preview_seed
from .sources import (
    PluginSource,
    _dir_lock,
    check_plugin_update_available,
    get_external_plugins_dir,
    install_git_plugin,
    install_registry_plugin,
    load_registry,
    remove_external_plugin,
)
from .uninstall import StagedPluginRemoval, committed_trash, sweep_committed_trash, trash_owner

logger = logging.getLogger(__name__)

# Singleton instance
_registry: Optional["PluginRegistry"] = None


# Separator between base plugin ID and instance label in compound keys.
# Example: "weather:sf" means plugin_id="weather", instance_label="sf".
INSTANCE_SEPARATOR = ":"

# Valid instance label pattern: alphanumeric, underscores, and hyphens, 1-40 chars.
_INSTANCE_LABEL_RE = re.compile(r"^[a-zA-Z0-9_-]{1,40}$")

# How long build_template_context() waits for the slowest enabled plugin before
# rendering without it. A board that is a little stale beats a board that never
# updates because one data source is wedged.
#
# It MUST stay strictly below the smallest poll interval the settings service
# will accept (``set_polling_interval`` floors at 10s, default 15s), and with
# room to spare. ``build_template_context`` runs on the single service thread,
# which also drives the 1 Hz silence-boundary detector and the
# collection-cadence gate (src/main.py). At 15s this constant EQUALLED the
# default interval, so one slow plugin consumed an entire tick period AND
# delayed silence entry/exit by up to a full 15 seconds — the user-visible
# half. At 5s the worst case is a fifth of that and the tick still finishes
# inside its own period.
#
# A plugin slower than this budget is not lost: its fetch keeps running on its
# pool worker, ``PluginBase`` caches the result when it lands, and the next
# tick serves that cached result from the calling-thread fast path below
# without dispatching anything. It arrives one tick late instead of holding
# the service thread hostage. Serving it also CLEARS its timeout streak, so a
# merely slow data source is never mistaken for a wedged one.
#
# tests/test_plugin_fetch_breaker.py ratchets the relationship so the two
# constants cannot drift back into equality.
CONTEXT_BUILD_TIMEOUT_SECONDS = 5

# One persistent, bounded pool serves every plugin fetch (issue #1751). The
# previous design built a fresh ThreadPoolExecutor per render and abandoned it
# with shutdown(wait=False), which leaked one live thread per tick for every
# hung plugin. With a shared pool a wedged fetch OCCUPIES a worker until it
# returns (bounded occupancy) instead of leaking a thread (unbounded growth).
# The pool is module-level and independent of registry instances so tests
# that reset the registry singleton never accumulate pools.
PLUGIN_FETCH_MAX_WORKERS = 8

# Per-plugin fetch circuit breaker (issue #1884).
#
# The bounded pool above cannot leak threads, but it introduced a new failure
# mode the audit measured: once PLUGIN_FETCH_MAX_WORKERS *distinct* referenced
# plugins wedge, every worker is occupied forever and healthy plugins are
# starved off the board permanently (8 wedged + 4 healthy: the healthy four
# went from being served every tick to 4 fetches total and absent from the
# final context). No API can kill a thread stuck in plugin code, so bounding
# occupancy alone cannot be the whole answer.
#
# The breaker: a fetch that actually STARTED and is still running when the
# context-build timeout expires records one consecutive timeout against its
# plugin. After PLUGIN_FETCH_BREAKER_THRESHOLD of them the plugin is
# quarantined for PLUGIN_FETCH_BREAKER_COOLDOWN_SECONDS — neither submitted
# nor waited on. That has two effects: the plugin stops consuming pool
# workers, and every render stops paying CONTEXT_BUILD_TIMEOUT_SECONDS (15s
# in production) for a data source that is never going to answer.
#
# A fetch that never STARTED is not counted: it is a symptom of saturation
# caused by other plugins, and penalising it would quarantine exactly the
# healthy plugins the breaker exists to protect.
PLUGIN_FETCH_BREAKER_THRESHOLD = 3
PLUGIN_FETCH_BREAKER_COOLDOWN_SECONDS = 300.0

# How long a failed auto-discovery fetch is remembered before the next
# variable listing tries again. Caching the failure keeps every picker load
# from paying a dead upstream's timeout; expiring it means a data source
# that was down when FiestaBoard started still gets its variables listed.
DISCOVERY_RETRY_SECONDS = 60.0

# Reserved capacity, the other half of #1884. Quarantining a plugin stops the
# *next* fetch; the one already running keeps its worker until the plugin
# returns, which for a truly wedged data source is never. Those workers are
# written off, and once half the pool has been written off the shared pool is
# rotated: a fresh pool takes over and the old one keeps its stuck threads
# until the process exits. So healthy plugins always have at least
# PLUGIN_FETCH_MAX_WORKERS - PLUGIN_FETCH_LOST_WORKER_LIMIT workers available,
# no matter how many data sources are wedged.
#
# Total stuck threads stay bounded: the in-flight dedupe holds each plugin to
# one fetch per board key, and the breaker stops resubmitting it, so the
# ceiling is the number of distinct wedged (plugin, board) pairs — never a
# per-tick growth rate, which is what #1751 was about.
PLUGIN_FETCH_LOST_WORKER_LIMIT = PLUGIN_FETCH_MAX_WORKERS // 2

_fetch_executor: ThreadPoolExecutor | None = None
_fetch_executor_lock = threading.Lock()
_fetch_workers_lost = 0


def _get_fetch_executor() -> ThreadPoolExecutor:
    """Lazily create (once) the shared plugin-fetch pool."""
    global _fetch_executor
    with _fetch_executor_lock:
        if _fetch_executor is None:
            _fetch_executor = ThreadPoolExecutor(
                max_workers=PLUGIN_FETCH_MAX_WORKERS, thread_name_prefix="plugin-fetch"
            )
        return _fetch_executor


def _write_off_fetch_workers(count: int) -> None:
    """Account *count* pool workers as permanently lost to wedged fetches.

    Rotates the shared pool once the written-off total reaches
    PLUGIN_FETCH_LOST_WORKER_LIMIT. The count is applied in one batch (not one
    call per worker) so a tick that quarantines eight plugins rotates once,
    rather than rotating and then immediately discarding the fresh pool.

    ``wait=False`` and no ``cancel_futures``: nothing is queued on the retired
    pool — build_template_context cancels every future that had not started
    before it gave up — so only genuinely running (wedged) fetches are left
    behind, and they die with the process.
    """
    global _fetch_executor, _fetch_workers_lost
    if count <= 0:
        return
    with _fetch_executor_lock:
        _fetch_workers_lost += count
        if _fetch_workers_lost < PLUGIN_FETCH_LOST_WORKER_LIMIT:
            return
        logger.warning(
            "plugin-fetch pool rotated: %d of %d workers are permanently occupied by wedged "
            "plugin fetches; a fresh pool restores capacity for healthy plugins",
            _fetch_workers_lost,
            PLUGIN_FETCH_MAX_WORKERS,
        )
        retired = _fetch_executor
        _fetch_executor = None
        _fetch_workers_lost = 0
    if retired is not None:
        retired.shutdown(wait=False)


def shutdown_plugin_fetch_executor() -> None:
    """Shut down the shared plugin-fetch pool (process teardown only).

    Safe to call repeatedly; a later fetch lazily creates a fresh pool.
    ``wait=False`` so a wedged plugin cannot stall shutdown; its worker
    thread dies with the process.
    """
    global _fetch_executor, _fetch_workers_lost
    with _fetch_executor_lock:
        if _fetch_executor is not None:
            _fetch_executor.shutdown(wait=False, cancel_futures=True)
            _fetch_executor = None
        _fetch_workers_lost = 0


def _config_in_use(plugin_id: str, stored_configs: dict[str, dict[str, Any]]) -> bool:
    """Return True when a stored config, or any of its instance configs
    (``weather:sf``), has ``enabled: true``."""
    if stored_configs.get(plugin_id, {}).get("enabled", False):
        return True
    prefix = f"{plugin_id}{INSTANCE_SEPARATOR}"
    return any(key.startswith(prefix) and cfg.get("enabled", False) for key, cfg in stored_configs.items())


def _saved_boards() -> list[dict[str, Any]]:
    """The saved boards (raw dicts) from the settings service."""
    from src.settings.service import get_settings_service

    return [b for b in (get_settings_service().get_board_settings().boards or []) if isinstance(b, dict)]


def boards_using_output(output_id: str) -> list[str]:
    """Names of the saved boards whose output is *output_id* (empty when none).

    Raises whatever reading the saved boards raises: a caller guarding a
    removal must fail closed, not treat "unknown" as "unused".
    """
    from src.outputs.registry import resolve_output_id

    return [str(b.get("name") or b.get("id") or "?") for b in _saved_boards() if resolve_output_id(b) == output_id]


def _first_party_refusal(plugin_id: str, verb: str) -> str:
    """Why first-party output *plugin_id* cannot be *verb* (plan D8)."""
    return f"'{plugin_id}' comes with FiestaBoard: it can be updated from the Integrations page, but not {verb}."


class PluginRegistry:
    """Central registry for all loaded plugins.

    The registry manages:
    - Plugin loading via PluginLoader
    - Plugin enable/disable state
    - Plugin configuration
    - Aggregated variable schemas for templates
    - Periodic update availability checking for external plugins
    """

    def __init__(self, plugins_dir: Path | None = None):
        """Initialize the registry.

        Args:
            plugins_dir: Path to plugins directory
        """
        # One re-entrant lock guards every mutable dict on the registry AND
        # the loader's internal state (the loader is handed the same lock, so
        # a registry->loader call chain re-enters one lock instead of having
        # to order two).  Install/update endpoints run on worker threads since
        # #1809, so these dicts mutate concurrently with request handlers that
        # iterate them (#1828).  Iterating callers snapshot under the lock and
        # iterate the snapshot. Git, plugin ``get_data`` and context-build
        # workers run outside this lock. Enable/disable and accepted instance
        # config commits hold it across durable writes so a removed target
        # cannot be persisted.
        self._lock = threading.RLock()
        self._loader = PluginLoader(plugins_dir, lock=self._lock)
        self._plugins: dict[str, PluginBase] = {}
        self._manifests: dict[str, PluginManifest] = {}
        self._configs: dict[str, dict[str, Any]] = {}
        self._enabled: dict[str, bool] = {}

        # Cached results from the most recent check_for_updates() call.
        # Maps plugin_id -> bool (True = update available).
        self._update_status: dict[str, bool] = {}

        # Why an upstream commit was *not* offered as an update, for the
        # plugins where that happened.  Maps plugin_id -> reason.  Kept
        # alongside (not inside) _update_status so the boolean shape the API
        # and UI already consume is unchanged.
        self._update_blocked: dict[str, str] = {}

        # Auto-discovery cache: maps plugin_id -> discovered variable names
        self._discovered_vars: dict[str, list[str]] = {}
        # A completed clear must win over discovery already running unlocked.
        self._discovery_tokens: dict[str, object] = {}
        # plugin_id -> time.monotonic() of its last failed discovery fetch
        self._discovery_failed_at: dict[str, float] = {}

        # In-flight fetch registry (issue #1862 review): maps
        # (plugin_id, board key) -> the pending Future for that fetch.
        # While a fetch is pending, later context builds JOIN it within
        # their own wait budget instead of submitting a duplicate, so a
        # wedged plugin occupies at most ONE shared-pool worker per board
        # key instead of one more per tick until the pool starves.
        self._inflight_fetches: dict[tuple, Any] = {}
        self._inflight_lock = threading.Lock()

        # Per-plugin fetch circuit breaker (issue #1884), guarded by
        # _inflight_lock alongside the in-flight registry it works with.
        # _fetch_timeouts counts CONSECUTIVE context-build timeouts on
        # fetches that actually started; _fetch_breaker_until holds the
        # monotonic deadline until which a quarantined plugin is neither
        # submitted nor waited on.
        #
        # Keyed by ``(plugin_id, board_key)`` — the SAME key the in-flight
        # registry above uses, because that is the granularity of the work
        # being measured: one fetch per plugin per board geometry. Keying
        # these by plugin_id alone made the counters cross geometries in both
        # directions. Two wedged geometries charged two timeouts per tick and
        # tripped a threshold-3 breaker in two ticks; and one HEALTHY geometry
        # cleared the streak the wedged one was accumulating, so a plugin
        # wedged on Flagship but fine on Note was never quarantined and every
        # Flagship render kept paying the full context-build timeout forever —
        # exactly the stall the breaker exists to end.
        self._fetch_timeouts: dict[tuple[str, tuple | None], int] = {}
        self._fetch_breaker_until: dict[tuple[str, tuple | None], float] = {}

        # Set once initialize() has loaded the plugin set. Guards against a
        # repeat call rebuilding every live plugin (issue #1753).
        self._initialized = False

        logger.info("PluginRegistry initialized")

    # ── instance key helpers ────────────────────────────────────────────

    @staticmethod
    def make_instance_key(plugin_id: str, instance_label: str) -> str:
        """Build a compound key from a base plugin ID and instance label.

        The label is normalized to lowercase to match how ``create_instance``
        registers it (#774). Callers pass the label the user typed, so without
        this a mixed-case label like ``"Xmas"`` would build ``countdown:Xmas``
        while the registry holds ``countdown:xmas`` — the config would be
        stored under a key nothing reads, and delete would miss entirely.

        Example: ``make_instance_key("weather", "SF")`` → ``"weather:sf"``
        """
        return f"{plugin_id}{INSTANCE_SEPARATOR}{instance_label.lower()}"

    @staticmethod
    def parse_instance_key(key: str) -> tuple[str, str | None]:
        """Split a compound key into (base_plugin_id, instance_label).

        If *key* has no separator the label is ``None`` (default instance).

        Example: ``parse_instance_key("weather:sf")`` → ``("weather", "sf")``
        """
        if INSTANCE_SEPARATOR in key:
            base, label = key.split(INSTANCE_SEPARATOR, 1)
            return base, label
        return key, None

    @staticmethod
    def is_instance_key(key: str) -> bool:
        """Return ``True`` when *key* contains an instance separator."""
        return INSTANCE_SEPARATOR in key

    # ── instance CRUD ───────────────────────────────────────────────────

    def create_instance(
        self, plugin_id: str, instance_label: str, *, before_change: Callable[[], Any] | None = None
    ) -> list[str]:
        """Create a new instance of an existing plugin.

        A new :class:`PluginBase` object of the same class is instantiated
        with the same manifest.  The instance is registered under the
        compound key ``plugin_id:instance_label`` and starts **disabled**
        with an empty configuration.

        Args:
            plugin_id: Base plugin ID (must already be loaded).
            instance_label: Short alphanumeric label for the instance.
                Normalized to lowercase so compound keys match the
                lowercase plugin-id convention used by the template
                engine's case-insensitive variable lookup.
            before_change: Optional persistence step after validation and
                construction, before publishing the instance.

        Returns:
            List of error messages (empty on success).
        """
        # Validate label, then normalize to lowercase.  Plugin IDs are required
        # to be lowercase (see manifest validation); instance labels follow the
        # same rule so that `{{plugin:label.field}}` template references — which
        # are resolved case-insensitively by the engine — match the stored key.
        if not _INSTANCE_LABEL_RE.match(instance_label):
            return [
                f"Invalid instance label '{instance_label}': must be 1-40 "
                "alphanumeric characters, underscores, or hyphens."
            ]
        instance_label = instance_label.lower()

        with self._lock:
            # Base plugin must exist
            if plugin_id not in self._plugins:
                return [f"Plugin not found: {plugin_id}"]

            compound_key = self.make_instance_key(plugin_id, instance_label)

            # Must not already exist
            if compound_key in self._plugins:
                return [f"Instance already exists: {compound_key}"]

            # Create a fresh plugin object
            new_plugin = self._loader.create_instance(plugin_id)
            if new_plugin is None:
                return [f"Failed to create instance of {plugin_id}"]

            if before_change is not None:
                try:
                    before_change()
                except Exception:
                    retire_plugin_object(compound_key, new_plugin, what="uncommitted plugin instance")
                    raise

            # Register under compound key
            base_manifest = self._manifests[plugin_id]
            self._plugins[compound_key] = new_plugin
            self._manifests[compound_key] = base_manifest
            self._enabled[compound_key] = False
            self._configs[compound_key] = {}

        logger.info("Created plugin instance: %s", compound_key)
        return []

    def delete_instance(
        self, plugin_id: str, instance_label: str, *, before_change: Callable[[], Any] | None = None
    ) -> list[str]:
        """Delete a plugin instance.

        Only instances (compound keys) can be deleted; base plugins cannot.

        Args:
            plugin_id: Base plugin ID.
            instance_label: Instance label.
            before_change: Optional persistence step after target acceptance,
                before removing live state. Failure leaves it untouched.

        Returns:
            List of error messages (empty on success).
        """
        compound_key = self.make_instance_key(plugin_id, instance_label)

        with self._lock:
            if compound_key not in self._plugins:
                return [f"Instance not found: {compound_key}"]

            if before_change is not None:
                before_change()

            # State swap under the lock; plugin-authored cleanup() off it.
            instance = self._plugins.pop(compound_key)
            self._manifests.pop(compound_key, None)
            self._enabled.pop(compound_key, None)
            self._configs.pop(compound_key, None)
            self._discovered_vars.pop(compound_key, None)
            self._discovery_failed_at.pop(compound_key, None)

        retire_plugin_object(compound_key, instance, what="removed plugin")

        logger.info("Deleted plugin instance: %s", compound_key)
        return []

    def list_instances(self, plugin_id: str) -> list[dict[str, Any]]:
        """List all instances of a plugin (excluding the base).

        Args:
            plugin_id: Base plugin ID.

        Returns:
            List of instance info dicts with ``label``, ``key``,
            ``enabled``, and ``has_config`` fields.
        """
        instances: list[dict[str, Any]] = []
        prefix = f"{plugin_id}{INSTANCE_SEPARATOR}"

        with self._lock:
            for key in sorted(self._plugins):
                if key.startswith(prefix):
                    label = key[len(prefix) :]
                    instances.append(
                        {
                            "label": label,
                            "key": key,
                            "enabled": self._enabled.get(key, False),
                            "has_config": bool(self._configs.get(key)),
                        }
                    )

        return instances

    @property
    def plugins(self) -> dict[str, PluginBase]:
        """Return all loaded plugins."""
        with self._lock:
            return self._plugins.copy()

    @property
    def enabled_plugins(self) -> dict[str, PluginBase]:
        """Return only enabled plugins."""
        with self._lock:
            items = list(self._plugins.items())
            return {pid: plugin for pid, plugin in items if self._enabled.get(pid, False)}

    def initialize(self, force: bool = False) -> None:
        """Load all discovered plugins.

        This should be called once at startup. It will:
        1. Load all plugin modules from the plugins directory
        2. Read stored configurations from config manager
        3. Enable plugins that have enabled=true in their config

        Repeat calls are a no-op. The registry is a singleton holding *live*
        plugin objects: their data caches, and any thread or connection they
        own, belong to the instance. Re-running the full load would swap in
        cold replacements for every plugin, so one plugin's config save would
        wipe every other plugin's cache (a refetch storm across the whole
        board) and orphan their background resources (issue #1753). Config
        changes reach the affected plugin through ``set_plugin_config`` /
        ``reload_plugin``, which touch that plugin only.

        Args:
            force: Rescan and rebuild the plugin set even when already
                initialized. Only for a genuine reload of what is on disk.
        """
        if self._initialized and not force:
            logger.debug("Plugin registry already initialized - skipping reload (pass force=True to rescan)")
            return

        self._sweep_committed_uninstall_trash()

        # Before discovery, so what it installs loads with everything else.
        self._auto_install_seeded_outputs()

        loaded = self._loader.load_all_plugins()

        # Self-heal directories left orphaned by a plugin rename: an update
        # installs the new-id directory but never removes the old one, which
        # then fails the id/dirname integrity check on every boot and
        # permanently pollutes GET /plugins/errors (issue #1672).
        try:
            self._loader.sweep_renamed_plugin_dirs()
        except Exception:
            logger.exception("Failed to sweep orphaned renamed plugin directories")

        # Try to get stored configs from config manager
        stored_configs: dict[str, dict[str, Any]] = {}
        try:
            from src.config_manager import get_config_manager

            config_manager = get_config_manager()
            # STORED configs, without the env-var overlay: this dict feeds
            # persistence paths (the mixed-case instance-key migration in
            # _restore_instances writes entries back via set_plugin_config),
            # and reading the overlay here wrote env secrets into
            # config.json (#1864 review). The overlay is applied per plugin
            # below, only when seeding the LIVE config objects.
            stored_configs = config_manager.get_all_plugin_configs(include_env_overrides=False)
        except Exception:
            # Not cosmetic: with no stored configs every plugin is marked
            # disabled below and _restore_instances creates no named instances
            # at all, so the whole Integrations page comes up empty. Log it
            # loudly — this is the fingerprint to look for when a user reports
            # that their integrations "turned themselves off".
            logger.exception("Could not load stored plugin configs — all plugins will start disabled")

        with self._lock:
            for plugin_id, plugin in loaded.items():
                manifest = self._loader.get_manifest(plugin_id)
                if manifest:
                    self._plugins[plugin_id] = plugin
                    self._manifests[plugin_id] = manifest

                    # Check if plugin has stored config with enabled=true
                    plugin_config = stored_configs.get(plugin_id, {})
                    is_enabled = plugin_config.get("enabled", False)

                    self._enabled[plugin_id] = is_enabled

                    # Apply stored config to the plugin. LIVE config gets the
                    # env-var overlay (never-persisted read-time overrides,
                    # #1761); stored_configs itself stays env-free because it
                    # also feeds persistence paths.
                    if plugin_config:
                        live_config = self._overlaid(plugin_id, plugin_config)
                        self._configs[plugin_id] = live_config
                        plugin.config = live_config
                        plugin.enabled = is_enabled

                    if is_enabled:
                        logger.info(f"Loaded and enabled plugin: {plugin_id}")
                    else:
                        logger.debug(f"Loaded plugin (disabled): {plugin_id}")

        # Auto-install any plugins that were configured in V2 but are no longer
        # built-in (extracted to external repos in V3).
        self._auto_migrate_v2_plugins(stored_configs)

        # Restore plugin instances from stored configs.
        # Instance configs have compound keys like "weather:sf".
        self._restore_instances(stored_configs)

        with self._lock:
            self._initialized = True
            enabled_count = sum(1 for e in self._enabled.values() if e)
            logger.info(f"Initialized {len(self._plugins)} plugins ({enabled_count} enabled)")

    @staticmethod
    def _sweep_committed_uninstall_trash() -> None:
        """Delete caches of uninstalls that committed but could not clean up.

        Only committed (``.uninstalled-``) caches: a pre-commit
        (``.uninstall-``) cache is ambiguous and stays for inspection. Each
        id's directory fence is taken without waiting; a busy id is skipped and
        swept by its next install or uninstall instead.
        """
        try:
            parent = get_external_plugins_dir()
        except Exception:
            logger.warning("Could not locate external plugins to sweep uninstall caches", exc_info=True)
            return
        for path in committed_trash(parent):
            owner = trash_owner(path)
            if owner is None:
                continue
            lock = _dir_lock(owner)
            if not lock.acquire(blocking=False):
                continue
            try:
                sweep_committed_trash(parent, owner)
            finally:
                lock.release()

    def _auto_install_seeded_outputs(self) -> list[str]:
        """Install from the image's seed every output plugin a board names
        that is not installed (plan D8): offline, no registry, no GitHub.

        Vestaboard and FiestaPanel always get an installed copy, whatever the
        boards name: the copy the Integrations page updates in-app. One older
        than the seed's pin, or from another repository, is replaced by the
        seed's (:func:`src.outputs.seed.install_first_party_outputs`).
        A failure is logged, never raised: the board then reports its output
        as not installed, exactly as without a seed; a first-party output
        then runs from the seed itself.
        """
        external_dirs = list(self._loader._external_dirs)
        if not external_dirs:
            return []
        from src.outputs.seed import install_first_party_outputs, install_seeded_outputs_for_boards

        installed: list[str] = []
        try:
            installed += install_first_party_outputs(external_dir=external_dirs[0], root=self._loader.seed_dir)
        except Exception:
            logger.exception("Could not install the first-party outputs from the seed")
        try:
            boards = _saved_boards()
            installed += install_seeded_outputs_for_boards(
                boards,
                plugin_dirs=[self._loader.plugins_dir, *external_dirs],
                external_dir=external_dirs[0],
                root=self._loader.seed_dir,
            )
        except Exception:
            logger.exception("Could not install seeded output plugins for the saved boards")
        return installed

    @staticmethod
    def _overlaid(plugin_id: str, stored_config: dict[str, Any]) -> dict[str, Any]:
        """Return a copy of *stored_config* with the current env-var overlay.

        Used only when seeding LIVE plugin config objects — never on a dict
        that may be persisted. Returns the stored config unchanged when no
        override applies or the config manager is unavailable.
        """
        try:
            from src.config_manager import ConfigManager

            overrides = ConfigManager.get_plugin_env_overrides(plugin_id)
        except Exception:  # pragma: no cover - defensive
            logger.debug("Could not compute env overlay for '%s'", plugin_id, exc_info=True)
            return stored_config
        if not overrides:
            return stored_config
        live = dict(stored_config)
        live.update(overrides)
        return live

    def _restore_instances(self, stored_configs: dict[str, dict[str, Any]]) -> None:
        """Restore plugin instances from stored configuration.

        Scans *stored_configs* for compound keys (containing the instance
        separator ``:``) and creates the corresponding plugin instances
        with their stored configuration and enabled state.

        Compound keys with a mixed-case instance label (created before
        labels were normalized to lowercase) are migrated to the lowercase
        form on disk so subsequent template renders resolve correctly.
        """
        restored = 0
        for config_key, config in stored_configs.items():
            if not self.is_instance_key(config_key):
                continue

            base_id, label = self.parse_instance_key(config_key)
            if not label:
                continue

            # Base plugin must be loaded for us to create an instance
            if base_id not in self._plugins:
                # The stored config survives, but the instance is invisible in
                # the UI until the base plugin loads again — which reads to the
                # user as "my integrations got disabled".
                logger.error(
                    "Cannot restore instance '%s': base plugin '%s' not loaded — "
                    "its saved configuration is retained but the instance is unavailable",
                    config_key,
                    base_id,
                )
                continue

            normalized_key = self.make_instance_key(base_id, label.lower())

            # Skip if already registered (shouldn't happen, but be safe)
            if normalized_key in self._plugins:
                continue

            errors = self.create_instance(base_id, label)
            if errors:
                logger.warning("Failed to restore instance '%s': %s", config_key, errors)
                continue

            # Apply stored config via the proper pipeline so any future
            # side-effects (e.g. validation hooks) are consistently triggered.
            config_errors = self.apply_stored_config(normalized_key, config)
            if config_errors:
                logger.warning(
                    "Instance '%s' config failed validation on restore: %s — applying raw config to avoid data loss",
                    normalized_key,
                    config_errors,
                )

            # Enable via the proper pipeline so any future side-effects are
            # consistently triggered.
            is_enabled = config.get("enabled", False)
            if is_enabled:
                self.enable_plugin(normalized_key)

            # If the on-disk key was mixed-case, migrate it to lowercase so
            # subsequent restarts don't carry a stale duplicate.
            if config_key != normalized_key:
                try:
                    from src.config_manager import get_config_manager

                    config_manager = get_config_manager()
                    config_manager.set_plugin_config(normalized_key, config)
                    config_manager.delete_plugin_config(config_key)
                    logger.info(
                        "Migrated instance key '%s' -> '%s' (lowercase normalization)",
                        config_key,
                        normalized_key,
                    )
                except Exception:
                    logger.exception(
                        "Failed to migrate instance key '%s' to '%s'",
                        config_key,
                        normalized_key,
                    )

            restored += 1

        if restored:
            logger.info("Restored %d plugin instance(s) from config", restored)

    def _auto_migrate_v2_plugins(self, stored_configs: dict[str, dict[str, Any]]) -> None:
        """Install external plugins that were configured in V2 but are no longer built-in.

        When upgrading from V2 to V3, previously built-in plugins (weather, muni,
        stocks, etc.) are extracted into standalone external repositories.  Users
        who had those plugins configured will have entries in ``config.json`` whose
        plugin code no longer exists on disk.

        This method detects those "orphaned" configs, installs the matching plugin
        from the registry, and restores the stored configuration and enabled state
        — giving users a seamless, zero-data-loss upgrade experience.

        One-shot semantics with bounded retry (issues #937, #948):

        * The migration sets a persisted ``v2_completed`` flag so an
          "orphaned" config is treated as a deliberate uninstall on every
          subsequent boot — not silently re-installed. (Without this the
          next boot would resurrect any plugin the user just deleted.)
        * Per-plugin install failures (e.g. transient network blip while
          cloning from the registry) are recorded in
          ``plugin_migrations.v2_failed_installs``. On the next boot,
          if any of those ids still appear as orphaned stored configs,
          we retry just those — preserving the "stop reinstalling
          deliberately-deleted plugins" invariant while letting a flaky
          first boot recover. Once the list is empty the migration goes
          fully dormant.
        """
        try:
            from src.config_manager import get_config_manager

            cm = get_config_manager()
        except Exception as exc:
            logger.warning("V3 migration: could not access config manager — skipping: %s", exc)
            return

        first_run = not cm.is_v2_plugin_migration_done()
        with self._lock:
            loaded_ids = set(self._plugins.keys())

        if first_run or cm.version_changed_on_load:
            # Full reconcile: (re)install every orphaned config — one that is
            # present in config.json but has no matching plugin code loaded
            # from disk. We do this on the first migration AND on any boot
            # where the app version changed (i.e. an upgrade just happened).
            #
            # On upgrade the persistent ``external_plugins/`` cache can come up
            # empty — a hand-managed compose missing the bind mount, or running
            # ``docker compose`` from a different directory than the original
            # install — while ``config.json`` survives. That leaves every
            # plugin config orphaned. A *deliberate* uninstall deletes the
            # config via ``delete_plugin_config`` (see the
            # ``/plugins/{id}/uninstall`` endpoint), so an orphan on an upgrade
            # boot can only mean lost code to re-fetch from the registry.
            # Skipping it stranded users' integrations permanently — issue
            # #1301, the recurrence ("Redux") of #948. config.json is the
            # source of truth; the cloned plugin code is a cache we refetch.
            orphan_subset: set[str] | None = None
        else:
            # Routine in-process re-init with no version change. ``initialize()``
            # is wired up from several plugin-settings endpoints, so re-running
            # the full scan here would (a) re-fire on every settings change and
            # (b) risk resurrecting a plugin the user just uninstalled if its
            # config delete momentarily lagged — the #937 "sticky plugins"
            # invariant. Only retry plugins that failed to install on a previous
            # attempt and still have a stored config (#948).
            failed = cm.get_v2_plugin_failed_installs()
            if not failed:
                return
            orphan_subset = {pid for pid in failed if pid in stored_configs and pid not in loaded_ids}
            if not orphan_subset:
                # Everything that failed has since been resolved (installed
                # manually, uninstalled deliberately, or otherwise reconciled).
                cm.clear_v2_plugin_failed_installs()
                return

        failures = self._run_v2_plugin_migration(
            stored_configs,
            loaded_ids=loaded_ids,
            orphan_subset=orphan_subset,
        )

        if first_run:
            cm.mark_v2_plugin_migration_done()
        cm.set_v2_plugin_failed_installs(failures)

    def _run_v2_plugin_migration(
        self,
        stored_configs: dict[str, dict[str, Any]],
        *,
        loaded_ids: set[str] | None = None,
        orphan_subset: set[str] | None = None,
    ) -> list[str]:
        """Body of the v2→v3 migration. See `_auto_migrate_v2_plugins`.

        Returns the list of plugin ids that we attempted to install but
        could not (registry-clone failure). The caller persists this so
        we can retry just those on the next boot.
        """
        if loaded_ids is None:
            with self._lock:
                loaded_ids = set(self._plugins.keys())
        # Instance keys (e.g. "countdown:fijiaustralia") are restored separately
        # by ``_restore_instances`` and must not be treated as orphaned base
        # plugins — their base ID is what gets installed from the registry.
        orphaned = [pid for pid in stored_configs if pid not in loaded_ids and not self.is_instance_key(pid)]
        if orphan_subset is not None:
            orphaned = [pid for pid in orphaned if pid in orphan_subset]

        # Never re-clone a deliberately removed plugin (#1394). Uninstall
        # deletes the stored config, so a tombstoned id normally never shows
        # up here — this guards the case where an old snapshot restore or a
        # lagging config write resurrected the entry anyway.
        removed: set[str] = set()
        try:
            from src.config_manager import get_config_manager

            raw_removed = get_config_manager().get_removed_plugins()
            if isinstance(raw_removed, list):
                removed = {pid for pid in raw_removed if isinstance(pid, str)}
        except Exception:
            logger.debug("Could not read removal tombstones", exc_info=True)
        if removed:
            tombstoned = [pid for pid in orphaned if pid in removed]
            if tombstoned:
                logger.info(
                    "V3 migration: skipping %d deliberately removed plugin(s): %s",
                    len(tombstoned),
                    tombstoned,
                )
                orphaned = [pid for pid in orphaned if pid not in tombstoned]

        # Only reinstall plugins that are actually in use: enabled themselves
        # or with at least one enabled instance. The v2 migration seeded
        # configs for every ex-builtin plugin, so unconditionally re-cloning
        # orphans made the whole fleet re-download plugins nobody uses on
        # every upgrade that lost external_plugins/. A disabled orphan keeps
        # its config and is installed on demand if the user re-enables it
        # (see enable_plugin).
        skipped = [pid for pid in orphaned if not _config_in_use(pid, stored_configs)]
        if skipped:
            logger.info(
                "V3 migration: leaving %d disabled orphaned config(s) uninstalled: %s",
                len(skipped),
                skipped,
            )
            orphaned = [pid for pid in orphaned if pid not in skipped]
        if not orphaned:
            return []

        logger.info(
            "V3 migration: found %d plugin config(s) with no matching installed plugin: %s",
            len(orphaned),
            orphaned,
        )

        try:
            registry_entries = load_registry()
            registry_map = {e.plugin_id: e for e in registry_entries}
        except Exception as exc:
            logger.warning(
                "V3 migration: could not load plugin registry — skipping auto-install: %s",
                exc,
            )
            # Treat as "everything in scope is currently a transient failure"
            # so we get one more shot at it on the next boot.
            return list(orphaned)

        failed: list[str] = []
        migrated: list[str] = []
        for plugin_id in orphaned:
            if plugin_id not in registry_map:
                logger.warning(
                    "V3 migration: plugin '%s' has stored config but is not in the registry. "
                    "Install it manually via the Integrations page or remove its config entry.",
                    plugin_id,
                )
                continue

            logger.info("V3 migration: auto-installing '%s' from registry…", plugin_id)
            errors = self.install_from_registry(plugin_id)
            if errors:
                logger.error(
                    "V3 migration: failed to install '%s': %s. "
                    "Will retry on the next boot if the config is still present.",
                    plugin_id,
                    errors,
                )
                failed.append(plugin_id)
                continue

            # install_from_registry() registers the plugin with enabled=False and
            # no config applied.  Restore the full stored config and enabled state.
            with self._lock:
                plugin = self._plugins.get(plugin_id)
                if plugin:
                    cfg = self._overlaid(plugin_id, stored_configs[plugin_id])
                    is_enabled = cfg.get("enabled", False)
                    self._enabled[plugin_id] = is_enabled
                    self._configs[plugin_id] = cfg
                    plugin.config = cfg
                    plugin.enabled = is_enabled
                    migrated.append(plugin_id)
                    logger.info("V3 migration: restored '%s' (enabled=%s)", plugin_id, is_enabled)

        if migrated:
            logger.info(
                "V3 migration complete: auto-installed %d plugin(s): %s",
                len(migrated),
                migrated,
            )

        return failed

    def get_plugin(self, plugin_id: str) -> PluginBase | None:
        """Get a plugin by ID.

        Args:
            plugin_id: Plugin identifier

        Returns:
            Plugin instance or None if not loaded
        """
        # Under the lock so a reader can never observe the transient window
        # inside reload_plugin where the id is absent from _plugins (#1854).
        with self._lock:
            return self._plugins.get(plugin_id)

    def get_transition_plugin(self, plugin_id: str):
        """Return a loaded *transition* plugin instance, or None.

        Transition plugins inherit from
        :class:`~src.plugins.base.TransitionPluginBase` and produce
        frame-by-frame board animations; data plugins are filtered out so
        ``board_client.render("plugin:typewriter")`` can never accidentally
        invoke a data source.  The Marketplace enabled toggle is not
        consulted: transitions have no polling loop or background cost, so
        any installed transition plugin may be selected and run.
        """
        from .base import TransitionPluginBase  # local import to avoid cycles

        with self._lock:
            plugin = self._plugins.get(plugin_id)
        if plugin is None or not isinstance(plugin, TransitionPluginBase):
            return None
        return plugin

    def get_manifest(self, plugin_id: str) -> PluginManifest | None:
        """Get a plugin's manifest.

        Args:
            plugin_id: Plugin identifier

        Returns:
            PluginManifest or None if not loaded
        """
        with self._lock:
            return self._manifests.get(plugin_id)

    def is_enabled(self, plugin_id: str) -> bool:
        """Check if a plugin is enabled.

        Args:
            plugin_id: Plugin identifier

        Returns:
            True if enabled, False otherwise
        """
        with self._lock:
            return self._enabled.get(plugin_id, False)

    def _plugin_in_use(self, plugin_id: str) -> bool:
        """Return True when the plugin or any of its instances is enabled."""
        with self._lock:
            if self._enabled.get(plugin_id, False):
                return True
            prefix = f"{plugin_id}{INSTANCE_SEPARATOR}"
            enabled_items = list(self._enabled.items())
        return any(key.startswith(prefix) and enabled for key, enabled in enabled_items)

    def enable_plugin(self, plugin_id: str, *, before_change: Callable[[], Any] | None = None) -> bool:
        """Enable a plugin.

        If the plugin's code is not installed but the id exists in the plugin
        registry, it is installed on demand first.  This pairs with the
        migration no longer pre-cloning disabled plugins: their config is
        kept, and the code arrives when the user actually turns them on.

        Args:
            plugin_id: Plugin identifier
            before_change: Optional persistence step, run after accepting the
                target and before changing live state. Failure leaves it untouched.

        Returns:
            True if enabled successfully, False if plugin not found
        """
        if plugin_id not in self._plugins and not self.is_instance_key(plugin_id):
            try:
                known_ids = {e.plugin_id for e in load_registry()}
            except Exception:
                known_ids = set()
            if plugin_id in known_ids:
                logger.info(
                    "Enable requested for '%s' but its code is not installed — installing from registry",
                    plugin_id,
                )
                errors = self.install_from_registry(plugin_id)
                if errors:
                    logger.warning("On-demand install of '%s' failed: %s", plugin_id, errors)

        with self._lock:
            if plugin_id not in self._plugins:
                logger.warning(f"Cannot enable unknown plugin: {plugin_id}")
                return False

            plugin = self._plugins[plugin_id]
            if before_change is not None:
                before_change()
            plugin.enabled = True
            self._enabled[plugin_id] = True
            stored_config = self._configs.get(plugin_id)

        # Apply stored config with the lock released: the config setter fires
        # clear_cache()/on_config_change() — plugin-authored code that may
        # tear down live listeners and take arbitrarily long (#1854).
        if stored_config is not None:
            plugin.config = stored_config

        logger.info(f"Enabled plugin: {plugin_id}")
        return True

    def disable_plugin(self, plugin_id: str, *, before_change: Callable[[], Any] | None = None) -> bool:
        """Disable a plugin.

        Args:
            plugin_id: Plugin identifier
            before_change: Optional persistence step, run after accepting the
                target and before cleanup or other live-state changes.

        Returns:
            True if disabled successfully, False if plugin not found
        """
        with self._lock:
            if plugin_id not in self._plugins:
                return False

            plugin = self._plugins[plugin_id]
            if before_change is not None:
                before_change()
            plugin.enabled = False
            self._enabled[plugin_id] = False

        logger.info(f"Disabled plugin: {plugin_id}")
        return True

    def commit_plugin_config(self, plugin_id: str, persist: Callable[[], Any]) -> bool:
        """Run *persist* only while *plugin_id* is still registered.

        Holds the registry lock across the durable write, as enable, disable
        and instance delete do, so a save cannot land after an uninstall or
        instance delete committed its purge and tombstone. Returns False, and
        writes nothing, when the plugin is gone.
        """
        with self._lock:
            if plugin_id not in self._plugins:
                return False
            persist()
            return True

    def validate_plugin_config(self, plugin_id: str, config: dict[str, Any]) -> list[str]:
        """Validate without publishing config, clearing caches or running change hooks."""
        with self._lock:
            plugin = self._plugins.get(plugin_id)
            if plugin is None:
                return [f"Plugin not found: {plugin_id}"]
            errors = plugin._validate_refresh_seconds(config)
            errors.extend(plugin.validate_config(config))
            return errors

    def set_plugin_config(self, plugin_id: str, config: dict[str, Any]) -> list[str]:
        """Set configuration for a plugin.

        Args:
            plugin_id: Plugin identifier
            config: Configuration dictionary

        Returns:
            List of validation errors (empty if valid)
        """
        with self._lock:
            if plugin_id not in self._plugins:
                return [f"Plugin not found: {plugin_id}"]

            plugin = self._plugins[plugin_id]

            # Validate config (base refresh_seconds + plugin-specific)
            errors = self.validate_plugin_config(plugin_id, config)
            if errors:
                return errors

            # Store config under the lock; apply it below with the lock
            # released — the config setter fires clear_cache() and
            # on_config_change(), plugin-authored code that may block (#1854).
            self._configs[plugin_id] = config
            # New config can mean new data keys (e.g. entities added to watch).
            self.clear_discovered_cache(plugin_id)

        plugin.config = config
        # Discovery may have started after the pre-clear but before the
        # unlocked setter applied the new config. Retire that work as well.
        with self._lock:
            if self._plugins.get(plugin_id) is plugin:
                self.clear_discovered_cache(plugin_id)

        logger.debug(f"Updated config for {plugin_id}")
        return []

    def apply_stored_config(self, plugin_id: str, config: dict[str, Any]) -> list[str]:
        """Apply a config that is already persisted in ``config.json``.

        Unlike :meth:`set_plugin_config` — which rejects an invalid config so
        the API can 400 a bad request — this keeps the config even when
        validation fails. Stored config is the user's data: a plugin whose
        manifest later gained a required field would otherwise have its saved
        settings silently discarded on restore.

        Args:
            plugin_id: Plugin identifier (base or ``base:label`` instance key).
            config: The stored configuration dictionary.

        Returns:
            List of validation errors. Non-empty means the config was applied
            anyway and the caller should log it.
        """
        errors = self.set_plugin_config(plugin_id, config)
        if errors:
            with self._lock:
                plugin = self._plugins.get(plugin_id)
                if plugin is None:
                    return errors
                self._configs[plugin_id] = config
                self.clear_discovered_cache(plugin_id)
            # Setter fires plugin-authored callbacks — run it unlocked (#1854).
            plugin.config = config
            with self._lock:
                if self._plugins.get(plugin_id) is plugin:
                    self.clear_discovered_cache(plugin_id)
        return errors

    def get_plugin_config(self, plugin_id: str) -> dict[str, Any] | None:
        """Get configuration for a plugin.

        Args:
            plugin_id: Plugin identifier

        Returns:
            Configuration dictionary or None if not found
        """
        with self._lock:
            return self._configs.get(plugin_id)

    def fetch_plugin_data(self, plugin_id: str, board: BoardContext | None = None) -> PluginResult:
        """Fetch data from a plugin.

        Args:
            plugin_id: Plugin identifier
            board: Board being rendered on, forwarded to the plugin so it can
                adapt its content. ``None`` keeps the board-agnostic behavior.

        Returns:
            PluginResult with data or error
        """
        # Lookups only under the lock; the fetch itself runs unlocked because
        # ``get_data`` is plugin code that may block on the network, and this
        # method runs on build_template_context's worker threads.
        with self._lock:
            plugin = self._plugins.get(plugin_id)
            enabled = self._enabled.get(plugin_id, False)
            generation = plugin.cache_generation if isinstance(plugin, PluginBase) else None

        if plugin is None:
            return PluginResult(available=False, error=f"Plugin not found: {plugin_id}")

        if not enabled:
            return PluginResult(available=False, error=f"Plugin not enabled: {plugin_id}")

        # Transition plugins animate sends; they have no data or template
        # variables.  Data-oriented callers (variable discovery, display
        # rendering, /plugins/{id}/data) sweep every enabled plugin, so
        # answer cleanly instead of raising AttributeError on get_data.
        if not isinstance(plugin, PluginBase):
            return PluginResult(available=False, error=f"Plugin {plugin_id} is a transition plugin (no data)")

        try:
            result = plugin.get_data(board)
            # A reload/removal can retire the instance while provider work
            # runs unlocked. Never return its late result as the live plugin.
            with self._lock:
                if (
                    self._plugins.get(plugin_id) is not plugin
                    or not self._enabled.get(plugin_id, False)
                    or plugin.cache_generation != generation
                ):
                    return PluginResult(available=False, error=f"Plugin changed during fetch: {plugin_id}")
            return result
        except Exception as e:
            logger.exception(f"Error fetching data from {plugin_id}")
            return PluginResult(available=False, error=str(e))

    def get_plugin_options(
        self,
        plugin_id: str,
        options_id: str,
        request: OptionsRequest,
        draft_config: dict[str, Any] | None = None,
    ) -> OptionsResult:
        """Ask a plugin to browse its upstream catalog for one settings field.

        Runs on a **throwaway sandbox instance**, never the live one. Options
        are fetched while the settings dialog is open — potentially on every
        keystroke — and the live instance's ``config`` setter fires
        :meth:`~src.plugins.base.PluginBase.clear_cache` and
        :meth:`~src.plugins.base.PluginBase.on_config_change`. For the Home
        Assistant plugin that tears down its running MQTT statestream listener,
        so typing in a search box would repeatedly kill a live subscription.
        The sandbox gets its config assigned to ``_config`` directly, bypassing
        the property setter and its side effects, and is always cleaned up.

        The plugin's stored config is applied whether or not it is enabled:
        a user configuring a plugin for the first time has not enabled it yet.

        Args:
            plugin_id: Plugin identifier, possibly an instance key (``weather:sf``).
            options_id: Which catalog to browse (from ``ui:options.options_id``).
            request: Query/paging context. Its ``options_id`` is overridden by
                the *options_id* argument so the caller's route wins.
            draft_config: Unsaved settings-form values, layered over the stored
                config. Sensitive fields must already be un-masked by the
                caller; see ``unmask_sensitive_values``.

        Returns:
            An :class:`OptionsResult`.

        Raises:
            KeyError: No such plugin, or its class is no longer loadable.
            NotImplementedError: The plugin is a transition plugin, or does not
                implement ``get_options``.
            OptionsUnavailable: The plugin cannot answer right now.
        """
        base_id, _instance_label = self.parse_instance_key(plugin_id)

        with self._lock:
            live = self._plugins.get(plugin_id)
            stored_config = self._configs.get(plugin_id)
        if live is None:
            raise KeyError(f"Plugin not found: {plugin_id}")

        # Transition plugins animate sends; they have no settings catalog.
        if not isinstance(live, PluginBase):
            raise NotImplementedError(f"Plugin {plugin_id} is a transition plugin (no options)")

        # Config comes from the full instance key, the class from the base id.
        effective_config = dict(stored_config or {})
        # Unsaved form values win: the user is browsing the catalog *in order
        # to* fill the form in, so the credentials they just typed are the ones
        # that matter. The HTTP layer un-masks the redacted secrets the form
        # sends back before they get here — applying a raw draft would
        # overwrite a real API key with the "***" placeholder the UI displays.
        if draft_config:
            effective_config.update(draft_config)

        sandbox = self._loader.create_instance(base_id)
        if sandbox is None:
            raise KeyError(f"Cannot create sandbox instance for plugin: {base_id}")

        # Direct field assignment on purpose: the ``config`` property setter
        # calls clear_cache() + on_config_change(), which is exactly the
        # teardown this sandbox exists to avoid.
        sandbox._config = effective_config

        try:
            return normalise(sandbox.get_options(replace(request, options_id=options_id)))
        finally:
            try:
                sandbox.cleanup()
            except Exception:
                logger.exception("Error cleaning up options sandbox for %s", plugin_id)

    def _discover_variables(self, plugin_id: str) -> list[str]:
        """Introspect a plugin's live data to discover top-level variable names.

        Only scalar values (str, int, float, bool) are surfaced; lists and
        dicts are skipped (those should be declared as arrays in the manifest).
        Success is cached until invalidation; failures use DISCOVERY_RETRY_SECONDS.
        Neither result is published if its captured discovery state has changed.
        """
        with self._lock:
            cached = self._discovered_vars.get(plugin_id)
            failed_at = self._discovery_failed_at.get(plugin_id)
            plugin = self._plugins.get(plugin_id)
            token = self._discovery_tokens.setdefault(plugin_id, object())
        if cached is not None:
            return cached
        if failed_at is not None and time.monotonic() - failed_at < DISCOVERY_RETRY_SECONDS:
            return []

        # Provider work and result inspection stay outside the registry lock.
        discovered = None
        try:
            result = self.fetch_plugin_data(plugin_id)
            if result.available and result.data:
                discovered = [key for key, val in result.data.items() if isinstance(val, str | int | float | bool)]
        except Exception:
            logger.debug("Auto-discovery fetch failed for %s", plugin_id)

        with self._lock:
            if (
                self._discovery_tokens.get(plugin_id) is not token
                or self._plugins.get(plugin_id) is not plugin
                or not self._enabled.get(plugin_id, False)
            ):
                return []
            if discovered is not None:
                self._discovered_vars[plugin_id] = discovered
                self._discovery_failed_at.pop(plugin_id, None)
                return discovered
            self._discovery_failed_at[plugin_id] = time.monotonic()
        return []

    def clear_discovered_cache(self, plugin_id: str | None = None) -> None:
        """Clear cached and pending discovery for one or all plugins."""
        with self._lock:
            if plugin_id:
                self._discovery_tokens[plugin_id] = object()
                self._discovered_vars.pop(plugin_id, None)
                self._discovery_failed_at.pop(plugin_id, None)
            else:
                self._discovery_tokens.clear()
                self._discovered_vars.clear()
                self._discovery_failed_at.clear()

    def get_all_variables(self) -> dict[str, list[str]]:
        """Get all template variables from enabled plugins.

        When a plugin has ``auto_discover`` enabled, the manifest-declared
        variable list is merged with keys discovered from live data so that
        beginners who omit a ``variables`` section still see their data.

        Returns:
            Dictionary mapping plugin_id to list of variable names
        """
        return self._collect_variables()[0]

    def _collect_variables(self) -> tuple[dict[str, list[str]], dict[str, set[str]]]:
        """Variable names per plugin, plus the ``<field>_color`` names added for color rules."""
        variables: dict[str, list[str]] = {}
        synthetic: dict[str, set[str]] = {}

        # Snapshot under the lock, iterate the snapshot: _discover_variables
        # below may call plugin code, which must never run while the lock is
        # held.
        with self._lock:
            snapshot = [
                (plugin_id, self._manifests.get(plugin_id))
                for plugin_id in list(self._plugins)
                if self._enabled.get(plugin_id, False)
            ]

        for plugin_id, manifest in snapshot:
            if not manifest:
                continue

            var_names = manifest.variables.get_all_variable_names(plugin_id)

            if manifest.variables.auto_discover:
                discovered = self._discover_variables(plugin_id)
                existing = set(var_names)
                for name in discovered:
                    if name not in existing:
                        var_names.append(name)

            if var_names:
                # The engine resolves "<field>_color" for any field with rules; list it so the picker offers it.
                # Rule fields are stored lowercased, so match them to variable names case-insensitively.
                existing = set(var_names)
                by_lower = {name.lower(): name for name in var_names}
                added = {
                    f"{by_lower[field.lower()]}_color"
                    for field in self._fields_with_color_rules(plugin_id, manifest)
                    if field.lower() in by_lower and f"{by_lower[field.lower()]}_color" not in existing
                }
                if added:
                    var_names.extend(sorted(added))
                    synthetic[plugin_id] = added

                variables[plugin_id] = var_names

        return variables, synthetic

    def _fields_with_color_rules(self, plugin_id: str, manifest: PluginManifest) -> set[str]:
        """Fields with a color rule from any source, resolved as the template engine does."""
        from src.config_manager import get_config_manager

        return color_rule_fields(get_config_manager(), plugin_id, manifest)

    def get_all_variables_with_metadata(
        self,
    ) -> dict[str, dict[str, dict[str, Any]]]:
        """Get variables with rich metadata for every enabled plugin.

        Returns:
            ``{plugin_id: {var_name: {description, type, max_length, group, example, preview, format?}}}``
        """
        all_vars, synthetic = self._collect_variables()
        context = self.build_template_context()
        result: dict[str, dict[str, dict[str, Any]]] = {}

        for plugin_id, var_names in all_vars.items():
            manifest = self._manifests.get(plugin_id)
            plugin_data = context.get(plugin_id, {})
            var_dict: dict[str, dict[str, Any]] = {}

            for name in var_names:
                # Skip array path patterns (e.g. "stops.*.field"): the array
                # entry below carries the same information as ``item_fields``.
                if ".*." in name:
                    continue

                # An array gets one entry describing what its items hold. It
                # used to be skipped entirely, which left every consumer of
                # this catalog — the chat prompt above all — unable to name a
                # single array a plugin exposed (issue #2050).
                if manifest and name in manifest.variables.arrays:
                    array_schema = manifest.variables.arrays[name]
                    array_meta = manifest.variables.get_variable_metadata(name)
                    items = plugin_data.get(name)
                    var_dict[name] = {
                        "description": array_meta.description,
                        "type": "array",
                        "item_fields": list(array_schema.item_fields),
                        "label_field": array_schema.label_field,
                        "sub_arrays": sorted(array_schema.sub_arrays),
                        "max_length": array_meta.max_length,
                        "group": array_meta.group,
                        "example": array_meta.example,
                        "item_count": len(items) if isinstance(items, list) else None,
                    }
                    continue

                if manifest and name in synthetic.get(plugin_id, ()):
                    # Borrow the base field's group so the entry sits next to it in the picker.
                    base_field = name[: -len("_color")]
                    base_meta = manifest.variables.get_variable_metadata(base_field)
                    var_dict[name] = {
                        "description": f"Color tile for {base_meta.description or base_field}",
                        "type": "color",
                        "max_length": 1,
                        "group": base_meta.group,
                        "example": "",
                        "preview": "",
                    }
                    continue

                meta = manifest.variables.get_variable_metadata(name) if manifest else VariableMetadata()
                preview = ""
                raw_val = plugin_data.get(name)
                if raw_val is not None and isinstance(raw_val, str | int | float | bool):
                    preview = str(raw_val)

                var_dict[name] = {
                    "description": meta.description,
                    "type": meta.type,
                    "max_length": meta.max_length,
                    "group": meta.group,
                    "example": meta.example,
                    "preview": preview,
                }
                # Only a non-default format is named, so every text variable's
                # entry is exactly what it was; the page editor's canvas Source
                # picker lists the ``"canvas"`` ones.
                if meta.format != "text":
                    var_dict[name]["format"] = meta.format

            if var_dict:
                result[plugin_id] = var_dict

        return result

    def get_disabled_plugin_samples(self) -> dict[str, dict[str, Any]]:
        """Installed plugins that are switched off, with their declared scalar examples.

        A page can read a plugin that is off; the board then shows ``???``.
        The editor's Sample mode fills those values from the examples and its
        missing-data panel names the plugin as off (bug bash BB-E-12).

        Returns:
            ``{plugin_id: {"name": str, "examples": {field: example}}}``. Arrays,
            colour fields and canvases have no scalar example and are left out.
        """
        with self._lock:
            snapshot = [
                (plugin_id, manifest)
                for plugin_id, manifest in self._manifests.items()
                if manifest is not None and not self._enabled.get(plugin_id, False)
            ]
        result: dict[str, dict[str, Any]] = {}
        for plugin_id, manifest in snapshot:
            examples: dict[str, str] = {}
            for name in manifest.variables.get_all_variable_names(plugin_id):
                if ".*." in name or name in manifest.variables.arrays:
                    continue
                meta = manifest.variables.get_variable_metadata(name)
                if meta.type in ("array", "color") or meta.format == "canvas":
                    continue
                if isinstance(meta.example, str) and meta.example:
                    examples[name] = meta.example
            result[plugin_id] = {"name": manifest.name, "examples": examples}
        return result

    def get_all_variable_groups(self) -> dict[str, dict[str, dict[str, str]]]:
        """Get variable groups for every enabled plugin.

        Returns:
            ``{plugin_id: {group_id: {"label": "..."}}}``
        """
        result: dict[str, dict[str, dict[str, str]]] = {}
        with self._lock:
            for plugin_id in list(self._plugins):
                if not self._enabled.get(plugin_id, False):
                    continue
                manifest = self._manifests.get(plugin_id)
                if manifest and manifest.variables.groups:
                    result[plugin_id] = {gid: {"label": g.label} for gid, g in manifest.variables.groups.items()}
        return result

    def get_all_max_lengths(self) -> dict[str, int]:
        """Get all max lengths from enabled plugins.

        Returns:
            Dictionary mapping "plugin_id.variable" to max length
        """
        max_lengths: dict[str, int] = {}
        with_manifest: list[tuple[str, PluginManifest]] = []

        with self._lock:
            for plugin_id in list(self._plugins):
                if not self._enabled.get(plugin_id, False):
                    continue

                manifest = self._manifests.get(plugin_id)
                if not manifest:
                    continue

                # Prefix variable names with plugin_id
                for var_name, max_len in manifest.max_lengths.items():
                    full_name = f"{plugin_id}.{var_name}"
                    max_lengths[full_name] = max_len
                with_manifest.append((plugin_id, manifest))

        # A field with color rules also renders {{plugin.field_color}} as one
        # tile. Resolved outside the lock: it reads config, not registry state.
        from src.config_manager import get_config_manager

        config_manager = get_config_manager()
        for plugin_id, manifest in with_manifest:
            for field in color_rule_fields(config_manager, plugin_id, manifest):
                max_lengths.setdefault(f"{plugin_id}.{field}_color", 1)

        return max_lengths

    def get_variables_schema(self, plugin_id: str) -> dict[str, Any] | None:
        """Get the variables schema for a plugin.

        Args:
            plugin_id: Plugin identifier

        Returns:
            Variables schema dictionary or None
        """
        manifest = self._manifests.get(plugin_id)
        if manifest:
            return manifest.raw.get("variables", {})
        return None

    def list_plugins(self) -> list[dict[str, Any]]:
        """List all plugins with their status.

        Returns:
            List of plugin info dictionaries.  Each dict includes an
            ``instance_label`` (string or None) and ``base_plugin_id``
            for plugin instances.
        """
        plugins = []

        with self._lock:
            snapshot = list(self._plugins.items())

        for plugin_id, _plugin in snapshot:
            manifest = self._manifests.get(plugin_id)
            base_id, instance_label = self.parse_instance_key(plugin_id)
            source = self._loader.get_source(base_id)
            display_name = manifest.name if manifest else plugin_id
            if instance_label:
                display_name = f"{display_name} ({instance_label})"
            info = {
                "id": plugin_id,
                "name": display_name,
                "version": manifest.version if manifest else "unknown",
                "description": manifest.description if manifest else "",
                "author": manifest.author if manifest else "Unknown",
                "enabled": self._enabled.get(plugin_id, False),
                "icon": manifest.icon if manifest else "puzzle",
                "category": manifest.category if manifest else "utility",
                "plugin_type": manifest.plugin_type if manifest else "data",
                "fiestaboard_version": manifest.fiestaboard_version if manifest else "",
                "source": source.to_dict() if source else {"source_type": "builtin"},
                "update_available": self._update_status.get(plugin_id, False),
                "update_blocked_reason": self._update_blocked.get(plugin_id, ""),
                # Vestaboard and FiestaPanel: updated in-app, never uninstalled.
                "required": is_first_party_output(base_id),
                "supports_triggers": manifest.supports_triggers if manifest else False,
                "instance_label": instance_label,
                "base_plugin_id": base_id,
                "settings_schema": manifest.settings_schema if manifest else {},
            }
            plugins.append(info)

        plugins.sort(key=lambda p: p["name"].lower())

        return plugins

    def reload_plugin(self, plugin_id: str) -> PluginBase | None:
        """Reload a plugin and rebuild all of its named instances.

        Args:
            plugin_id: Plugin identifier

        Returns:
            Reloaded plugin instance or None if failed
        """
        # The unload -> re-add window runs under the lock: between them the
        # id is absent from _plugins, and readers must never observe that
        # window.  Nothing under the lock shells out — the loader's reload is
        # importlib + file reads.  Plugin-authored code stays OFF the lock
        # (#1854): the old instance's cleanup() is retired to a daemon
        # thread, and the state restore below (whose config setter fires
        # on_config_change) runs after the plugin is present again and the
        # lock is released.  enable_plugin cannot hit its install-on-demand
        # path because the plugin is present again by then.
        with self._lock:
            # Remember enabled state and config
            was_enabled = self._enabled.get(plugin_id, False)
            config = self._configs.get(plugin_id, {})

            # Unload
            old_plugin = self._plugins.pop(plugin_id, None)
            if old_plugin is not None:
                loaded = self._loader.loaded_plugins.get(plugin_id)
                # reload_plugin retires the object the loader owns. Only
                # retire a distinct registry reference here, never that
                # same object a second time (even if its cleanup raises).
                if loaded is None or loaded[0] is not old_plugin:
                    retire_plugin_object(plugin_id, old_plugin, what="removed plugin")
            if plugin_id in self._manifests:
                del self._manifests[plugin_id]

            plugin = self._loader.reload_plugin(plugin_id)
            manifest = self._loader.get_manifest(plugin_id) if plugin else None
            if not plugin or not manifest:
                return None

            self._plugins[plugin_id] = plugin
            self._manifests[plugin_id] = manifest
            self.clear_discovered_cache(plugin_id)

        # Restore state — the plugin is visible again, so this can (and
        # must) run without the lock: both paths apply the config through
        # the plugin-authored setter.
        if was_enabled:
            self.enable_plugin(plugin_id)
        if config:
            errors = self.set_plugin_config(plugin_id, config)
            if errors:
                # New version's validate_config rejected the old config
                # (e.g. a required field was added/renamed).  Apply the
                # config directly so the user's data isn't silently lost.
                # The user can re-save through the UI to normalise it.
                logger.warning(
                    "Config validation failed after reload for '%s': %s — applying raw config to avoid data loss",
                    plugin_id,
                    errors,
                )
                with self._lock:
                    self._configs[plugin_id] = config
                plugin.config = config

        self._rebuild_instances(plugin_id, manifest)

        return plugin

    def _rebuild_instances(self, plugin_id: str, manifest: PluginManifest) -> None:
        """Recreate all named instances of *plugin_id* after a base reload.

        Named instances (compound ``plugin_id:label`` keys) hold their own
        plugin object and manifest reference, so a base reload alone would
        leave them running the old code with a stale manifest (issue #1390).
        Each instance is rebuilt from the freshly loaded class and has its
        enabled state and config restored.

        If a rebuild fails, the old instance is kept running rather than
        being torn down.
        """
        prefix = f"{plugin_id}{INSTANCE_SEPARATOR}"
        with self._lock:
            compound_keys = [k for k in list(self._plugins) if k.startswith(prefix)]

        for compound_key in compound_keys:
            new_instance = self._loader.create_instance(plugin_id)
            if new_instance is None:
                logger.warning(
                    "Failed to rebuild instance '%s' after reload — keeping the old instance",
                    compound_key,
                )
                continue

            with self._lock:
                old_instance = self._plugins.get(compound_key)
                if old_instance is None:
                    # Deleted concurrently — nothing to replace.
                    continue

                self._plugins[compound_key] = new_instance
                self._manifests[compound_key] = manifest
                self.clear_discovered_cache(compound_key)
                was_enabled = self._enabled.get(compound_key, False)
                instance_config = self._configs.get(compound_key, {})

            # Plugin-authored code off the lock (#1854): old instance's
            # cleanup() on a daemon thread; enable/config restore fires the
            # config setter (clear_cache/on_config_change) unlocked.
            retire_plugin_object(compound_key, old_instance, what="removed plugin")

            # Restore state (mirrors the base-plugin restore above)
            if was_enabled:
                self.enable_plugin(compound_key)
            if instance_config:
                errors = self.apply_stored_config(compound_key, instance_config)
                if errors:
                    logger.warning(
                        "Config validation failed after reload for '%s': %s — applying raw config to avoid data loss",
                        compound_key,
                        errors,
                    )

            logger.info("Rebuilt plugin instance after reload: %s", compound_key)

    def get_seed_fallback(self, plugin_id: str) -> str | None:
        """Why *plugin_id* is running from the output seed, or ``None`` when
        its installed copy is the one loaded (plan D8)."""
        return self._loader.seed_fallbacks.get(plugin_id)

    def get_load_errors(self) -> dict[str, list[str]]:
        """Get plugin load errors.

        Returns:
            Dictionary mapping plugin directory names to error lists
        """
        return self._loader.load_errors

    def check_for_updates(self) -> dict[str, bool]:
        """Check all external plugins for available upstream updates.

        Runs ``git ls-remote`` against each external plugin's origin and
        compares with the local HEAD.  Results are cached in
        ``_update_status`` so the ``/plugins/updates`` endpoint can return
        instantly between checks.

        An upstream commit whose manifest requires a newer FiestaBoard core is
        reported as *no* update — applying it would leave the running core
        unable to parse the manifest, which drops the plugin off the user's
        board.  The explanation is cached in ``_update_blocked`` so the UI can
        say why instead of looking broken.

        Returns:
            Mapping of plugin_id -> True if an update is available.
        """
        results: dict[str, bool] = {}
        blocked: dict[str, str] = {}
        for plugin_id, source in self._loader.plugin_sources.items():
            if source.source_type != "external" or not source.local_path:
                continue
            # Disabled data plugins (with no enabled instance) wait until
            # re-enabled. Installed outputs stay current even before the
            # user has saved their first board.
            if not self._update_check_wanted(plugin_id):
                continue
            local_path = Path(source.local_path)
            check = check_plugin_update_available(local_path)
            results[plugin_id] = check.available
            if check.available:
                logger.info("Update available for external plugin: %s", plugin_id)
            elif check.blocked_reason:
                blocked[plugin_id] = check.blocked_reason
                logger.warning(
                    "Update for external plugin '%s' held back: %s",
                    plugin_id,
                    check.blocked_reason,
                )

        with self._lock:
            self._update_status = results
            self._update_blocked = blocked
        return results

    def _update_check_wanted(self, plugin_id: str) -> bool:
        """Keep installed outputs current, including during first-time setup.

        Data plugins are checked only when enabled or when an instance is
        enabled. First-party outputs are always eligible too.
        """
        if is_first_party_output(plugin_id):
            return True
        manifest = self.get_manifest(plugin_id)
        if manifest is not None and manifest.plugin_type == "output":
            return True
        return self._plugin_in_use(plugin_id)

    def get_update_status(self) -> dict[str, bool]:
        """Return cached update status from the last check_for_updates() call."""
        with self._lock:
            return self._update_status.copy()

    def get_update_blocked_reasons(self) -> dict[str, str]:
        """Return why held-back updates were held back, by plugin id.

        Only contains plugins that have an upstream commit which the running
        core cannot run.  Empty for every plugin that is simply up to date.
        """
        with self._lock:
            return self._update_blocked.copy()

    def clear_update_status(self, plugin_id: str) -> None:
        """Drop the cached update flag for one plugin.

        Called after an update has been applied so ``/plugins/updates`` stops
        advertising it.  Public so the API layer never mutates the cache
        directly (it must go through the registry lock).
        """
        with self._lock:
            self._update_status.pop(plugin_id, None)

    def get_plugin_source(self, plugin_id: str) -> PluginSource | None:
        """Get the source information for a loaded plugin.

        Args:
            plugin_id: Plugin identifier

        Returns:
            :class:`PluginSource` or *None* if not loaded.
        """
        return self._loader.get_source(plugin_id)

    # ── external plugin management ───────────────────────────────────────

    def get_registry_entries(self) -> list[dict[str, Any]]:
        """Return all entries from the plugin registry file.

        Each entry carries the plugin's board previews (``teaser`` and
        ``previews``) so the marketplace can show what a plugin actually puts
        on a board before it is installed.  An installed plugin's own manifest
        wins over the seed file — it is the newer of the two.

        Returns:
            List of registry entry dictionaries.
        """
        entries = load_registry()
        seed = load_preview_seed()

        with self._lock:
            installed_ids = set(self._plugins)

        result: list[dict[str, Any]] = []
        for e in entries:
            installed = e.plugin_id in installed_ids
            teaser, previews = self._board_previews_for(e.plugin_id, seed)
            result.append(
                {
                    "id": e.plugin_id,
                    "name": e.name,
                    "description": e.description,
                    "repository": e.repository,
                    "branch": e.branch,
                    "author": e.author,
                    "fiestaboard_version": e.fiestaboard_version,
                    "icon": e.icon,
                    "category": e.category,
                    "plugin_type": e.plugin_type,
                    "added": e.added,
                    "installed": installed,
                    "teaser": teaser,
                    "previews": previews,
                }
            )
        return result

    def _board_previews_for(self, plugin_id: str, seed: dict[str, dict[str, Any]]) -> tuple[str, list[dict[str, Any]]]:
        """Resolve ``(teaser, previews)`` for a registry entry.

        The installed manifest is preferred; the seed is the fallback for
        plugins that aren't installed (which is most of the marketplace).
        """
        manifest = self._manifests.get(plugin_id)
        if manifest is not None and (manifest.teaser or manifest.previews):
            return manifest.teaser, [
                {
                    "label": p.label,
                    "device_type": p.device_type,
                    "notes_wide": p.notes_wide,
                    "notes_tall": p.notes_tall,
                    "rows": p.rows,
                }
                for p in manifest.previews
            ]

        seeded = seed.get(plugin_id)
        if seeded is None:
            return "", []
        return seeded["teaser"], seeded["previews"]

    @staticmethod
    def _clear_removed_tombstone(plugin_id: str) -> None:
        """Drop any deliberate-removal tombstone after an explicit install (#1394)."""
        try:
            from src.config_manager import get_config_manager

            get_config_manager().clear_plugin_removed(plugin_id)
        except Exception:
            logger.debug("Could not clear removal tombstone for '%s'", plugin_id, exc_info=True)

    def install_from_registry(self, plugin_id: str) -> list[str]:
        """Install a plugin from the registry by its id.

        Args:
            plugin_id: The id of the registry entry to install.

        Returns:
            List of error messages (empty on success).
        """
        if is_first_party_output(plugin_id):
            return [_first_party_refusal(plugin_id, "installed from elsewhere")]
        entries = load_registry()
        entry = next((e for e in entries if e.plugin_id == plugin_id), None)
        if entry is None:
            return [f"Plugin '{plugin_id}' not found in the registry"]

        # The clone runs unlocked — it is a network git operation, serialized
        # per plugin directory inside sources.py.
        ok, err = install_registry_plugin(entry)
        if not ok:
            return [err]
        return self._load_installed(plugin_id, "registry plugin")

    def install_output_from_seed(self, plugin_id: str) -> list[str]:
        """Install a first-party output plugin from the image's seed (plan D8, D18).

        No network: the seed's verified copy is copied into the external
        plugins directory, where it updates like any installed plugin.

        Returns:
            List of error messages (empty on success).
        """
        ok, err = install_from_seed(plugin_id, get_external_plugins_dir(), self._loader.seed_dir)
        if not ok:
            return [err]
        return self._load_installed(plugin_id, "output plugin from the seed")

    def _load_installed(self, plugin_id: str, what: str) -> list[str]:
        """Load a plugin that was just put in the external plugins directory."""
        with self._lock:
            # Reload external dirs and load the new plugin
            self._loader._external_dirs = [get_external_plugins_dir()]
            plugin = self._loader.load_plugin(plugin_id)
            if plugin is None:
                errors = self._loader.load_errors.get(plugin_id, [])
                return errors or [f"Failed to load plugin after install: {plugin_id}"]

            manifest = self._loader.get_manifest(plugin_id)
            if manifest:
                self._plugins[plugin_id] = plugin
                self._manifests[plugin_id] = manifest
                self._enabled[plugin_id] = False
                logger.info("Installed %s: %s", what, plugin_id)

        self._clear_removed_tombstone(plugin_id)
        return []

    def install_from_git(self, repo_url: str, plugin_id: str | None = None, branch: str = "") -> list[str]:
        """Install a plugin from an arbitrary public git repository.

        Custom git plugins do **not** need to follow the
        ``fiestaboard-plugin--`` naming convention.

        Args:
            repo_url: HTTPS URL of the git repository.
            plugin_id: Override the derived plugin id.
            branch: Optional branch or tag.

        Returns:
            List of error messages (empty on success).
        """
        # Determine the id if not given
        target_id = plugin_id
        if target_id is None:
            from .sources import plugin_id_from_repo_name, repo_name_from_url

            target_id = plugin_id_from_repo_name(repo_name_from_url(repo_url))
        if is_first_party_output(target_id):
            return [_first_party_refusal(target_id, "installed from elsewhere")]

        ok, err = install_git_plugin(repo_url, plugin_id=plugin_id, branch=branch)
        if not ok:
            return [err]

        return self._load_installed(target_id, f"git plugin from {repo_url}")

    def uninstall_external_plugin(
        self, plugin_id: str, *, on_committed: Callable[[list[str]], None] | None = None
    ) -> list[str]:
        """Remove an external (non-built-in) plugin.

        Built-in plugins cannot be uninstalled via this method.

        Args:
            plugin_id: Plugin identifier to remove.

        Returns:
            List of error messages (empty on success).
        """
        source = self._loader.get_source(plugin_id)
        if source is None:
            return [f"Plugin not found: {plugin_id}"]
        if source.source_type == "builtin":
            return ["Cannot uninstall a built-in plugin"]
        if is_first_party_output(plugin_id):
            return [_first_party_refusal(plugin_id, "uninstalled")]

        # An output plugin that drives a board stays (plan D8): removing it
        # would take the board dark. Checked before anything is touched, and
        # fail closed: boards that cannot be read cannot be shown unused.
        def output_refusal() -> list[str]:
            manifest = self._loader.get_manifest(plugin_id)
            try:
                in_use = (
                    boards_using_output(plugin_id) if manifest is not None and manifest.plugin_type == "output" else []
                )
            except Exception:
                logger.exception("Could not read the saved boards to check output plugin '%s' is unused", plugin_id)
                return [f"Could not confirm that no board uses output plugin '{plugin_id}'; it was not uninstalled."]
            if in_use:
                names = ", ".join(f"'{name}'" for name in in_use)
                return [
                    f"Output plugin '{plugin_id}' drives {len(in_use)} board(s): {names}. "
                    "Switch those boards to another output, or delete them, before uninstalling it."
                ]
            return []

        if errors := output_refusal():
            return errors

        from src.config_manager import get_config_manager

        cm = get_config_manager()
        instance_prefix = f"{plugin_id}{INSTANCE_SEPARATOR}"
        retired: list[tuple[str, PluginBase]] = []
        with _dir_lock(plugin_id):
            # A committed cache left by an earlier uninstall of this id is
            # trash, not a pending decision. Delete it before staging, off the
            # registry lock (it is plain file I/O on a fenced directory).
            sweep_committed_trash(get_external_plugins_dir(), plugin_id)
            with self._lock:
                if self._loader.get_source(plugin_id) is not source:
                    return ["Plugin changed while uninstall was starting; retry the operation."]
                # The first check may precede a wait for another directory
                # operation. Do not accept that stale board-usage decision.
                if errors := output_refusal():
                    return errors
                local_path = Path(source.local_path)
                if local_path.exists() or local_path.is_symlink():
                    resolved = self._loader._resolve_plugin_dir(plugin_id)
                    if resolved is None or resolved != local_path.resolve():
                        return ["Could not verify the installed plugin directory; it was not uninstalled."]
                    local_path = resolved
                removal = StagedPluginRemoval(local_path)
                try:
                    with removal:
                        instance_keys = [key for key in self._plugins if key.startswith(instance_prefix)]
                        purged = cm.uninstall_plugin_config(plugin_id)
                        # This is the commit point. Never restore old code if
                        # any subsequent retirement or credential cleanup fails.
                        removal.commit()
                        connection_ids = [*sorted((set(purged) | set(instance_keys)) - {plugin_id}), plugin_id]
                        for compound_key in instance_keys:
                            retired.append((compound_key, self._plugins.pop(compound_key)))
                            self._manifests.pop(compound_key, None)
                            self._enabled.pop(compound_key, None)
                            self._configs.pop(compound_key, None)
                            self._discovered_vars.pop(compound_key, None)
                            self._discovery_failed_at.pop(compound_key, None)

                        if plugin_id in self._plugins:
                            base_plugin = self._plugins.pop(plugin_id)
                            loaded = self._loader.loaded_plugins.get(plugin_id)
                            if loaded is None or loaded[0] is not base_plugin:
                                retired.append((plugin_id, base_plugin))
                        self._manifests.pop(plugin_id, None)
                        self._enabled.pop(plugin_id, None)
                        self._configs.pop(plugin_id, None)
                        self._discovered_vars.pop(plugin_id, None)
                        self._discovery_failed_at.pop(plugin_id, None)
                        self._loader.unload_plugin(plugin_id)
                except Exception as exc:
                    if removal.committed:
                        raise PluginOperationFailed(
                            "Uninstall committed, but live retirement failed; see server logs before retrying."
                        ) from exc
                    raise

            # Plugin code and OAuth storage run outside the registry lock,
            # while later mutations of this code directory remain fenced.
            try:
                for retired_key, retired_plugin in retired:
                    retire_plugin_object(retired_key, retired_plugin, what="removed plugin")
                if on_committed is not None:
                    on_committed(connection_ids)
            except Exception as exc:
                removal.retain_after_failure()
                raise PluginOperationFailed(
                    "Uninstall committed, but post-commit cleanup failed; see server logs before retrying."
                ) from exc
            removal.cleanup(remove_external_plugin)

        logger.info("Uninstalled external plugin: %s", plugin_id)
        return []

    @property
    def trigger_plugins(self) -> dict[str, PluginBase]:
        """Return enabled plugins that support event-based triggers."""
        with self._lock:
            items = list(self._plugins.items())
            return {pid: plugin for pid, plugin in items if self._enabled.get(pid, False) and plugin.supports_triggers}

    def _clear_inflight_entry(self, key: tuple):
        """A done-callback that removes *key* from the in-flight registry.

        Identity-guarded: only the future currently registered under the key
        removes itself, so a fresh fetch registered after (e.g.) a cancelled
        one is never clobbered by the old future's late callback.
        """

        def _done(future) -> None:
            with self._inflight_lock:
                if self._inflight_fetches.get(key) is future:
                    del self._inflight_fetches[key]

        return _done

    def get_cached_plugin_data(
        self, plugin_id: str, board: BoardContext | None = None, *, allow_stale: bool = False
    ) -> PluginResult | None:
        """Return a plugin's already-cached result, or None if a fetch is needed.

        The non-blocking half of :meth:`fetch_plugin_data`: registry lookups
        under ``_lock``, then a dict read under the plugin's own cache lock.
        No plugin code runs, so this is safe to call on the calling thread
        even when that thread is the service thread.
        """
        with self._lock:
            plugin = self._plugins.get(plugin_id)
            enabled = self._enabled.get(plugin_id, False)
        if plugin is None or not enabled or not isinstance(plugin, PluginBase):
            return None
        try:
            result = plugin.cached_result(board, allow_stale=allow_stale)
        except Exception:  # a broken property must never break a render
            logger.debug("Cached-data probe failed for %s", plugin_id, exc_info=True)
            return None
        # Only a genuine PluginResult may short-circuit a fetch. A subclass
        # (or a test double) that returns something else must fall through to
        # the real fetch rather than have its stand-in land in the context.
        return result if isinstance(result, PluginResult) else None

    def _enabled_data_plugin(self, plugin_id: str) -> PluginBase | None:
        with self._lock:
            plugin = self._plugins.get(plugin_id)
            enabled = self._enabled.get(plugin_id, False)
        return plugin if enabled and isinstance(plugin, PluginBase) else None

    def build_cached_context(
        self, board: BoardContext | None = None, plugin_ids: Collection[str] | None = None
    ) -> dict[str, Any]:
        """A template context from each plugin's last result, however old (H6).

        For an editor preview that must not wait on a refetch: a plugin with
        any earlier result for *board* is served from it, without running
        plugin code. Only a plugin with no result yet (a first render, or a
        ``live_data`` plugin that computes instead of caching) is fetched,
        through :meth:`build_template_context`. Trigger plugins are not added:
        a preview drives no trigger.
        """
        enabled = list(self.enabled_plugins)
        if plugin_ids is not None:
            requested = {str(pid).lower() for pid in plugin_ids}
            enabled = [pid for pid in enabled if pid.lower() in requested]
        context: dict[str, Any] = {}
        to_fetch: list[str] = []
        for plugin_id in enabled:
            plugin = self._enabled_data_plugin(plugin_id)
            last = plugin.last_result(board) if plugin is not None else None
            if last is None:
                to_fetch.append(plugin_id)
            elif last[0].available and last[0].data:
                context[plugin_id] = last[0].data
        if to_fetch:
            context.update(self.build_template_context(board, plugin_ids=to_fetch, include_trigger_plugins=False))
        return context

    def data_at(self, context: dict[str, Any], at: datetime) -> dict[str, dict[str, Any]]:
        """``{plugin_id: data}`` at the instant *at*, for each enabled plugin
        in *context* that can compute it (:meth:`PluginBase.data_at`: a pure
        function of the clock; H8). Runs no fetch. A plugin that cannot, or
        fails to, is left out: the caller keeps its current data."""
        shifted: dict[str, dict[str, Any]] = {}
        for plugin_id in context:
            plugin = self._enabled_data_plugin(plugin_id) if not plugin_id.startswith("_") else None
            if plugin is None:
                continue
            try:
                data = plugin.data_at(at)
            except Exception:
                logger.warning("Plugin %s could not compute its data at %s", plugin_id, at, exc_info=True)
                continue
            if isinstance(data, dict):
                shifted[plugin_id] = data
        return shifted

    def data_status(self, plugin_id: str, board: BoardContext | None = None) -> dict[str, Any]:
        """What the hub's own data for *plugin_id* is, for a preview's ``sources``.

        ``state`` is ``fresh`` (the last result is within the refresh
        interval), ``stale`` (older), ``live`` (a ``live_data`` plugin: it
        computes on every render and keeps no cache) or ``none`` (no data);
        ``updated_at`` is when that result was fetched (UTC, whole seconds).
        """
        plugin = self._enabled_data_plugin(plugin_id)
        if plugin is None:
            return {"state": "none", "updated_at": None}
        if plugin.live_data or plugin.refresh_seconds is None:
            return {"state": "live", "updated_at": None}
        last = plugin.last_result(board)
        if last is None or not last[0].available or not last[0].data:
            return {"state": "none", "updated_at": None}
        fetched = last[1]
        age = (datetime.now() - fetched).total_seconds()
        updated_at = fetched.astimezone().astimezone(UTC).replace(microsecond=0).isoformat()
        return {"state": "fresh" if age < plugin.refresh_seconds else "stale", "updated_at": updated_at}

    def build_template_context(
        self,
        board: BoardContext | None = None,
        plugin_ids: Collection[str] | None = None,
        include_trigger_plugins: bool = True,
        fingerprints: dict[str, str] | None = None,
        *,
        _retry_invalidated: bool = True,
    ) -> dict[str, Any]:
        """Build context dictionary for template rendering.

        Fetches plugin data in parallel so that slow or unresponsive external
        data sources do not block each other.

        Args:
            board: Board being rendered on, forwarded to every plugin so
                board-aware plugins can adapt their data. ``None`` keeps the
                board-agnostic behavior.
            plugin_ids: When given, fetch only these plugins (intersected
                with the enabled set) PLUS every enabled trigger-capable
                plugin — their ``check_triggers`` path may rely on the
                freshly cached data a fetch produces, so a filtered engine
                tick must never starve them (issue #1751). ``None`` keeps
                the fetch-everything behavior.
            include_trigger_plugins: Set False by cache-WIDENING callers
                (``PageService.shared_context_for``) whose per-tick shared
                context already holds the trigger plugins from its first
                build — otherwise every widening would re-fetch them, up to
                N times per tick (#1862 review). Only meaningful when
                ``plugin_ids`` is given.
            fingerprints: Optional out-parameter. When given, it is filled
                with ``plugin_id -> PluginResult.data_fingerprint()`` for
                EXACTLY the ids this build puts into the returned context —
                the invariant the render short-circuit relies on to know its
                hash map covers every payload it is standing in for. Hashing
                happens once per result object, not once per consumer.

        Returns:
            Dictionary mapping plugin_id to plugin data
        """
        context: dict[str, Any] = {}
        # Snapshot-then-release: enabled_plugins copies under the registry
        # lock and returns.  The lock must NEVER be held across the
        # submit/wait below — the workers call fetch_plugin_data on other
        # threads, which takes the lock for its lookups, so a held lock
        # would deadlock the pool.  Only the ids are needed here (the demand
        # filter and the fetch both key off the id), so snapshot the id list
        # and drop the plugin objects with it.
        enabled = list(self.enabled_plugins)

        if plugin_ids is None:
            to_fetch = list(enabled)
        else:
            # Demand-driven fetch (issue #1751): only the plugins a template
            # actually references... plus trigger plugins, unconditionally.
            requested = {str(pid).lower() for pid in plugin_ids}
            triggers = set(self.trigger_plugins) if include_trigger_plugins else set()
            to_fetch = [pid for pid in enabled if pid.lower() in requested or pid in triggers]

        if not to_fetch:
            return context

        # A completed/cached answer can wait beside another slow provider.
        # Recheck its generation when assembling the context, not only when
        # the individual fetch returns. No provider code runs under this lock.
        with self._lock:
            states = {
                pid: (plugin, plugin.cache_generation)
                for pid in to_fetch
                if isinstance(plugin := self._plugins.get(pid), PluginBase) and self._enabled.get(pid, False)
            }

        def current_context() -> dict[str, Any]:
            retry: list[str] = []
            with self._lock:
                for pid in list(context):
                    if pid not in states:
                        context.pop(pid)
                        if fingerprints is not None:
                            fingerprints.pop(pid, None)
                for pid, (plugin, generation) in states.items():
                    current = self._plugins.get(pid)
                    enabled = self._enabled.get(pid, False)
                    if current is plugin and enabled and plugin.cache_generation == generation:
                        continue
                    context.pop(pid, None)
                    if fingerprints is not None:
                        fingerprints.pop(pid, None)
                    # Same live plugin, still enabled, cache invalidated (a
                    # config save): fetch it again rather than render the
                    # board without it. An absent variable prints template
                    # fallback text, a visible flip on a split-flap board.
                    # Disabled or replaced plugins stay out of this build.
                    if _retry_invalidated and current is plugin and enabled:
                        retry.append(pid)
            if retry:
                fresh_fingerprints: dict[str, str] | None = {} if fingerprints is not None else None
                fresh = self.build_template_context(
                    board,
                    plugin_ids=retry,
                    include_trigger_plugins=False,
                    fingerprints=fresh_fingerprints,
                    _retry_invalidated=False,
                )
                for pid in retry:
                    if pid in fresh:
                        context[pid] = fresh[pid]
                        if fingerprints is not None and fresh_fingerprints is not None and pid in fresh_fingerprints:
                            fingerprints[pid] = fresh_fingerprints[pid]
            return context

        # The identity of a fetch: one plugin ON one board geometry. The
        # in-flight registry, the circuit breaker and the timeout streaks all
        # key off it, so they agree on what "this fetch" means.
        board_key = (
            None
            if board is None
            else (
                board.device_type,
                board.rows,
                board.cols,
                getattr(getattr(board, "display", None), "key", None),
            )
        )

        # Calling-thread fast path for already-cached plugins. Dispatching a
        # fetch whose own cache is fresh costs a Future allocation, a queue
        # put, a worker wakeup, a condvar wait, a done-callback and three lock
        # round-trips — measured at 21x the cost of the in-memory dict read it
        # is wrapping. Serving those inline also means a fully-cached tick
        # never reaches ``futures_wait`` at all, so it can never pay
        # CONTEXT_BUILD_TIMEOUT_SECONDS for a plugin it was not going to talk
        # to. ``get_cached_plugin_data`` runs no plugin code and cannot block,
        # which is what makes it safe on the single service thread.
        #
        # Deliberately BEFORE the breaker gate: a slow plugin (an AI call that
        # takes tens of seconds against a 5 s budget) can run up its streak on
        # the one fetch every tick joins and get quarantined, then land a
        # moment later. Its answer is in the cache; hiding it for the whole
        # cooldown kept the board on the previous result for minutes.
        still_to_fetch: list[str] = []
        answered: list[str] = []
        for plugin_id in to_fetch:
            cached = self.get_cached_plugin_data(plugin_id, board)
            if cached is None:
                still_to_fetch.append(plugin_id)
                continue
            answered.append(plugin_id)
            if cached.available and cached.data:
                context[plugin_id] = cached.data
                if fingerprints is not None:
                    fingerprints[plugin_id] = cached.data_fingerprint()
        if answered:
            # Cached data is PROOF the plugin answered — a fetch this build
            # abandoned at the timeout still landed and filled the cache. Ending
            # its streak here is what keeps a merely slow data source out of the
            # quarantine the breaker reserves for wedged ones — and lifts that
            # quarantine if the streak already opened it.
            with self._inflight_lock:
                for plugin_id in answered:
                    self._fetch_timeouts.pop((plugin_id, board_key), None)
                    self._fetch_breaker_until.pop((plugin_id, board_key), None)
        to_fetch = still_to_fetch
        if not to_fetch:
            return current_context()

        # Circuit-breaker gate (issue #1884): a quarantined plugin with nothing
        # cached is dropped from this build entirely — not submitted, and
        # crucially not WAITED on. Skipping the wait is what removes the
        # per-render CONTEXT_BUILD_TIMEOUT_SECONDS stall a single wedged
        # referenced plugin used to impose on every tick.
        now = time.monotonic()
        with self._inflight_lock:
            quarantined = [pid for pid in to_fetch if self._fetch_breaker_until.get((pid, board_key), 0.0) > now]
            if quarantined:
                to_fetch = [pid for pid in to_fetch if self._fetch_breaker_until.get((pid, board_key), 0.0) <= now]
        # Not fetched, but its recent last result for this board still shows
        # (a slow AI fetch opens the breaker before it lands).
        for plugin_id in quarantined:
            self._serve_stale(plugin_id, board, context, fingerprints)
        if quarantined:
            logger.debug(
                "Skipping %d quarantined plugin(s) this render (fetch circuit breaker open): %s",
                len(quarantined),
                quarantined,
            )
        if not to_fetch:
            return context

        # One persistent bounded pool for every render (issue #1751); see the
        # module-level notes on PLUGIN_FETCH_MAX_WORKERS. The timeout below
        # still solely bounds how long a render waits — never how long a
        # plugin runs: an abandoned fetch finishes harmlessly on its worker
        # (nothing reads its result, and PluginBase caches it for the next
        # tick), occupying that worker until it returns. cancel() drops the
        # not_done futures that never started, so a saturated pool's backlog
        # cannot grow without bound; running fetches ignore cancel().
        executor = _get_fetch_executor()
        # In-flight dedupe (#1862 review): a fetch still pending from an
        # earlier build (same plugin, same board key) is JOINED — awaited
        # within this build's own wait budget — never resubmitted. Without
        # this, a wedged plugin gains one duplicate worker per tick until
        # the shared pool starves and every plugin's data dies board-wide.
        # A done future means the previous fetch finished; submit a fresh
        # one (fetch_plugin_data's own caching decides how fresh the data
        # actually is, exactly as before).
        futures: dict[Any, str] = {}
        submitted: list[tuple[tuple, Any]] = []
        with self._inflight_lock:
            for plugin_id in to_fetch:
                key = (plugin_id, board_key)
                future = self._inflight_fetches.get(key)
                if future is None or future.done():
                    future = executor.submit(self.fetch_plugin_data, plugin_id, board)
                    self._inflight_fetches[key] = future
                    submitted.append((key, future))
                futures[future] = plugin_id
        # Register cleanup callbacks OUTSIDE the lock: an already-completed
        # future runs its callback inline, which itself takes the lock.
        for key, future in submitted:
            future.add_done_callback(self._clear_inflight_entry(key))
        done, not_done = futures_wait(futures, timeout=CONTEXT_BUILD_TIMEOUT_SECONDS)

        if not_done:
            slow_ids = [futures[f] for f in not_done]
            logger.warning(
                f"{len(not_done)} plugin(s) did not complete within the "
                f"context-build timeout and will be skipped: {slow_ids}"
            )
            never_started = [futures[f] for f in not_done if f.cancel()]
            if never_started:
                logger.warning(
                    f"plugin-fetch pool saturated: {len(never_started)} fetch(es) never started "
                    f"({never_started}) — all {PLUGIN_FETCH_MAX_WORKERS} workers are occupied by "
                    f"slow or wedged plugin fetches"
                )
            # cancel() above already flipped the never-started futures to
            # CANCELLED, so what is left is the set that genuinely started and
            # is still running — the only set the breaker may hold against a
            # plugin (issue #1884).
            self._record_fetch_timeouts([f for f in not_done if not f.cancelled()], futures, board_key)
            # A plugin that is merely slow keeps its last result for THIS board
            # rather than vanishing: absent data makes a canvas draw its stored
            # content (an old snapshot) and a template print its fallback.
            for f in not_done:
                self._serve_stale(futures[f], board, context, fingerprints)

        if done:
            # A fetch that completed — with data, without data, or with an
            # error — is answering, so its consecutive-timeout streak ends and
            # any quarantine is lifted.
            with self._inflight_lock:
                for future in done:
                    self._fetch_timeouts.pop((futures[future], board_key), None)
                    self._fetch_breaker_until.pop((futures[future], board_key), None)

        for future in done:
            plugin_id = futures[future]
            try:
                result = future.result()
                if result.available and result.data:
                    context[plugin_id] = result.data
                    if fingerprints is not None:
                        fingerprints[plugin_id] = result.data_fingerprint()
            except Exception:
                logger.exception(f"Plugin {plugin_id} raised an error during context build")

        return current_context()

    def _serve_stale(self, plugin_id: str, board, context: dict, fingerprints: dict | None) -> None:
        """Put *plugin_id*'s last result for *board* into *context*, if recent.

        For a fetch this build abandoned at the timeout or skipped at the
        breaker gate; "recent" is :func:`src.plugins.base.stale_limit_seconds`. The fetch keeps
        running and refreshes the cache when it lands; until then the board
        keeps what it was showing. Without this the variable is absent, and a
        pixel canvas whose ``source`` is absent draws its stored ``content``
        (an old snapshot) instead (``src/canvas/evaluate.py``).
        """
        stale = self.get_cached_plugin_data(plugin_id, board, allow_stale=True)
        if stale is not None and stale.available and stale.data:
            context[plugin_id] = stale.data
            if fingerprints is not None:
                fingerprints[plugin_id] = stale.data_fingerprint()

    def _record_fetch_timeouts(self, running: list, futures: dict, board_key: tuple | None = None) -> None:
        """Charge one consecutive timeout to each plugin in *running*.

        Charged against ``(plugin_id, board_key)`` — the geometry whose fetch
        actually failed to answer — so a plugin that is wedged on one board
        size keeps serving every other size.

        Opens the circuit breaker for any plugin that reaches
        PLUGIN_FETCH_BREAKER_THRESHOLD, and writes off the pool worker its
        still-running fetch has taken hostage (once per future — a probe after
        the cooldown re-opens the breaker on the SAME future and must not be
        counted twice).
        """
        if not running:
            return
        opened: list[str] = []
        lost = 0
        deadline = time.monotonic() + PLUGIN_FETCH_BREAKER_COOLDOWN_SECONDS
        with self._inflight_lock:
            for future in running:
                plugin_id = futures[future]
                breaker_key = (plugin_id, board_key)
                count = self._fetch_timeouts.get(breaker_key, 0) + 1
                self._fetch_timeouts[breaker_key] = count
                if count < PLUGIN_FETCH_BREAKER_THRESHOLD:
                    continue
                self._fetch_breaker_until[breaker_key] = deadline
                opened.append(plugin_id)
                if not getattr(future, "_fb_worker_written_off", False):
                    future._fb_worker_written_off = True
                    lost += 1
        _write_off_fetch_workers(lost)
        if opened:
            logger.warning(
                "plugin-fetch circuit breaker OPEN for %s after %d consecutive context-build "
                "timeouts; skipping them for %.0fs so renders stop waiting on them",
                sorted(set(opened)),
                PLUGIN_FETCH_BREAKER_THRESHOLD,
                PLUGIN_FETCH_BREAKER_COOLDOWN_SECONDS,
            )

    def get_fetch_breaker_status(self) -> dict[str, dict[str, Any]]:
        """Report which plugins the fetch circuit breaker is holding back.

        Maps plugin_id -> ``{"consecutive_timeouts": int, "quarantined": bool,
        "cooldown_remaining_seconds": float}`` for every plugin with a live
        timeout streak. Empty when every data source is answering.

        The breaker's own bookkeeping is per ``(plugin_id, board_key)``; this
        report is per plugin because that is the unit a user recognises. A
        plugin wedged on one board geometry and healthy on another is reported
        by its WORST geometry — the deepest streak and the longest remaining
        cooldown — so "this data source is in trouble" is never hidden by a
        second board that happens to be fine.
        """
        now = time.monotonic()
        with self._inflight_lock:
            timeouts = dict(self._fetch_timeouts)
            until = dict(self._fetch_breaker_until)
        status: dict[str, dict[str, Any]] = {}
        for (plugin_id, board_key), count in timeouts.items():
            remaining = max(0.0, until.get((plugin_id, board_key), 0.0) - now)
            entry = status.setdefault(
                plugin_id,
                {"consecutive_timeouts": 0, "quarantined": False, "cooldown_remaining_seconds": 0.0},
            )
            entry["consecutive_timeouts"] = max(entry["consecutive_timeouts"], count)
            entry["quarantined"] = entry["quarantined"] or remaining > 0.0
            entry["cooldown_remaining_seconds"] = round(
                max(entry["cooldown_remaining_seconds"], remaining),
                1,
            )
        return status

    def build_template_contexts_for(
        self,
        boards: dict[str, BoardContext],
        plugin_ids: dict[str, Collection[str] | None] | None = None,
    ) -> dict[str, dict[str, Any]]:
        """Build one template context per distinct board.

        Used by batch rendering (e.g. the page-grid preview) where pages
        target different board sizes. Plugins may emit different data per
        board, so a single shared context would be incorrect; this fans out
        once per board instead of once per page, preserving efficiency.

        Args:
            boards: Mapping of a key (typically ``device_type``) to the
                :class:`BoardContext` to build a context for.
            plugin_ids: Optional per-key fetch filters (issue #1751): the
                value for a key is forwarded to
                :meth:`build_template_context`, so ``None`` (or a missing
                key) keeps fetch-all for that board.

        Returns:
            Mapping of the same keys to their rendered ``{plugin_id: data}``
            context dictionaries.
        """
        filters = plugin_ids or {}
        return {key: self.build_template_context(board, plugin_ids=filters.get(key)) for key, board in boards.items()}


def get_plugin_settings_schema(plugin_id: str, registry: Any = None) -> dict[str, Any] | None:
    """Read a base manifest without creating/initializing the global registry.

    Startup, removal and unavailable manifests fail closed in public projections.
    Service callers can supply their existing registry explicitly.
    """
    registry = registry if registry is not None else _registry
    if registry is None:
        return None
    manifest = registry.get_manifest(plugin_id.split(":", 1)[0])
    schema = getattr(manifest, "settings_schema", None)
    if not isinstance(schema, dict) or not isinstance(schema.get("properties", {}), dict):
        # Malformed manifests fail closed: their settings are withheld.
        return None
    return schema


def get_plugin_registry() -> PluginRegistry:
    """Get or create the global plugin registry singleton.

    Returns:
        The global PluginRegistry instance
    """
    global _registry
    if _registry is None:
        _registry = PluginRegistry()
        _registry.initialize()  # Load all plugins on first access
    return _registry


def plugin_registry_initialized() -> bool:
    """Whether the global registry has loaded its plugins (output plugins
    included) — without creating or loading it."""
    return _registry is not None and _registry._initialized


def reset_plugin_registry() -> None:
    """Reset the global plugin registry.

    Use this when you need to reinitialize the registry,
    e.g., in tests or after configuration changes.
    """
    global _registry
    _registry = None
    logger.info("Plugin registry reset")
