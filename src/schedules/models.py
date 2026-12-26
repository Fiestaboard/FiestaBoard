"""Data models for schedule entries.

Schedules allow automatic time-based page rotation with day-of-week patterns,
annually-recurring specific dates (e.g. birthdays, holidays), or one-off dates.
"""

import re
import uuid
from datetime import UTC, date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, computed_field

from src.settings.service import TemporaryOverrideStatus

DayPattern = Literal["all", "weekdays", "weekends", "custom"]
TimeType = Literal["fixed", "sunrise", "sunset"]
RecurrenceType = Literal["weekly", "annual_date", "one_off_date"]

MMDD_PATTERN = r"^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$"
YYYYMMDD_PATTERN = r"^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$"

#: Write-side bound on a sunrise/sunset offset: twelve hours either way. Without
#: it 99999 minutes was accepted (QA B7). ScheduleEntry, the stored model, is
#: unbounded so an older stored value still loads.
MAX_SUN_OFFSET_MINUTES = 720

VALID_DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]

WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday"]
WEEKENDS = ["saturday", "sunday"]


# Sentinel for "default" board when board_id was not set (backward compat)
DEFAULT_BOARD_ID = ""

MINUTES_PER_DAY = 24 * 60

#: The end-of-day time. Entry ends are exclusive (``start <= t < end``), but
#: an end of "23:59" (the latest time the pickers offer, and the end the hub
#: reports for a trailing gap) means "through the end of the day", i.e. 24:00.
#: Read as a plain minute it would stop the entry a minute early and leave
#: 23:59-00:00 uncovered every night. A rule, not a stored-format change.
END_OF_DAY = "23:59"


def time_to_minutes(time_str: str) -> int:
    """Minutes since midnight of an "HH:MM" string."""
    hours, minutes = time_str.split(":")[:2]
    return int(hours) * 60 + int(minutes)


def end_minutes(end_time: str | None) -> int:
    """Minutes since midnight at which a window ending at *end_time* stops (exclusive).

    Open-ended (``None``) and :data:`END_OF_DAY` both run to midnight (1440).
    """
    if end_time is None or end_time == END_OF_DAY:
        return MINUTES_PER_DAY
    return time_to_minutes(end_time)


def ends_next_day(start_time: str, end_time: str | None) -> bool:
    """Whether a window from *start_time* to *end_time* crosses midnight.

    An end that is not after the start ends the next day; an open-ended or
    end-of-day end never does.
    """
    return end_time is not None and end_minutes(end_time) <= time_to_minutes(start_time)


