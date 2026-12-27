"""JSON file-based storage for schedule entries.

Provides simple persistence for schedule configurations that survives restarts.
Includes schema versioning and automatic migration on startup.
"""

import json
import logging
import threading
import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from src.pages.storage import PageRevisionConflict
from src.storage.json_store import JsonStore

from .models import DEFAULT_BOARD_ID, ScheduleEntry

logger = logging.getLogger(__name__)

CURRENT_SCHEMA_VERSION = 2

_LEGACY_CAROUSEL_PREFIX = "carousel:"
_COLLECTION_PREFIX = "collection:"


def _rewrite_carousel_ref(ref: str | None) -> tuple[str | None, bool]:
    """Rewrite a single ``carousel:<uuid>`` reference to ``collection:<uuid>``.

    Returns ``(new_ref, changed)``. Non-carousel and falsy refs pass through.
    """
    if isinstance(ref, str) and ref.startswith(_LEGACY_CAROUSEL_PREFIX):
        return _COLLECTION_PREFIX + ref[len(_LEGACY_CAROUSEL_PREFIX) :], True
    return ref, False


def _migrate_v0_to_v1(data: dict) -> int:
    """Migration 0 -> 1: introduce recurrence_type field (defaults to 'weekly').

    Pre-existing entries had no recurrence concept, so they all map to weekly.
    Date-override fields default to None and don't need to be written explicitly,
    but we set recurrence_type so reload + resave produces consistent JSON.
    """
    migrated = 0
    for entry in data.get("schedules", []) or []:
        if "recurrence_type" not in entry:
            entry["recurrence_type"] = "weekly"
            migrated += 1
    return migrated


def _migrate_v1_to_v2(data: dict) -> int:
    """Migration 1 -> 2: rewrite ``carousel:<uuid>`` refs to ``collection:<uuid>``.

    Walks every persisted ``page_id`` slot (per-schedule, board defaults,
    legacy global default) and rewrites in place. Returns the total number
    of references rewritten.
    """
    rewrites = 0

    for schedule in data.get("schedules", []) or []:
        new_ref, changed = _rewrite_carousel_ref(schedule.get("page_id"))
        if changed:
            schedule["page_id"] = new_ref
            rewrites += 1

    default_ref, changed = _rewrite_carousel_ref(data.get("default_page_id"))
    if changed:
        data["default_page_id"] = default_ref
        rewrites += 1

    board_defaults = data.get("default_page_by_board") or {}
    for board_id, page_ref in list(board_defaults.items()):
        new_ref, changed = _rewrite_carousel_ref(page_ref)
        if changed:
            board_defaults[board_id] = new_ref
            rewrites += 1
    if board_defaults:
        data["default_page_by_board"] = board_defaults

    return rewrites


MIGRATIONS: list[tuple[int, Callable[[dict], int]]] = [
    (1, _migrate_v0_to_v1),
    (2, _migrate_v1_to_v2),
]


class ScheduleRevisionConflict(PageRevisionConflict):
    def __init__(self):
        ValueError.__init__(
            self, "Schedule changed since it was loaded. Reload the schedule before saving or deleting."
        )


class DefaultPageRevisionConflict(PageRevisionConflict):
    def __init__(self):
        ValueError.__init__(
            self,
            "Default page or board settings changed since they were loaded. Reload before changing the default page.",
        )


def _is_schedules_document(data: Any) -> bool:
    return isinstance(data, dict) and isinstance(data.get("schedules", []), list)


