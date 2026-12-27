"""Base classes for FiestaBoard plugins.

All data plugins must inherit from :class:`PluginBase`.  Transition
plugins (frame-by-frame board animations) inherit from
:class:`TransitionPluginBase` instead.
"""

import contextlib
import hashlib
import json
import logging
import threading
from abc import ABC, abstractmethod
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime
from typing import TYPE_CHECKING, Any

from src.devices import BoardContext

from .manifest import MAX_TRANSITION_RUNTIME_SECONDS

if TYPE_CHECKING:
    from src.ai.plugin_api import AICompletion

logger = logging.getLogger(__name__)

# Cache key used when a plugin is fetched without a specific board (legacy
# callers, unit tests, non-adopting plugins). Keeps the per-board cache dicts
# uniform while preserving the historical board-agnostic behavior.
_DEFAULT_CACHE_KEY = "__default__"
_LAST_OAUTH_TOKEN_ATTR = "_fiestaboard_last_oauth_token"


_AI_EXPORTS = frozenset({"AICompletion", "AIError", "AINotConfiguredError", "AIProviderError", "AIRejectedError"})


def __getattr__(name: str) -> Any:
    """``from src.plugins.base import AIError`` (and friends) without importing src.ai up front."""
    if name in _AI_EXPORTS:
        from src.ai import plugin_api

        return getattr(plugin_api, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


def _remember_oauth_token(plugin: object, token: str | None) -> None:
    """Note the token a plugin was handed, so a later 401 report can name it."""
    if token:
        with contextlib.suppress(AttributeError):
            setattr(plugin, _LAST_OAUTH_TOKEN_ATTR, token)


DEFAULT_REFRESH_SECONDS = 300

#: How far past its refresh interval a cached result may still be served
#: while a slow or quarantined fetch is outstanding (see :func:`stale_limit_seconds`).
STALE_GRACE_SECONDS = 300


def stale_limit_seconds(interval: float) -> float:
    """The oldest a cached result may be when served stale (``allow_stale``)."""
    # One missed refresh, and never less than a slow fetch's 5 minutes of grace.
    return max(2 * interval, interval + STALE_GRACE_SECONDS)


MIN_REFRESH_SECONDS = 10
MAX_REFRESH_SECONDS = 86400


@dataclass
class PluginResult:
    """Result from a plugin data fetch operation.

    Attributes:
        available: Whether the plugin is available and configured
        data: The fetched data dictionary (raw data for template variables)
        error: Error message if fetch failed
        formatted_lines: Optional pre-formatted display lines (6 lines for board)
    """

    available: bool
    data: dict[str, Any] | None = None
    error: str | None = None
    formatted_lines: list[str] | None = None

    #: Memo for :meth:`data_fingerprint`. Deliberately a plain class attribute
    #: with NO annotation, so it is not a dataclass field: ``asdict`` (used by
    #: ``src/ops/results.py::serialize``) walks fields and would otherwise leak
    #: a ``_data_fingerprint`` key into API responses. Keeping it off the field
    #: list also keeps ``__eq__`` and ``__repr__`` unchanged, so two results
    #: with equal data stay equal whether or not either has been hashed.
    _data_fingerprint = None

    def data_fingerprint(self) -> str:
        """Stable hash of :attr:`data`, serialised at most once per result.

        The render short-circuit (issue #1883) needs to know whether a
        plugin's payload moved, not what it contains. Hashing here — once,
        on the object ``PluginBase`` caches and hands back to every consumer
        — means a cached plugin costs O(1) per board per tick instead of a
        full ``json.dumps`` of its payload per board per tick.

        Two threads racing to fill the memo both compute the same value, so
        no lock is needed.
        """
        fingerprint = self._data_fingerprint
        if fingerprint is None:
            payload = json.dumps(self.data, sort_keys=True, default=str, separators=(",", ":"))
            fingerprint = hashlib.blake2b(payload.encode("utf-8", "replace"), digest_size=16).hexdigest()
            self._data_fingerprint = fingerprint
        return fingerprint

    def to_dict(self) -> dict[str, Any]:
        """Convert to dictionary for API responses."""
        return {
            "available": self.available,
            "data": self.data,
            "error": self.error,
            "formatted_lines": self.formatted_lines,
        }


@dataclass
class TriggerResult:
    """Result from a plugin trigger check.

    Plugins that support event-based triggers return a list of these
    from ``check_triggers()``.  Only results with ``triggered=True``
    cause the board to display the associated message.

    Attributes:
        triggered: Whether this trigger has fired.
        trigger_id: Stable identifier for this trigger (used for dedup/dismiss).
        message: Simple text message to display on the board.
        formatted_lines: Pre-formatted display lines (6 lines for board).
        priority: Higher values take precedence when multiple triggers fire.
        duration_seconds: How long the triggered message should be shown.
        data: Raw data dict available for template rendering.
    """

    triggered: bool
    trigger_id: str = ""
    message: str | None = None
    formatted_lines: list[str] | None = None
    priority: int = 0
    duration_seconds: int = 30
    data: dict[str, Any] | None = None

    def to_dict(self) -> dict[str, Any]:
        """Convert to dictionary for API responses."""
        return {
            "triggered": self.triggered,
            "trigger_id": self.trigger_id,
            "message": self.message,
            "formatted_lines": self.formatted_lines,
            "priority": self.priority,
            "duration_seconds": self.duration_seconds,
            "data": self.data,
        }


@dataclass
class PluginInfo:
    """Plugin metadata from manifest.

    Attributes:
        id: Unique plugin identifier
        name: Human-readable name
        version: Semantic version string
        description: Short description
        author: Plugin author/maintainer
        repository: Source repository URL
        documentation: Path to README or docs
    """

    id: str
    name: str
    version: str
    description: str
    author: str = "Unknown"
    repository: str = ""
    documentation: str = "README.md"


class OptionsUnavailable(Exception):
    """The plugin ran but cannot produce options right now.

    Raise this for "ask me later" conditions — no API key configured yet, the
    upstream service is unreachable, a dependent field has not been chosen.
    It is *not* an error in the plugin; the UI turns it into a hint next to the
    field rather than a stack trace.
    """


@dataclass
class Option:
    """One selectable choice offered by :meth:`PluginBase.get_options`.

    Attributes:
        value: What gets stored in the plugin config. JSON scalars only —
            the value round-trips through config.json and the settings form.
        label: Human-readable text shown in the picker.
        description: Secondary line under the label.
        group: Optional heading the option is filed under.
        preview: Short sample of what this choice puts on the board.
        disabled: Show the option but refuse selection (e.g. unsupported).
        meta: Free-form extras for the widget; never persisted to config.
    """

    value: str | int | float | bool
    label: str
    description: str | None = None
    group: str | None = None
    preview: str | None = None
    disabled: bool = False
    meta: dict[str, Any] | None = None

    def __post_init__(self) -> None:
        # ``value`` is written verbatim into the plugin's stored config, so a
        # dict or list here becomes an un-comparable, un-dedupable blob that
        # only fails much later. Reject it where it is created.
        if not isinstance(self.value, str | int | float | bool):
            raise TypeError(f"Option.value must be a JSON scalar, got {type(self.value).__name__}")


@dataclass
class OptionsRequest:
    """A request for one field's choices.

    Attributes:
        options_id: Which catalog the field asked for (from the manifest's
            ``ui:options.options_id``).
        parent: Values of the fields this one ``depends_on``, so the plugin can
            scope the catalog (e.g. ``{"agency": "SF"}``).
        query: Free-text the user has typed, for server-side search.
        limit: Maximum number of options to return.
        cursor: Opaque continuation token from a previous result.
    """

    options_id: str
    parent: dict[str, Any] = field(default_factory=dict)
    query: str = ""
    limit: int = 200
    cursor: str | None = None


@dataclass
class OptionsResult:
    """The answer to an :class:`OptionsRequest`.

    Attributes:
        options: The choices to show.
        has_more: Whether more options exist beyond this page.
        cursor: Continuation token to pass back for the next page.
        total: Total catalog size when the plugin knows it.
        error: Human-readable reason the list is empty or partial.
    """

    options: list[Option] = field(default_factory=list)
    has_more: bool = False
    cursor: str | None = None
    total: int | None = None
    error: str | None = None


def normalise(result: "OptionsResult | list[Option]") -> "OptionsResult":
    """Coerce a plugin's ``get_options`` return value into an :class:`OptionsResult`.

    Most plugins have a small catalog and just want to return a list; paging
    and totals are the exception. Accepting both keeps the common case a
    one-liner without making every caller handle two shapes.
    """
    if isinstance(result, OptionsResult):
        return result
    return OptionsResult(options=list(result))


class PluginBase(ABC):
    """Abstract base class for all FiestaBoard plugins.

    Plugins must implement:
    - plugin_id property: Returns unique identifier matching manifest
    - fetch_data(): Returns PluginResult with data

    Plugins may optionally implement:
    - validate_config(): Validate configuration before use
    - get_formatted_display(): Return pre-formatted 6-line display
    - on_config_change(): Called when configuration is updated
    - cleanup(): Called when plugin is disabled/unloaded
    """

    def __init__(self, manifest: dict[str, Any]):
        """Initialize plugin with its manifest.

        Args:
            manifest: Parsed manifest.json dictionary
        """
        self._manifest = manifest
        self._config: dict[str, Any] = {}
        self._enabled = False
        # Per-board caches keyed by board.device_type (or _DEFAULT_CACHE_KEY).
        # A Flagship render must not serve its cached data to a Note render.
        self._cached_results: dict[str, PluginResult] = {}
        self._last_fetch_times: dict[str, datetime] = {}
        self._cache_lock = threading.Lock()
        self._cache_generation = 0
        # Thread-local holder for the board currently being rendered, so
        # build_template_context()'s ThreadPoolExecutor fan-out is safe.
        self._board_tls = threading.local()
        logger.debug(f"Plugin initialized: {self.plugin_id}")

    @property
    def board(self) -> BoardContext | None:
        """The board this plugin is currently rendering on, if any.

        Set transiently by the registry/render pipeline around a fetch via
        :meth:`get_data`. Plugins read this inside :meth:`fetch_data` or
        :meth:`get_formatted_display` to adapt content to the board's size.
        Returns ``None`` outside a board-scoped call (legacy paths, unit
        tests); plugins should treat ``None`` as "assume the default board".
        """
        return getattr(self._board_tls, "current", None)

    @contextmanager
    def _bound_board(self, board: BoardContext | None) -> Iterator[None]:
        """Bind *board* to ``self.board`` for the duration of the block.

        Restores any previously-bound board on exit so nested/reentrant
        renders (a plugin that triggers another render) don't corrupt the
        outer board.
        """
        previous = getattr(self._board_tls, "current", None)
        self._board_tls.current = board
        try:
            yield
        finally:
            self._board_tls.current = previous

    @property
    @abstractmethod
    def plugin_id(self) -> str:
        """Return unique plugin identifier.

        Must match the 'id' field in manifest.json.
        """

    @property
    def manifest(self) -> dict[str, Any]:
        """Return the plugin's manifest."""
        return self._manifest

    @property
    def info(self) -> PluginInfo:
        """Return plugin metadata from manifest."""
        return PluginInfo(
            id=self._manifest.get("id", self.plugin_id),
            name=self._manifest.get("name", self.plugin_id),
            version=self._manifest.get("version", "0.0.0"),
            description=self._manifest.get("description", ""),
            author=self._manifest.get("author", "Unknown"),
            repository=self._manifest.get("repository", ""),
            documentation=self._manifest.get("documentation", "README.md"),
        )

    @property
    def config(self) -> dict[str, Any]:
        """Return current plugin configuration."""
        return self._config

    @config.setter
    def config(self, value: dict[str, Any]) -> None:
        """Set plugin configuration."""
        old_config = self._config
        self._config = value
        if old_config != value:
            self.clear_cache()
            self.on_config_change(old_config, value)

    @property
    def enabled(self) -> bool:
        """Return whether plugin is enabled."""
        return self._enabled

    @enabled.setter
    def enabled(self, value: bool) -> None:
        """Set plugin enabled state."""
        if self._enabled != value:
            self._enabled = value
            if value:
                logger.info(f"Plugin enabled: {self.plugin_id}")
            else:
                logger.info(f"Plugin disabled: {self.plugin_id}")
                self.clear_cache()
                self.cleanup()

    @abstractmethod
    def fetch_data(self) -> PluginResult:
        """Fetch and return plugin data.

        This is the main method that plugins must implement.
        It should fetch data from external sources and return
        a PluginResult with the raw data for template variables.

        Returns:
            PluginResult with available=True and data if successful,
            or available=False and error message if failed.
        """

    def data_at(self, at: datetime) -> dict[str, Any] | None:
        """This plugin's data as it would be at the instant *at*, or ``None``.

        For a plugin whose data is a pure function of the clock (a clock or
        calendar plugin), so the schedule tester and the collection dry run
        (H8) can answer "which page at 3:00 PM tomorrow?" with that time's
        data. The default, ``None``, means the data cannot be time-shifted:
        callers keep the hub's current data. Never fetches anything.
        """
        return None

    def _get_refresh_schema(self) -> dict[str, Any] | None:
        """Get refresh_seconds property schema from the manifest, if defined."""
        schema = self._manifest.get("settings_schema", {})
        properties = schema.get("properties", {})
        return properties.get("refresh_seconds")

    @property
    def min_refresh_seconds(self) -> int | None:
        """Get the hard rate-limit floor from the manifest.

        This is the absolute minimum refresh interval enforced at runtime,
        regardless of user configuration.  Plugin developers set this via
        the top-level ``min_refresh_seconds`` field in manifest.json.
        Falls back to settings_schema ``minimum`` if the explicit field
        is absent.  Returns None when the plugin has no refresh_seconds.
        """
        refresh_schema = self._get_refresh_schema()
        if refresh_schema is None:
            return None
        explicit = self._manifest.get("min_refresh_seconds")
        if explicit is not None:
            return int(explicit)
        return refresh_schema.get("minimum", MIN_REFRESH_SECONDS)

    @property
    def live_data(self) -> bool:
        """Whether this plugin opts out of caching and serves fresh data every tick.

        Plugins that genuinely need fresh data on every render (clocks,
        animations, anything driven by ``now()``) set ``live_data: true``
        at the top level of ``manifest.json``.  When true, :meth:`get_data`
        skips the cache entirely and calls :meth:`fetch_data` on every call.

        Defaults to ``False`` -- the safer behavior -- so plugins that
        don't declare a refresh interval get a sensible default cache
        instead of hammering their data source on every poll tick.
        """
        return bool(self._manifest.get("live_data", False))

    @property
    def refresh_seconds(self) -> int | None:
        """Get the effective refresh interval in seconds.

        Resolution order:

        1. If the plugin's manifest declares ``live_data: true``, return
           ``None`` to signal "no cache" to :meth:`get_data`.
        2. If the manifest declares ``refresh_seconds`` in its
           ``settings_schema``, return the configured/default value
           (clamped to ``min_refresh_seconds``).
        3. Otherwise fall back to :data:`DEFAULT_REFRESH_SECONDS` so a
           plugin that forgot to declare a refresh interval still gets a
           reasonable cache instead of fetching fresh data on every tick.
        """
        if self.live_data:
            return None
        refresh_schema = self._get_refresh_schema()
        if refresh_schema is None:
            return DEFAULT_REFRESH_SECONDS
        default = refresh_schema.get("default", DEFAULT_REFRESH_SECONDS)
        value = self._config.get("refresh_seconds", default)
        floor = self.min_refresh_seconds
        if floor is not None and isinstance(value, int | float) and value < floor:
            logger.warning(f"Plugin {self.plugin_id}: refresh_seconds {value} is below hard minimum {floor}, clamping")
            return floor
        return value

    def get_data(self, board: BoardContext | None = None) -> PluginResult:
        """Get plugin data with automatic caching based on refresh_seconds.

        Behavior is controlled by the manifest:

        * ``live_data: true`` -- bypass the cache entirely (every call
          invokes :meth:`fetch_data`).  Use this for clocks/animations
          where stale data is wrong by definition.
        * ``settings_schema.properties.refresh_seconds`` declared -- cache
          results for the configured interval.
        * Neither declared -- cache results for
          :data:`DEFAULT_REFRESH_SECONDS` (5 minutes).  This is the safer
          default for random/static-ish data sources.

        Args:
            board: The board being rendered on. Bound to ``self.board`` for
                the duration of the fetch so the plugin can adapt content.
                Caching is keyed by ``board.device_type`` so different board
                sizes don't share results. ``None`` preserves the historical
                board-agnostic behavior.

        Returns:
            PluginResult with data or error
        """
        with self._bound_board(board):
            return self._get_data_for_board(board)

    def _get_data_for_board(self, board: BoardContext | None) -> PluginResult:
        """Caching logic for :meth:`get_data`, run with *board* already bound."""
        interval = None if self.live_data else self.refresh_seconds
        key = self._cache_key(board)

        with self._cache_lock:
            generation = self._cache_generation
            cached = self._cached_results.get(key)
            last_fetch = self._last_fetch_times.get(key)
            if interval is not None and cached is not None and last_fetch is not None:
                age = (datetime.now() - last_fetch).total_seconds()
                if age < interval:
                    logger.debug(f"Using cached data for {self.plugin_id}[{key}] (age: {age:.0f}s < {interval}s)")
                    return cached

        result = self.fetch_data()

        with self._cache_lock:
            # Provider work runs unlocked. A config change or disable may
            # have cleared the cache while it ran; that result must neither
            # refill the cache nor escape to the renderer (including live data).
            if generation != self._cache_generation:
                return PluginResult(available=False, error="Plugin data invalidated during fetch")
            if interval is not None and result.available:
                self._cached_results[key] = result
                self._last_fetch_times[key] = datetime.now()

        return result

    def cached_result(self, board: BoardContext | None = None, *, allow_stale: bool = False) -> PluginResult | None:
        """Return this plugin's cached result for *board* if it is still fresh.

        A pure dict lookup under ``_cache_lock``: it never calls
        :meth:`fetch_data`, never touches the network, and never blocks on
        plugin code, so a caller may use it on a latency-sensitive thread to
        decide whether a fetch needs dispatching at all (issue #1751 follow-up).

        *allow_stale* also returns an expired result younger than
        :func:`stale_limit_seconds`: what to show while a slow or quarantined
        refresh is outstanding. Older than that it is ``None`` as usual, so a
        wedged source cannot hold time-sensitive data on a board forever.

        Returns ``None`` for "you must fetch" — including for live-data
        plugins and plugins with no refresh interval, which have no cache by
        definition. It never means "this plugin has no data".
        """
        if self.live_data:
            return None
        interval = self.refresh_seconds
        if interval is None:
            return None
        key = self._cache_key(board)
        with self._cache_lock:
            cached = self._cached_results.get(key)
            last_fetch = self._last_fetch_times.get(key)
        if cached is None or last_fetch is None:
            return None
        limit = stale_limit_seconds(interval) if allow_stale else interval
        if (datetime.now() - last_fetch).total_seconds() >= limit:
            return None
        return cached

    def last_result(self, board: BoardContext | None = None) -> tuple[PluginResult, datetime] | None:
        """This plugin's last cached result for *board* and when it was fetched,
        **however old** (a template preview's cached data, H6).

        A pure dict read, like :meth:`cached_result`. ``None`` when there is no
        result yet, and always for a ``live_data`` plugin or one without a
        refresh interval: those compute on every render and keep no cache.
        """
        if self.live_data or self.refresh_seconds is None:
            return None
        key = self._cache_key(board)
        with self._cache_lock:
            cached = self._cached_results.get(key)
            last_fetch = self._last_fetch_times.get(key)
        if cached is None or last_fetch is None:
            return None
        return cached, last_fetch

    @staticmethod
    def _cache_key(board: BoardContext | None) -> str:
        """Cache key for a board: :attr:`BoardContext.key`, or the default sentinel.

        Keyed on board *size* (not color/name) so the cache holds at most one
        entry per distinct board geometry, not per physical board, plus what
        the display draws (two boards of one size can draw differently: a
        split-flap and an LED panel, or one LED board in another text size).
        A board's size can change at runtime, so a result cached for the old
        size is never served for the new one.
        """
        if board is None:
            return _DEFAULT_CACHE_KEY
        if isinstance(board, BoardContext):
            return board.key
        # A board-shaped stand-in (a test double): the same rule, by hand.
        return BoardContext(
            board.device_type, rows=board.rows, cols=board.cols, display=getattr(board, "display", None)
        ).key

    @property
    def cache_generation(self) -> int:
        """Invalidation token for callers that assemble results asynchronously."""
        with self._cache_lock:
            return self._cache_generation

    def clear_cache(self) -> None:
        """Clear all cached data, forcing a fresh fetch on the next get_data() call.

        Wipes every per-board variant so a config change or disable can't
        leave stale data cached for any board size. In-flight results from
        before this call are discarded, including results that are not cached.
        """
        with self._cache_lock:
            self._cache_generation += 1
            self._cached_results.clear()
            self._last_fetch_times.clear()

    def _validate_refresh_seconds(self, config: dict[str, Any]) -> list[str]:
        """Validate refresh_seconds against the manifest schema bounds.

        Uses the hard floor from ``min_refresh_seconds`` (which considers
        the top-level manifest field first, then the schema minimum).
        """
        errors: list[str] = []
        refresh_schema = self._get_refresh_schema()

        if refresh_schema is None or "refresh_seconds" not in config:
            return errors

        value = config["refresh_seconds"]
        floor = self.min_refresh_seconds or MIN_REFRESH_SECONDS
        maximum = refresh_schema.get("maximum", MAX_REFRESH_SECONDS)

        if not isinstance(value, int | float):
            errors.append("Refresh interval must be a number")
        elif value < floor:
            errors.append(f"Refresh interval must be at least {floor} seconds")
        elif value > maximum:
            errors.append(f"Refresh interval must not exceed {maximum} seconds")

        return errors

    def validate_config(self, config: dict[str, Any]) -> list[str]:
        """Validate configuration before use.

        Override this method to add custom validation logic.

        Args:
            config: Configuration dictionary to validate

        Returns:
            List of error messages (empty if valid)
        """
        return []

    def get_formatted_display(self) -> list[str] | None:
        """Return pre-formatted 6-line display.

        Override this method to provide a default formatted display.
        This is used when showing the plugin as a "single" page type.

        Returns:
            List of 6 strings for board display, or None to use
            the template system for formatting.
        """
        return None

    def on_config_change(self, old_config: dict[str, Any], new_config: dict[str, Any]) -> None:
        """Called when configuration is updated.

        Override this method to handle configuration changes,
        e.g., to reset caches or reconnect to services.

        Args:
            old_config: Previous configuration
            new_config: New configuration
        """
        logger.debug(f"Config changed for {self.plugin_id}")

    def cleanup(self) -> None:  # noqa: B027 — optional override hook, intentionally empty
        """Called when plugin is disabled or unloaded.

        Override this method to clean up resources, close connections, etc.
        """

    def resolve_config_variables(
        self,
        extra_variables: dict[str, str] | None = None,
        timezone: str | None = None,
    ) -> dict[str, Any]:
        """Return a copy of the plugin config with ``{{variable}}`` patterns resolved.

        Built-in system variables (date, year, month, day, hour, minute,
        timestamp, etc.) are always available.  Additional variables can be
        supplied via *extra_variables* (e.g. cross-plugin references).

        The original ``self.config`` is **never** mutated.

        Args:
            extra_variables: Optional mapping of additional variable names
                to string values.  These take precedence over built-in
                variables when names collide.
            timezone: Optional IANA timezone name for date/time variables.

        Returns:
            A new configuration dictionary with variables resolved.
        """
        from .config_interpolation import get_builtin_variables, interpolate_config

        variables = get_builtin_variables(timezone=timezone)
        if extra_variables:
            variables.update(extra_variables)

        return interpolate_config(self._config, variables)

    def get_resolved_config_value(
        self,
        key: str,
        default: Any = None,
        extra_variables: dict[str, str] | None = None,
        timezone: str | None = None,
    ) -> Any:
        """Return a single config value from a resolved copy (see ``resolve_config_variables``)."""
        resolved = self.resolve_config_variables(extra_variables=extra_variables, timezone=timezone)
        return resolved.get(key, default)

    def get_url(
        self,
        key: str = "url",
        default: str = "",
        extra_variables: dict[str, str] | None = None,
        timezone: str | None = None,
    ) -> str:
        """Return a string setting with ``{{variable}}`` patterns resolved.

        Intended for HTTP endpoint fields (e.g. Generic Data ``url``). Non-string
        values fall back to *default*.
        """
        raw = self.get_resolved_config_value(
            key,
            default=default,
            extra_variables=extra_variables,
            timezone=timezone,
        )
        if raw is None:
            return default
        if isinstance(raw, str):
            return raw
        return default

    def get_variables_schema(self) -> dict[str, Any]:
        """Return the variables schema from manifest.

        Returns:
            Variables schema dictionary for the template engine.
        """
        return self._manifest.get("variables", {})

    def get_max_lengths(self) -> dict[str, int]:
        """Return the max lengths from manifest.

        Returns:
            Dictionary mapping variable names to max character lengths.
        """
        return self._manifest.get("max_lengths", {})

    def get_settings_schema(self) -> dict[str, Any]:
        """Return the settings JSON schema from manifest.

        Returns:
            JSON Schema for the plugin's settings form.
        """
        return self._manifest.get("settings_schema", {})

    @property
    def supports_triggers(self) -> bool:
        """Whether this plugin supports event-based triggers.

        Determined by the ``supports_triggers`` flag in the plugin manifest.
        """
        return bool(self._manifest.get("supports_triggers", False))

    def receive_payload(self, payload: dict[str, Any], headers: dict[str, str], raw_body: bytes = b"") -> None:
        """Handle an incoming webhook payload pushed to this plugin.

        Override this in plugins that accept push data from external systems.
        Raise ``PermissionError`` for signature validation failures (→ HTTP 403),
        ``ValueError`` for bad request data (→ HTTP 400).
        The default implementation raises ``NotImplementedError`` (→ HTTP 405).
        """
        raise NotImplementedError(f"Plugin {self.plugin_id} does not support receive")

    def get_options(self, request: "OptionsRequest") -> "OptionsResult | list[Option]":
        """Browse this plugin's upstream catalog so the user can pick from it.

        Override this in plugins whose settings schema declares
        ``"ui:widget": "remote-options"`` on a field. The manifest's
        ``ui:options.options_id`` selects which catalog is being asked for;
        one method serves them all via ``request.options_id``.

        **This is not** :meth:`fetch_data`. ``fetch_data`` returns board content
        for items the user has *already* selected. ``get_options`` browses the
        whole upstream catalog so the user can select something new — it runs
        while the settings dialog is open, on every keystroke in a search box,
        for a plugin that may not be configured yet.

        That leads to four rules:

        * **Be safe when disabled or unconfigured.** The method is called on a
          throwaway instance with the draft config applied, whether or not the
          plugin is enabled. Raise :class:`OptionsUnavailable` rather than
          assuming credentials exist.
        * **Set a timeout on every outbound call.** A hung request here blocks
          a UI interaction, not a background poll.
        * **Do not mutate persisted state.** No config writes, no cache
          priming, no starting background threads or connections.
        * **Raise** :class:`OptionsUnavailable` for "cannot answer right now"
          (not configured, upstream down); let genuine bugs raise normally.

        Return either an :class:`OptionsResult` or a bare ``list[Option]`` —
        :func:`normalise` accepts both.

        Args:
            request: Which catalog to browse, plus query/paging context.

        Returns:
            An :class:`OptionsResult`, or a plain list of :class:`Option`.

        Raises:
            OptionsUnavailable: The plugin cannot answer right now.
            NotImplementedError: The plugin offers no remote options (default).

        The default answers ``options_id == "ai_providers"`` with
        :meth:`ai_provider_options`, so a manifest can offer FiestaBot's AI
        providers without any code. An override that serves its own ids
        returns ``super().get_options(request)`` for the rest.
        """
        from src.ai.plugin_api import AI_PROVIDERS_OPTIONS_ID

        if request.options_id == AI_PROVIDERS_OPTIONS_ID:
            return self.ai_provider_options(request)
        raise NotImplementedError(f"Plugin {self.plugin_id} does not provide options")

    def check_triggers(self) -> list["TriggerResult"]:
        """Check whether any event-based triggers should fire.

        Plugins that support triggers override this method to evaluate
        conditions and return one or more :class:`TriggerResult` objects.
        Only results where ``triggered`` is ``True`` will be activated.

        The method is called periodically by the trigger service.

        Returns:
            List of TriggerResult objects (empty by default).
        """
        return []

    def fire_trigger(self, trigger: "TriggerResult") -> None:
        """Immediately submit a trigger to the active :class:`TriggerService`.

        Intended for **push-driven** plugins -- typically those overriding
        :meth:`receive_payload` -- that need to surface an event as soon as
        a webhook arrives instead of waiting for the next polling tick or
        re-implementing ``check_triggers``.

        The method is a no-op when:

        * the plugin's manifest does not declare ``supports_triggers: true``
          (the trigger system is intentionally opt-in), or
        * the supplied :class:`TriggerResult` has ``triggered=False`` (matches
          the behaviour of :meth:`TriggerService.check_plugin_triggers`).

        Triggers that the user has dismissed are still suppressed by the
        :class:`TriggerService`; ``fire_trigger`` simply delegates and does
        not bypass user overrides.

        Args:
            trigger: The :class:`TriggerResult` to enqueue.  When ``trigger_id``
                is omitted the plugin id is used as a fallback so simple
                webhook handlers can fire-and-forget.
        """
        if not self.supports_triggers:
            logger.debug(
                "fire_trigger called on plugin %s which does not declare supports_triggers; ignoring",
                self.plugin_id,
            )
            return

        if not getattr(trigger, "triggered", False):
            logger.debug(
                "fire_trigger received a non-fired TriggerResult from %s; ignoring",
                self.plugin_id,
            )
            return

        # Default trigger_id to the plugin id so naive callers
        # (``self.fire_trigger(TriggerResult(triggered=True, message="..."))``)
        # don't end up colliding on an empty string in the service dict.
        if not trigger.trigger_id:
            trigger.trigger_id = self.plugin_id

        try:
            # Local import keeps the plugin base independent of the triggers
            # subpackage at import time (avoids a circular import — the
            # service module imports PluginBase).
            from src.triggers.service import get_trigger_service
        except Exception:
            logger.exception(
                "fire_trigger could not import TriggerService for plugin %s",
                self.plugin_id,
            )
            return

        service = get_trigger_service()
        service.activate_trigger(self.plugin_id, trigger)

    def get_env_vars(self) -> list[dict[str, Any]]:
        """Return required/optional environment variables from manifest.

        Returns:
            List of env var definitions with name, required, description.
        """
        return self._manifest.get("env_vars", [])

    # ── FiestaBot's AI providers (FiestaBoard 9.11.0) ──────────────────────────

    def ai_complete(
        self,
        messages: "str | list[dict[str, str]]",
        *,
        provider_id: str | None = None,
        model: str | None = None,
        temperature: float | None = None,
        max_tokens: int | None = None,
        json: bool = False,
        timeout: float = 60.0,
    ) -> "AICompletion":
        """Ask one of the AI providers set up in Settings → AI Providers.

        Uses what FiestaBot uses: the provider's protocol (``openai``,
        ``anthropic``, ``openai_responses``), its pasted key or its sign-in
        token (OpenRouter, Hugging Face, ChatGPT). A plugin never needs its own
        AI setup. Blocks until the answer arrives; safe from ``fetch_data``.

        Args:
            messages: A prompt string (one user message), or a list of
                ``{"role": "system"|"user"|"assistant", "content": str}``.
            provider_id: A provider id (e.g. from an ``ai_providers`` picker
                field); ``None`` or ``""`` means FiestaBot's default provider.
            model: A model id; ``None`` means the provider's default model, or
                the first model it lists when none is saved (as FiestaBot's
                chat does for a provider added with Sign in).
            temperature: Defaults to 0.7; capped at 1.0 for Anthropic.
            max_tokens: Defaults to 1500.
            json: Ask for one JSON object and parse it into ``result.data``.
            timeout: Seconds to wait for the provider.

        Returns:
            An :class:`~src.ai.plugin_api.AICompletion`: ``.text``, ``.model``,
            ``.provider_id``, ``.usage``, ``.data``; ``str(result)`` is the text.

        Raises:
            AINotConfiguredError: AI is turned off, no provider is set up, the
                ``provider_id`` is unknown, or the provider has no model saved
                and lists none.
            AIRejectedError: The key or sign-in was refused, or the user must
                sign in again. A signed-in provider's 401 is retried once with
                a refreshed token before this is raised.
            AIProviderError: Unreachable, an error answer, an empty reply, or
                (``json=True``) a reply that is not a JSON object.
            ValueError: *messages* is malformed.

        All three errors subclass ``AIError``; import them from
        ``src.plugins.base`` or ``src.ai.plugin_api``. A plugin that must run on
        cores before 9.11.0 guards with ``getattr(self, "ai_complete", None)``.
        """
        from src.ai import plugin_api

        return plugin_api.complete(
            messages,
            provider_id=provider_id or None,
            model=model or None,
            temperature=temperature,
            max_tokens=max_tokens,
            json=json,
            timeout=timeout,
        )

    async def ai_complete_async(
        self,
        messages: "str | list[dict[str, str]]",
        *,
        provider_id: str | None = None,
        model: str | None = None,
        temperature: float | None = None,
        max_tokens: int | None = None,
        json: bool = False,
        timeout: float = 60.0,
    ) -> "AICompletion":
        """:meth:`ai_complete` for async code."""
        from src.ai import plugin_api

        return await plugin_api.complete_async(
            messages,
            provider_id=provider_id or None,
            model=model or None,
            temperature=temperature,
            max_tokens=max_tokens,
            json=json,
            timeout=timeout,
        )

    def ai_providers(self) -> list[dict[str, Any]]:
        """FiestaBot's AI providers without secrets; empty while AI is off.

        Each is ``{id, name, protocol, model, models, default, sign_in}``.
        """
        from src.ai import plugin_api

        return plugin_api.providers()

    def ai_provider_options(self, request: "OptionsRequest") -> "OptionsResult":
        """Options for an ``ai_providers`` picker field: every provider, every protocol.

        Raises :class:`OptionsUnavailable` while AI is off or none is set up.
        """
        from src.ai import plugin_api

        return plugin_api.provider_options(request)

    def get_oauth_token(self) -> str | None:
        """Return an access token for the provider in the manifest's ``oauth`` block.

        The platform runs the sign-in and keeps the token fresh; a plugin only
        ever asks for the current one, each time it fetches. ``None`` means the
        user has not connected (or has to reconnect), in which case return
        ``PluginResult(available=False, error=...)`` instead of calling the
        provider. Each plugin instance has its own connection.

        Returns:
            The access token to send as ``Authorization: Bearer <token>``, or
            ``None``.
        """
        from src.oauth.service import get_oauth_service

        token = get_oauth_service().access_token_for(self)
        _remember_oauth_token(self, token)
        return token

    def report_oauth_rejected(self, token: str | None = None) -> str | None:
        """Tell the platform the provider refused the token from :meth:`get_oauth_token`.

        Call it when the provider answers 401 (or its equivalent). The platform
        refreshes the token once if it can and returns the new one: retry the
        request once with it. ``None`` means the user has to sign in again
        (the settings say so); return ``PluginResult(available=False, ...)``.

        Added in FiestaBoard 9.11.0. A plugin that must also run on older cores
        guards the call with ``getattr(self, "report_oauth_rejected", None)``.

        Args:
            token: The token the refused request carried. Defaults to the one
                this plugin was last given; when another request has already
                replaced it, the newer token comes back and nothing is marked.
        """
        from src.oauth.service import get_oauth_service

        sent = token or getattr(self, _LAST_OAUTH_TOKEN_ATTR, None)
        new_token = get_oauth_service().report_rejected_for(self, sent)
        _remember_oauth_token(self, new_token)
        return new_token

    def exchange_oauth_token(self, token: dict[str, Any]) -> dict[str, Any] | None:
        """Optional hook: swap the token a sign-in produced before it is stored.

        Called once after every successful sign-in, with ``{"access_token",
        "refresh_token", "expires_at", "scopes"}`` (``expires_at`` is epoch
        seconds or ``None``). Return ``None`` to keep that token, or
        ``{"access_token", "expires_in"?, "refresh_token"?}`` to store instead
        (Meta: trade the 1-hour token for a 60-day one). A missing
        ``refresh_token`` keeps the provider's. An exception keeps the
        sign-in token. Must not call :meth:`get_oauth_token`.

        Added in FiestaBoard 9.11.0; older cores never call it.
        """
        return None

    def refresh_oauth_token(self, token: dict[str, Any]) -> dict[str, Any] | None:
        """Optional hook: renew the stored token the provider's own way.

        Called when the stored token is within a minute of ``expires_at``,
        before the platform's standard ``refresh_token`` grant, with the same
        dict as :meth:`exchange_oauth_token`. Return ``None`` to let the
        platform refresh as usual (or, with no refresh token, keep serving the
        token until it expires), or a replacement in the same shape that
        hook returns. An exception counts as a failed refresh: the current
        token is served until it expires. Must not call
        :meth:`get_oauth_token`.

        Added in FiestaBoard 9.11.0; older cores never call it.
        """
        return None


# Defaults for transition plugin manifest's transition_settings block.
DEFAULT_TRANSITION_INTERRUPTIBLE = True
DEFAULT_TRANSITION_MIN_INTERVAL_MS = 50
DEFAULT_TRANSITION_MAX_FRAMES = 500
DEFAULT_TRANSITION_MAX_RUNTIME_SECONDS = 120


# Type alias documenting the (frame_grid, delay_ms_before_next) tuple a
# transition plugin yields.  A grid is a list of rows of character codes;
# delay_ms is how long the runner should wait after sending this frame
# before pulling the next one from the iterator (clamped to the manifest's
# min_interval_ms floor).
TransitionFrame = tuple[list[list[int]], int]


class TransitionPluginBase(ABC):
    """Abstract base class for transition plugins.

    Transition plugins produce a *sequence* of board frames that move the
    display from one grid (``from_grid``) to another (``to_grid``).  They
    are driven by the host's :class:`~src.transitions.runner.TransitionRunner`,
    which calls :meth:`generate_frames` and sends each yielded frame to the
    board with an interruptible sleep between them.

    Unlike :class:`PluginBase`, transition plugins do not return template
    variables, do not have a refresh cadence, and have no triggers.  They
    are configured solely via their own ``settings_schema``; other plugins
    cannot influence transition behavior.

    Subclasses must implement:
      * :attr:`plugin_id`
      * :meth:`generate_frames`

    Optional hooks:
      * :meth:`validate_config`
      * :meth:`on_config_change`
      * :meth:`cleanup`
    """

    def __init__(self, manifest: dict[str, Any]):
        """Initialize the transition plugin with its manifest dict."""
        self._manifest = manifest
        self._config: dict[str, Any] = {}
        self._enabled = False
        logger.debug(f"TransitionPlugin initialized: {self.plugin_id}")

    @property
    @abstractmethod
    def plugin_id(self) -> str:
        """Return unique plugin identifier (must match manifest ``id``)."""

    @property
    def manifest(self) -> dict[str, Any]:
        """Return the plugin's raw manifest dictionary."""
        return self._manifest

    @property
    def info(self) -> PluginInfo:
        """Return plugin metadata extracted from the manifest."""
        return PluginInfo(
            id=self._manifest.get("id", self.plugin_id),
            name=self._manifest.get("name", self.plugin_id),
            version=self._manifest.get("version", "0.0.0"),
            description=self._manifest.get("description", ""),
            author=self._manifest.get("author", "Unknown"),
            repository=self._manifest.get("repository", ""),
            documentation=self._manifest.get("documentation", "README.md"),
        )

    @property
    def config(self) -> dict[str, Any]:
        """Return current plugin configuration."""
        return self._config

    @config.setter
    def config(self, value: dict[str, Any]) -> None:
        old_config = self._config
        self._config = value
        if old_config != value:
            self.on_config_change(old_config, value)

    @property
    def enabled(self) -> bool:
        """Return whether the plugin is enabled."""
        return self._enabled

    @enabled.setter
    def enabled(self, value: bool) -> None:
        if self._enabled != value:
            self._enabled = value
            if value:
                logger.info(f"TransitionPlugin enabled: {self.plugin_id}")
            else:
                logger.info(f"TransitionPlugin disabled: {self.plugin_id}")
                self.cleanup()

    def get_settings_schema(self) -> dict[str, Any]:
        """Return the JSON schema for the plugin's settings form."""
        return self._manifest.get("settings_schema", {})

    @property
    def supports_triggers(self) -> bool:
        """Transition plugins never fire event triggers."""
        return False

    def _validate_refresh_seconds(self, config: dict[str, Any]) -> list[str]:
        """Transition plugins have no refresh cadence; nothing to validate."""
        return []

    @property
    def transition_settings(self) -> dict[str, Any]:
        """Return the merged ``transition_settings`` block from manifest.

        Falls back to module-level defaults for any missing keys so callers
        always get a fully populated dict.
        """
        raw = self._manifest.get("transition_settings", {}) or {}
        interruptible = bool(raw.get("interruptible", DEFAULT_TRANSITION_INTERRUPTIBLE))
        max_runtime = int(raw.get("max_runtime_seconds", DEFAULT_TRANSITION_MAX_RUNTIME_SECONDS))
        if not interruptible:
            # Clamped to the manifest ceiling (#1868 review) even when the
            # manifest skipped validation: a non-interruptible transition
            # ignores enqueue-time preemption, so an uncapped runtime would
            # hold a board's send worker past every wait budget.
            # Interruptible transitions are preempted at enqueue and may run
            # long (quiet_library: 1800s).
            max_runtime = min(max_runtime, MAX_TRANSITION_RUNTIME_SECONDS)
        return {
            "interruptible": interruptible,
            "min_interval_ms": int(raw.get("min_interval_ms", DEFAULT_TRANSITION_MIN_INTERVAL_MS)),
            "max_frames": int(raw.get("max_frames", DEFAULT_TRANSITION_MAX_FRAMES)),
            "max_runtime_seconds": max_runtime,
        }

    @abstractmethod
    def generate_frames(
        self,
        from_grid: list[list[int]],
        to_grid: list[list[int]],
        device: Any,
        config: dict[str, Any],
    ) -> Iterator[TransitionFrame]:
        """Yield (frame_grid, delay_ms) tuples driving the transition.

        The runner sends each ``frame_grid`` to the board, then waits
        ``delay_ms`` (clamped to ``min_interval_ms``) before pulling the
        next frame.  The runner also enforces ``max_frames`` and
        ``max_runtime_seconds`` caps from the manifest -- if the generator
        exceeds either, the runner aborts and snaps the board to
        ``to_grid``.

        Args:
            from_grid: The grid currently displayed on the board.  May be
                a blank grid if the previous state is unknown.
            to_grid: The target grid the transition is moving toward.
            device: The :class:`~src.devices.BoardContext` for the
                target board (carries rows/cols).
            config: The resolved plugin config dict (already merged with
                schema defaults by the caller).

        Yields:
            ``(grid, delay_ms_before_next)`` tuples.  The final frame need
            not equal ``to_grid`` -- the runner always sends ``to_grid``
            once the generator is exhausted to guarantee the board lands
            on the exact target.
        """

    def validate_config(self, config: dict[str, Any]) -> list[str]:
        """Validate a config dict.  Override to add custom checks.

        Returns:
            List of error messages (empty if valid).
        """
        return []

    def on_config_change(self, old_config: dict[str, Any], new_config: dict[str, Any]) -> None:
        """Hook called when config changes.  Override to react."""
        logger.debug(f"Config changed for transition plugin {self.plugin_id}")

    def cleanup(self) -> None:  # noqa: B027 - intentional optional override
        """Hook called when the plugin is disabled or unloaded."""