class ScheduleEntry(BaseModel):
    """A schedule entry defining when a page should be displayed.

    Schedules support any HH:MM start/end time and various day patterns.
    end_time is optional: when None the schedule is "open-ended" (runs from
    start_time until the end of the day or until a higher-priority schedule
    takes over).
    Each entry is scoped to a board via board_id (empty string = default/first board).
    """

    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    # Runtime only: storage assigns a fresh generation on create/load/write.
    revision: str | None = Field(default=None, json_schema_extra={"readOnly": True})

    @computed_field
    @property
    def edit_protocol(self) -> Literal["schedule-revision-v1"]:
        return "schedule-revision-v1"

    board_id: str = Field(default=DEFAULT_BOARD_ID, min_length=0)  # "" = default board
    page_id: str = Field(min_length=1)
    start_time: str = Field(pattern=r"^\d{2}:\d{2}$")  # HH:MM format
    end_time: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")  # HH:MM format or None
    day_pattern: DayPattern = "all"
    custom_days: list[str] | None = None
    enabled: bool = True

    # Recurrence: "weekly" (default, uses day_pattern/custom_days),
    # "annual_date" (MM-DD, repeats annually), or "one_off_date" (YYYY-MM-DD).
    # Date-specific recurrences override weekly entries during their window.
    recurrence_type: RecurrenceType = "weekly"
    annual_date: str | None = Field(default=None, pattern=MMDD_PATTERN)
    annual_end_date: str | None = Field(default=None, pattern=MMDD_PATTERN)
    one_off_date: str | None = Field(default=None, pattern=YYYYMMDD_PATTERN)
    one_off_end_date: str | None = Field(default=None, pattern=YYYYMMDD_PATTERN)

    # Sun schedule fields
    start_type: TimeType = "fixed"
    start_sun_offset: int = 0  # minutes (positive = after, negative = before)
    end_type: TimeType = "fixed"
    end_sun_offset: int = 0  # minutes (positive = after, negative = before)

    # Metadata
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    updated_at: datetime | None = None

    model_config = ConfigDict()

    def validate_config(self) -> list[str]:
        """Validate that schedule configuration is complete and consistent.

        Returns:
            List of validation error messages (empty if valid)
        """
        errors = []

        # Validate time format (HH:MM)
        time_pattern = re.compile(r"^([0-1]\d|2[0-3]):[0-5]\d$")
        if not time_pattern.match(self.start_time):
            errors.append("start_time must be in HH:MM format (00:00 to 23:59)")
        if self.end_time is not None and not time_pattern.match(self.end_time):
            errors.append("end_time must be in HH:MM format (00:00 to 23:59)")

        # Validate times are not identical (zero-duration schedule)
        # Note: end_time < start_time is valid (midnight rollover, e.g. 23:00-03:00)
        # When end_time is None, the schedule is open-ended (no zero-duration issue)
        if (
            self.end_time is not None
            and time_pattern.match(self.start_time)
            and time_pattern.match(self.end_time)
            and self.start_time == self.end_time
        ):
            errors.append("end_time must be different from start_time (zero-duration schedule)")

        # Validate custom_days when pattern is custom (weekly recurrence only)
        if self.recurrence_type == "weekly" and self.day_pattern == "custom":
            if self.custom_days is None:
                errors.append("custom_days is required when day_pattern is 'custom'")
            elif len(self.custom_days) == 0:
                errors.append("custom_days must contain at least one day")
            else:
                for day in self.custom_days:
                    if day not in VALID_DAYS:
                        errors.append(f"Invalid day name: {day}. Must be one of {VALID_DAYS}")

        # Validate date-specific recurrence fields
        if self.recurrence_type == "annual_date":
            if not self.annual_date:
                errors.append("annual_date (MM-DD) is required when recurrence_type is 'annual_date'")
            elif not _valid_mmdd(self.annual_date):
                errors.append(f"annual_date must be a real MM-DD calendar date: {self.annual_date}")
            if self.annual_end_date and not _valid_mmdd(self.annual_end_date):
                errors.append(f"annual_end_date must be a real MM-DD calendar date: {self.annual_end_date}")
        elif self.recurrence_type == "one_off_date":
            if not self.one_off_date:
                errors.append("one_off_date (YYYY-MM-DD) is required when recurrence_type is 'one_off_date'")
            elif not _valid_iso_date(self.one_off_date):
                errors.append(f"one_off_date must be a real YYYY-MM-DD calendar date: {self.one_off_date}")
            if self.one_off_end_date:
                if not _valid_iso_date(self.one_off_end_date):
                    errors.append(f"one_off_end_date must be a real YYYY-MM-DD calendar date: {self.one_off_end_date}")
                elif (
                    self.one_off_date
                    and _valid_iso_date(self.one_off_date)
                    and self.one_off_end_date < self.one_off_date
                ):
                    errors.append("one_off_end_date must be on or after one_off_date")

        return errors

    def is_valid(self) -> bool:
        """Check if schedule configuration is valid."""
        return len(self.validate_config()) == 0

    def _time_to_minutes(self, time_str: str) -> int:
        """Convert HH:MM time string to minutes since midnight."""
        return time_to_minutes(time_str)

    def get_days(self) -> list[str]:
        """Get the list of days this schedule applies to.

        Returns:
            List of day names (lowercase)
        """
        if self.day_pattern == "all":
            return VALID_DAYS.copy()
        if self.day_pattern == "weekdays":
            return WEEKDAYS.copy()
        if self.day_pattern == "weekends":
            return WEEKENDS.copy()
        if self.day_pattern == "custom":
            return self.custom_days.copy() if self.custom_days else []
        return []

    def applies_to_day(self, day_name: str) -> bool:
        """Check if this schedule applies to a given day.

        Args:
            day_name: Day name (lowercase, e.g., "monday")

        Returns:
            True if schedule applies to this day
        """
        return day_name.lower() in self.get_days()

    def applies_to_date(self, today: date) -> bool:
        """Check if this schedule applies on the given calendar date.

        - "weekly" recurrence always returns True (date is not constrained;
          callers also check applies_to_day).
        - "annual_date" matches today's MM-DD against annual_date / annual_end_date,
          handling year-boundary ranges (e.g. Dec 30 - Jan 02).
        - "one_off_date" matches the full YYYY-MM-DD, optionally as a range.
        """
        if self.recurrence_type == "weekly":
            return True
        if self.recurrence_type == "annual_date":
            if not self.annual_date:
                return False
            return _mmdd_in_range(
                f"{today.month:02d}-{today.day:02d}",
                self.annual_date,
                self.annual_end_date,
            )
        if self.recurrence_type == "one_off_date":
            if not self.one_off_date:
                return False
            today_iso = today.isoformat()
            start = self.one_off_date
            end = self.one_off_end_date or self.one_off_date
            return start <= today_iso <= end
        return False

    def applies_to_time(self, time_str: str) -> bool:
        """Check if this schedule applies to a given time.

        Handles midnight rollover schedules (e.g. 23:00-03:00).
        When end_time is None, the schedule is open-ended: it matches
        from start_time through the end of the day. An end_time of "23:59"
        (:data:`END_OF_DAY`) also runs through the end of the day.

        Args:
            time_str: Time in HH:MM format

        Returns:
            True if schedule applies to this time
        """
        time_minutes = self._time_to_minutes(time_str)
        start_minutes = self._time_to_minutes(self.start_time)

        stop = end_minutes(self.end_time)

        if ends_next_day(self.start_time, self.end_time):
            # Midnight rollover: active if time >= start OR time < end
            return time_minutes >= start_minutes or time_minutes < stop
        # Normal range (open-ended and end-of-day run to 1440): start <= time < end
        return start_minutes <= time_minutes < stop

    def minutes_since_start(self, time_str: str) -> int:
        """Minutes elapsed from this schedule's start_time to the given time.

        Caller must ensure `applies_to_time(time_str)` is True — the result is
        only meaningful while the schedule's window is active. Handles midnight
        rollover: for a schedule defined 23:00-03:00 evaluated at 02:00, returns
        180 (started 3h ago, yesterday), not -1260.
        """
        current_minutes = self._time_to_minutes(time_str)
        start_minutes = self._time_to_minutes(self.start_time)
        if ends_next_day(self.start_time, self.end_time) and current_minutes < start_minutes:
            # Rollover schedule whose window began yesterday
            return current_minutes + MINUTES_PER_DAY - start_minutes
        return current_minutes - start_minutes