class ScheduleStorage:
    """JSON file-based storage for schedule entries.

    Stores schedules and default page configuration in a JSON file for
    simple persistence. Thread-safe for basic operations.
    """

    def __init__(self, storage_file: str | None = None):
        """Initialize schedule storage.

        Args:
            storage_file: Path to JSON storage file. Defaults to data/schedules.json
        """
        self._store = JsonStore(
            "schedules.json" if storage_file is None else storage_file,
            current_schema_version=CURRENT_SCHEMA_VERSION,
            migrations=MIGRATIONS,
            label="Schedules",
            # A corrupt file must not crash startup or be overwritten by the next
            # save (see src/storage/corrupt.py).
            recover_corrupt=_is_schedules_document,
        )
        self.storage_file = self._store.path

        # In-memory cache
        self.default_revision = str(uuid.uuid4())
        self._schedules: dict[str, ScheduleEntry] = {}
        self._default_page_id: str | None = None  # legacy single default
        self._default_page_by_board: dict[str, str] = {}  # board_id -> page_id
        # Raw entries (post-migration) that failed Pydantic validation on load.
        # Round-tripped through _save so a transient parsing failure (e.g. a
        # bug in a migration, a renamed enum value) never silently deletes a
        # user's schedule from disk.
        self._failed_entries: list[dict] = []

        # Load existing schedules
        self._load()

        logger.info(f"ScheduleStorage initialized (file: {self.storage_file}, schedules: {len(self._schedules)})")

    @property
    def lock(self) -> threading.RLock:
        """The kernel store's lock, for out-of-band writers of this file
        (the backup restore, #1860) to serialise against normal saves."""
        return self._store.lock

    def _load(self) -> None:
        with self.lock:
            self._load_locked()

    def _load_locked(self) -> None:
        """Load schedules from storage file, running migrations if needed."""
        self.default_revision = str(uuid.uuid4())
        try:
            data = self._store.load()
            if data is None:
                self._schedules = {}
                self._default_page_id = None
                self._default_page_by_board = {}
                self._failed_entries = []
                return

            needs_save = self._store.migrated

            self._schedules = {}
            self._failed_entries = []
            for schedule_data in data.get("schedules", []):
                # Snapshot before datetime coercion so we can round-trip the
                # entry untouched if Pydantic validation fails below.
                raw_snapshot = dict(schedule_data) if isinstance(schedule_data, dict) else schedule_data
                try:
                    if isinstance(schedule_data, dict):
                        schedule_data = {
                            key: value
                            for key, value in schedule_data.items()
                            if key not in {"revision", "edit_protocol"}
                        }
                        if "board_id" not in schedule_data:
                            schedule_data["board_id"] = DEFAULT_BOARD_ID
                        if "created_at" in schedule_data and isinstance(schedule_data["created_at"], str):
                            schedule_data["created_at"] = datetime.fromisoformat(schedule_data["created_at"])
                        if "updated_at" in schedule_data and isinstance(schedule_data["updated_at"], str):
                            schedule_data["updated_at"] = datetime.fromisoformat(schedule_data["updated_at"])

                    schedule = ScheduleEntry(**schedule_data)
                    schedule.revision = str(uuid.uuid4())
                    self._schedules[schedule.id] = schedule
                except Exception as e:
                    schedule_id = raw_snapshot.get("id", "<unknown>") if isinstance(raw_snapshot, dict) else "<unknown>"
                    logger.error(
                        "Failed to parse schedule %s; preserving raw entry to avoid data loss: %s",
                        schedule_id,
                        e,
                    )
                    self._failed_entries.append(raw_snapshot)

            if self._failed_entries:
                logger.error(
                    "Schedules load preserved %d unparseable entr%s as-is in storage",
                    len(self._failed_entries),
                    "y" if len(self._failed_entries) == 1 else "ies",
                )

            self._default_page_id = data.get("default_page_id")
            self._default_page_by_board = dict(data.get("default_page_by_board") or {})

            logger.info(f"Loaded {len(self._schedules)} schedules from storage")

            if needs_save:
                self._save()
                logger.info("Saved migrated schedules to storage")

        except (OSError, json.JSONDecodeError) as e:
            logger.warning(f"Failed to load schedules file: {e}")
            self._schedules = {}
            self._default_page_id = None
            self._default_page_by_board = {}
            self._failed_entries = []

    def _save(
        self,
        schedules: dict[str, ScheduleEntry] | None = None,
        *,
        defaults: tuple[str | None, dict[str, str]] | None = None,
    ) -> None:
        """Persist schedules and defaults, or unpublished candidates of either."""
        schedules = self._schedules if schedules is None else schedules
        default_page_id, default_page_by_board = (
            (self._default_page_id, self._default_page_by_board) if defaults is None else defaults
        )
        try:
            schedules_out: list[dict] = []
            for schedule in schedules.values():
                schedule_data = schedule.model_dump(exclude={"revision", "edit_protocol"})
                # Convert datetime objects to ISO strings for JSON serialization
                if isinstance(schedule_data.get("created_at"), datetime):
                    schedule_data["created_at"] = schedule_data["created_at"].isoformat()
                if isinstance(schedule_data.get("updated_at"), datetime):
                    schedule_data["updated_at"] = schedule_data["updated_at"].isoformat()
                schedules_out.append(schedule_data)

            # Round-trip any entries that failed to parse on load so a
            # follow-up save doesn't quietly delete them from disk.
            schedules_out.extend(self._failed_entries)

            data = {
                "schema_version": CURRENT_SCHEMA_VERSION,
                "schedules": schedules_out,
                "default_page_id": default_page_id,
                "default_page_by_board": default_page_by_board,
            }

            # Datetimes are already coerced to ISO strings while building
            # schedules_out above (covers both parsed schedules and preserved
            # _failed_entries), so write data straight out — atomically.
            self._store.save(data)

            logger.debug(f"Saved {len(schedules)} schedules to storage")

        except OSError as e:
            logger.error(f"Failed to save schedules file: {e}")
            raise

    def list_all(self, board_id: str | None = None) -> list[ScheduleEntry]:
        """Get stored schedules, optionally filtered by board_id.

        Args:
            board_id: Filter by board_id. None returns default board schedules.
                     Use explicit "*" to get ALL schedules across all boards (for cleanup/admin).

        Returns:
            List of schedules (for board_id if given), ordered by created_at
        """
        if board_id == "*":
            # Return all schedules across all boards
            schedules = list(self._schedules.values())
        else:
            bid = board_id if board_id is not None else DEFAULT_BOARD_ID
            schedules = [
                s for s in self._schedules.values() if (s.board_id or DEFAULT_BOARD_ID) == (bid or DEFAULT_BOARD_ID)
            ]
        schedules.sort(key=lambda s: s.created_at)
        return schedules

    def get(self, schedule_id: str) -> ScheduleEntry | None:
        """Get a schedule by ID.

        Args:
            schedule_id: The schedule ID

        Returns:
            ScheduleEntry if found, None otherwise
        """
        return self._schedules.get(schedule_id)

    def create(self, schedule: ScheduleEntry) -> ScheduleEntry:
        """Create a new schedule entry."""
        with self._store.lock:
            if schedule.id in self._schedules:
                raise ValueError(f"Schedule with ID {schedule.id} already exists")
            if not schedule.board_id:
                schedule.board_id = DEFAULT_BOARD_ID
            errors = schedule.validate_config()
            if errors:
                raise ValueError(f"Invalid schedule configuration: {errors}")
            schedule = schedule.model_copy(update={"revision": str(uuid.uuid4())}, deep=True)
            schedules = self._schedules | {schedule.id: schedule}
            self._save(schedules)
            self._schedules = schedules
        logger.info(f"Created schedule: {schedule.id} (board_id={schedule.board_id})")
        return schedule

    def update(self, schedule_id: str, updates: dict, *, expected_revision: str | None = None) -> ScheduleEntry | None:
        """Update an existing schedule.

        Args:
            schedule_id: The schedule ID
            updates: Dictionary of fields to update

        Returns:
            Updated schedule if found, None otherwise
        """
        with self._store.lock:
            self.check_revision(schedule_id, expected_revision)
            return self._update_locked(schedule_id, updates)

    def _update_locked(self, schedule_id: str, updates: dict) -> ScheduleEntry | None:
        if schedule_id not in self._schedules:
            return None

        schedule = self._schedules[schedule_id]

        # Apply updates
        schedule_dict = schedule.model_dump(exclude={"revision", "edit_protocol"})
        # Fields that are allowed to be set to None explicitly
        nullable_fields = {
            "end_time",
            # A stale custom day list must be clearable when day_pattern
            # moves away from "custom" (#1873/#1874 review); validate_config
            # still rejects clearing it while the pattern stays "custom".
            "custom_days",
            "annual_date",
            "annual_end_date",
            "one_off_date",
            "one_off_end_date",
        }
        for key, value in updates.items():
            if (
                key not in {"revision", "edit_protocol", "id", "created_at", "updated_at"}
                and key in schedule_dict
                and (value is not None or key in nullable_fields)
            ):
                schedule_dict[key] = value

        # Update timestamp
        schedule_dict["revision"] = str(uuid.uuid4())
        schedule_dict["updated_at"] = datetime.now(UTC)

        # Recreate schedule with updates
        updated_schedule = ScheduleEntry(**schedule_dict)

        errors = updated_schedule.validate_config()
        if errors:
            raise ValueError(f"Invalid schedule configuration: {errors}")

        schedules = self._schedules | {schedule_id: updated_schedule}
        self._save(schedules)
        self._schedules = schedules

        logger.info(f"Updated schedule: {schedule_id}")
        return updated_schedule

    def check_revision(self, schedule_id: str, expected_revision: str | None) -> None:
        with self.lock:
            current = self._schedules.get(schedule_id)
            if current is not None and expected_revision is not None and current.revision != expected_revision:
                raise ScheduleRevisionConflict()

    def delete(self, schedule_id: str, *, expected_revision: str | None = None) -> bool:
        """Delete a schedule.

        Args:
            schedule_id: The schedule ID

        Returns:
            True if deleted, False if not found
        """
        with self._store.lock:
            self.check_revision(schedule_id, expected_revision)
            if schedule_id not in self._schedules:
                return False

            schedules = self._schedules.copy()
            del schedules[schedule_id]
            self._save(schedules)
            self._schedules = schedules

        logger.info(f"Deleted schedule: {schedule_id}")
        return True

    def exists(self, schedule_id: str) -> bool:
        """Check if a schedule exists.

        Args:
            schedule_id: The schedule ID

        Returns:
            True if exists
        """
        return schedule_id in self._schedules

    def count(self) -> int:
        """Get the number of stored schedules."""
        return len(self._schedules)

    def get_default_page_id(self, board_id: str | None = None) -> str | None:
        """Get the default page ID for schedule gaps for the given board."""
        bid = board_id or DEFAULT_BOARD_ID
        with self._store.lock:
            if bid in self._default_page_by_board:
                return self._default_page_by_board[bid] or None
            return self._default_page_id

    def set_default_page_id(
        self,
        page_id: str | None,
        board_id: str | None = None,
        *,
        clear_legacy: bool = False,
        expected_revision: str | None = None,
    ) -> None:
        """Set a board default, optionally clearing its legacy alias in the same commit."""
        bid = board_id or DEFAULT_BOARD_ID
        with self._store.lock:
            if expected_revision is not None and self.default_revision != expected_revision:
                raise DefaultPageRevisionConflict()
            default_page_id = self._default_page_id
            default_page_by_board = dict(self._default_page_by_board)
            if bid == DEFAULT_BOARD_ID:
                default_page_id = page_id
            if page_id:
                default_page_by_board[bid] = page_id
            else:
                default_page_by_board.pop(bid, None)
                if bid == DEFAULT_BOARD_ID:
                    default_page_id = None
            if clear_legacy and bid != DEFAULT_BOARD_ID:
                default_page_id = None
                default_page_by_board.pop(DEFAULT_BOARD_ID, None)
            self._save(defaults=(default_page_id, default_page_by_board))
            self._default_page_id = default_page_id
            self._default_page_by_board = default_page_by_board
            self.default_revision = str(uuid.uuid4())
        logger.info(f"Set default page ID for board {bid!r} to: {page_id}")