class ScheduleCreate(BaseModel):
    """Request model for creating a new schedule entry."""

    board_id: str = Field(default=DEFAULT_BOARD_ID, min_length=0)
    page_id: str = Field(min_length=1)
    start_time: str = Field(pattern=r"^\d{2}:\d{2}$")
    end_time: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")
    day_pattern: DayPattern = "all"
    custom_days: list[str] | None = None
    enabled: bool = True
    recurrence_type: RecurrenceType = "weekly"
    annual_date: str | None = Field(default=None, pattern=MMDD_PATTERN)
    annual_end_date: str | None = Field(default=None, pattern=MMDD_PATTERN)
    one_off_date: str | None = Field(default=None, pattern=YYYYMMDD_PATTERN)
    one_off_end_date: str | None = Field(default=None, pattern=YYYYMMDD_PATTERN)
    start_type: TimeType = "fixed"
    start_sun_offset: int = Field(default=0, ge=-MAX_SUN_OFFSET_MINUTES, le=MAX_SUN_OFFSET_MINUTES)
    end_type: TimeType = "fixed"
    end_sun_offset: int = Field(default=0, ge=-MAX_SUN_OFFSET_MINUTES, le=MAX_SUN_OFFSET_MINUTES)


class ScheduleUpdate(BaseModel):
    """Request model for updating an existing schedule entry."""

    expected_revision: str | None = Field(default=None, min_length=1, max_length=128)

    board_id: str | None = Field(default=None, min_length=0)
    page_id: str | None = Field(default=None, min_length=1)
    start_time: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")
    end_time: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")
    day_pattern: DayPattern | None = None
    custom_days: list[str] | None = None
    enabled: bool | None = None
    recurrence_type: RecurrenceType | None = None
    annual_date: str | None = Field(default=None, pattern=MMDD_PATTERN)
    annual_end_date: str | None = Field(default=None, pattern=MMDD_PATTERN)
    one_off_date: str | None = Field(default=None, pattern=YYYYMMDD_PATTERN)
    one_off_end_date: str | None = Field(default=None, pattern=YYYYMMDD_PATTERN)
    start_type: TimeType | None = None
    start_sun_offset: int | None = Field(default=None, ge=-MAX_SUN_OFFSET_MINUTES, le=MAX_SUN_OFFSET_MINUTES)
    end_type: TimeType | None = None
    end_sun_offset: int | None = Field(default=None, ge=-MAX_SUN_OFFSET_MINUTES, le=MAX_SUN_OFFSET_MINUTES)


class ScheduleValidateRequest(BaseModel):
    """Body of ``POST /schedules/validate``. Optional — omit it for all boards.

    ``candidate`` checks an unsaved entry against the saved ones without
    storing it (the entry sheet's "this overlaps …" before save). With
    ``candidate_id`` it replaces that saved entry (an edit); without, it is a
    new entry and appears in the result as ``"candidate"``.
    """

    board_id: str | None = None
    candidate: ScheduleCreate | None = None
    candidate_id: str | None = None


class DefaultPageUpdate(BaseModel):
    """Body of ``PUT /schedules/default-page``.

    ``page_id`` is required but nullable: ``null`` clears the default page,
    which is a different request from omitting the field (that is a 422).
    """

    page_id: str | None
    expected_revision: str | None = Field(default=None, min_length=1, max_length=256)
    board_id: str | None = None


class ScheduleEnabledUpdate(BaseModel):
    """Body of ``PUT /schedules/enabled``.

    ``enabled`` is a ``StrictBool`` on purpose: Pydantic's lax mode would
    coerce ``"yes"`` / ``"on"`` / ``1`` into ``True`` and silently turn
    schedule mode on for a client that sent the wrong type. The pre-conversion
    handler rejected non-booleans by hand; this keeps that promise.
    """

    enabled: StrictBool
    board_id: str | None = None


class ScheduleResponse(ScheduleEntry):
    """A schedule as the API serves it: the stored entry plus today's times.

    ``resolved_*`` equals the stored time for fixed schedules and the computed
    sunrise/sunset time for sun-based ones, so a client never has to know the
    install's location to render the window.
    """

    resolved_start_time: str
    resolved_end_time: str | None = None


class ScheduleWriteResponse(ScheduleResponse):
    """What create and update answer with.

    ``warnings`` carries the non-fatal page<->board size mismatches of issue
    #1245 — a collection may mix page sizes, and the write is allowed as long
    as one member fits. The key was previously *omitted* when there was nothing
    to warn about, so a client could not tell "no warnings" from "this server
    doesn't report warnings"; it is now always present and empty when clean.
    """

    warnings: list[str] = Field(default_factory=list)


class ScheduleListResponse(BaseModel):
    """What ``GET /v1/schedules`` answers with.

    ``default_page_id`` and ``enabled`` are per-board, so both are ``null`` on
    the cross-board listing (``board_id=*``) — that listing has no single board
    to answer for.
    """

    schedules: list[ScheduleResponse]
    total: int
    default_page_id: str | None = None
    default_page_revision: str | None = None
    default_page_edit_protocol: Literal["schedule-default-revision-v1"] = Field(
        default="schedule-default-revision-v1", json_schema_extra={"readOnly": True}
    )
    enabled: bool | None = None


class ScheduleDeleteResponse(BaseModel):
    """The id of the schedule that was deleted."""

    id: str


class ScheduleBehaviorUpdate(BaseModel):
    """Body of ``PUT /schedules/settings``.

    ``StrictBool`` on purpose, same reasoning as
    :class:`ScheduleEnabledUpdate`: lax mode would coerce ``"yes"`` into
    ``True`` and silently change how the board behaves on re-enable.
    """

    defer_on_reenable: StrictBool
    board_id: str | None = None


class ScheduleBehaviorResponse(BaseModel):
    """Schedule behavior for one board (primary when omitted)."""

    defer_on_reenable: bool


class DefaultPageResponse(BaseModel):
    """The default page shown when no schedule window is active."""

    revision: str | None = Field(default=None, json_schema_extra={"readOnly": True})
    edit_protocol: Literal["schedule-default-revision-v1"] = Field(
        default="schedule-default-revision-v1", json_schema_extra={"readOnly": True}
    )

    default_page_id: str | None = None


class ScheduleEnabledResponse(BaseModel):
    """Whether schedule mode drives the board."""

    enabled: bool


class ActiveScheduleResponse(BaseModel):
    """What ``GET /schedules/active/page`` answers with.

    Every field is always present. The manual branch used to omit
    ``current_time`` / ``current_day`` / ``default_page_id`` entirely, so one
    route served two key sets and a client could not tell a missing field from
    a server that never sends it; they are ``null`` in manual mode now.
    """

    page_id: str | None = None
    resolved_page_id: str | None = None
    resolved_next_check_seconds: int | None = None
    source: Literal["schedule", "manual", "none"]
    schedule_enabled: bool
    current_time: str | None = None
    current_day: str | None = None
    default_page_id: str | None = None
    temporary_override: TemporaryOverrideStatus
    #: H8: the instant asked about (``?at=``), UTC with whole seconds; null for "now".
    at: str | None = None
    #: Whether the board's quiet hours cover that instant (or now).
    silenced: bool = False


class Overlap(BaseModel):
    """Represents an overlap between two schedule entries."""

    schedule1_id: str
    schedule2_id: str
    #: English fallback for API/MCP readers; the web builds its own localized text.
    conflict_description: str
    #: Days the two windows overlap on, Monday first.
    days: list[str] = Field(default_factory=list)
    #: The overlapping minutes on the first of ``days`` ("HH:MM"; "00:00" end = midnight).
    start_time: str | None = None
    end_time: str | None = None
    #: The entry the hub shows during the overlap (``get_active_schedule_entry``'s rule).
    winner_id: str | None = None


class Gap(BaseModel):
    """Represents a gap in the schedule."""

    start_time: str
    end_time: str
    days: list[str]


class ScheduleValidationResult(BaseModel):
    """Result of schedule validation."""

    valid: bool
    overlaps: list[Overlap]
    gaps: list[Gap]


def _valid_mmdd(value: str) -> bool:
    """Validate MM-DD against the real calendar (uses leap year 2024 so 02-29 is allowed)."""
    if not re.match(MMDD_PATTERN, value):
        return False
    try:
        month, day = (int(p) for p in value.split("-"))
        date(2024, month, day)
        return True
    except ValueError:
        return False


def _valid_iso_date(value: str) -> bool:
    """Validate YYYY-MM-DD against the real calendar."""
    if not re.match(YYYYMMDD_PATTERN, value):
        return False
    try:
        date.fromisoformat(value)
        return True
    except ValueError:
        return False


def _mmdd_in_range(today_mmdd: str, start_mmdd: str, end_mmdd: str | None) -> bool:
    """Check if today's MM-DD falls in [start_mmdd, end_mmdd], handling year-boundary ranges.

    When end_mmdd is None or equals start_mmdd, matches only on start_mmdd.
    When end_mmdd < start_mmdd lexicographically, the range wraps the year boundary
    (e.g. start=12-30, end=01-02 matches Dec 30, 31, Jan 1, Jan 2).
    """
    if not end_mmdd or end_mmdd == start_mmdd:
        return today_mmdd == start_mmdd
    if start_mmdd <= end_mmdd:
        return start_mmdd <= today_mmdd <= end_mmdd
    # Year-boundary wrap
    return today_mmdd >= start_mmdd or today_mmdd <= end_mmdd
