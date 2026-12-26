"""Schedule service for managing time-based page rotation.

Handles schedule CRUD operations, active page resolution,
and validation (overlap and gap detection).
"""

import logging
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta

# Public service error contract: adapters need no persistence-layer import.
from src.pages.storage import PageRevisionConflict as PageRevisionConflict
from src.settings.service import get_settings_service

from .models import (
    DEFAULT_BOARD_ID,
    VALID_DAYS,
    Gap,
    Overlap,
    ScheduleCreate,
    ScheduleEntry,
    ScheduleUpdate,
    ScheduleValidationResult,
)
from .storage import DefaultPageRevisionConflict, ScheduleStorage
from .sun_times import (
    get_effective_timezone,
    get_today_in_timezone,
    resolve_schedule_sun_times,
)

logger = logging.getLogger(__name__)

#: The id an unsaved candidate entry carries in ``validate_schedules`` results.
CANDIDATE_ID = "candidate"


@dataclass(frozen=True)
class _ResolvedWindow:
    """Resolved clock times plus the endpoint's date relative to the start."""

    schedule: ScheduleEntry
    end_day_offset: int


class ScheduleService:
    """Service for schedule operations.

    Handles:
    - CRUD operations on schedules
    - Active page resolution based on current time/day
    - Overlap and gap detection for validation
    """

    def __init__(self, storage: ScheduleStorage | None = None):
        """Initialize schedule service.

        Args:
            storage: Schedule storage instance. Created if not provided.
        """
        self.storage = storage or ScheduleStorage()
        logger.info("ScheduleService initialized")

    # CRUD operations

    def list_schedules(self, board_id: str | None = None) -> list[ScheduleEntry]:
        """List schedules, optionally filtered by board_id."""
        if board_id == "*":
            return self.storage.list_all(board_id="*")

        schedules = self.storage.list_all(board_id=board_id)

        # Legacy schedules use board_id "" (DEFAULT_BOARD_ID) for the default board
        # slot. When the UI requests the first board by its concrete id (multi-board
        # mode), include those rows so pre-migration and API-created entries still
        # appear for the primary board.
        if board_id:
            first_id = get_settings_service().get_primary_board_id()
            if first_id and board_id == first_id:
                legacy = self.storage.list_all(board_id=None)
                seen = {s.id for s in schedules}
                for s in legacy:
                    if s.id not in seen:
                        schedules.append(s)
                schedules.sort(key=lambda s: s.created_at)

        return schedules

    def get_schedule(self, schedule_id: str) -> ScheduleEntry | None:
        """Get a schedule by ID."""
        return self.storage.get(schedule_id)

    def create_schedule(self, data: ScheduleCreate) -> ScheduleEntry:
        """Create a new schedule.

        Args:
            data: Schedule creation data

        Returns:
            Created schedule

        Raises:
            ValueError: If schedule configuration is invalid, or the page's
                size is incompatible with the entry's board (issue #1245)
        """
        board_id = getattr(data, "board_id", None) or DEFAULT_BOARD_ID
        self._validate_page_size(data.page_id, board_id)
        schedule = ScheduleEntry(
            board_id=board_id,
            page_id=data.page_id,
            start_time=data.start_time,
            end_time=data.end_time,
            day_pattern=data.day_pattern,
            custom_days=data.custom_days,
            enabled=data.enabled,
            recurrence_type=data.recurrence_type,
            annual_date=data.annual_date,
            annual_end_date=data.annual_end_date,
            one_off_date=data.one_off_date,
            one_off_end_date=data.one_off_end_date,
            start_type=data.start_type,
            start_sun_offset=data.start_sun_offset,
            end_type=data.end_type,
            end_sun_offset=data.end_sun_offset,
        )
        return self.storage.create(schedule)

    def update_schedule(self, schedule_id: str, data: ScheduleUpdate) -> ScheduleEntry | None:
        """Update an existing schedule.

        Args:
            schedule_id: Schedule ID
            data: Update data

        Returns:
            Updated schedule or None if not found

        Raises:
            ValueError: If the (possibly updated) page is size-incompatible
                with the (possibly updated) board (issue #1245)
        """
        from contextlib import ExitStack

        from src.collections.service import get_collection_service
        from src.config_manager import get_config_manager
        from src.pages.service import get_page_service

        updates = data.model_dump(exclude_unset=True, exclude={"expected_revision"})
        with ExitStack() as locks:
            for lock in (
                get_settings_service().lock,
                get_config_manager().lock,
                get_page_service().storage.lock,
                get_collection_service().storage.lock,
                self.storage.lock,
            ):
                locks.enter_context(lock)
            self.storage.check_revision(schedule_id, data.expected_revision)
            existing = self.storage.get(schedule_id)
            if existing is not None and ("page_id" in updates or "board_id" in updates):
                effective_page_id = updates.get("page_id") or existing.page_id
                effective_board_id = updates.get("board_id")
                if effective_board_id is None:
                    effective_board_id = existing.board_id
                self._validate_page_size(effective_page_id, effective_board_id)
            return self.storage.update(schedule_id, updates, expected_revision=data.expected_revision)

    @staticmethod
    def _validate_page_size(page_ref: str | None, board_id: str | None) -> None:
        """Block writes whose page/collection cannot render on the entry's board.

        Raises ValueError (mapped to HTTP 400 by the API layer) when the page's
        size_key does not exactly match the board's, or when a collection has
        zero members that fit. Unresolvable pages/boards pass (back-compat).
        """
        from src.pages.service import check_ref_board_compatibility

        result = check_ref_board_compatibility(page_ref, board_id)
        if not result.ok:
            raise ValueError(result.error)

    def delete_schedule(self, schedule_id: str, *, expected_revision: str | None = None) -> bool:
        """Delete a schedule.

        Args:
            schedule_id: Schedule ID

        Returns:
            True if deleted, False if not found
        """
        return self.storage.delete(schedule_id, expected_revision=expected_revision)

    # Active page resolution

    def get_active_page_id(
        self,
        current_time: time,
        current_day: str,
        board_id: str | None = None,
        on_date: date | None = None,
    ) -> str | None:
        """Determine which page should be displayed based on schedules for the given board.

        Resolution is delegated to :meth:`get_active_schedule_entry`; when no
        entry matches, the board's default page (if any) is returned.
        ``on_date`` evaluates another calendar date (H2's look-ahead); omitted,
        it is today in the configured timezone.
        """
        entry = self.get_active_schedule_entry(current_time, current_day, board_id=board_id, on_date=on_date)
        if entry is not None:
            return entry.page_id

        time_str = current_time.strftime("%H:%M")
        default_page_id = self.get_default_page(board_id=board_id)
        if default_page_id:
            logger.debug(f"No schedule match for {current_day} {time_str}, using default: {default_page_id}")
        else:
            logger.debug(f"No schedule match for {current_day} {time_str}, no default set")
        return default_page_id

    def get_active_schedule_entry(
        self,
        current_time: time,
        current_day: str,
        board_id: str | None = None,
        on_date: date | None = None,
    ) -> ScheduleEntry | None:
        """Return the schedule entry that wins at the given moment, if any.

        The entry — not its page id — is what identifies a scheduled *window*.
        The display loop uses it to tell "still inside the same window" from
        "the schedule just moved on", a distinction page ids cannot express
        because two consecutive windows may point at the same page.

        Sun-based schedules (start_type/end_type of "sunrise" or "sunset") have
        their times dynamically resolved using the configured location settings,
        so the returned entry is a copy carrying resolved times; its ``id`` is
        still the stored entry's id.

        Priority order (highest wins):
        1. one_off_date matches (most specific — single calendar date or range)
        2. annual_date matches (recurs each year on MM-DD)
        3. weekly matches (existing day-of-week behavior)
        Within a priority tier, the schedule whose window started most
        recently relative to the current time wins (so a 10:00 schedule
        beats an 8:00 schedule at 10:30). If two schedules share the same
        start_time, the most recently created entry wins.
        """
        bid = board_id or DEFAULT_BOARD_ID
        schedules = [s for s in self.list_schedules(board_id=bid) if s.enabled]
        time_str = current_time.strftime("%H:%M")

        # Pre-fetch location once for sun-time resolution. "today" is computed
        # in the configured timezone so that schedules anchored to sunset don't
        # skew when the server clock runs in a different zone than the user.
        location = self._get_location()
        today = on_date or get_today_in_timezone(location[2])

        tiers: dict[str, list[tuple[int, ScheduleEntry]]] = {
            "one_off_date": [],
            "annual_date": [],
            "weekly": [],
        }
        for schedule in schedules:
            # A window is owned by the date/day on which it starts. Consider
            # yesterday only for the portion of a window that crosses midnight.
            for days_ago in (0, 1):
                start_date = today - timedelta(days=days_ago)
                window = self._resolve_effective_times(schedule, start_date, location)
                effective_schedule = window.schedule
                start = self._time_to_minutes(effective_schedule.start_time)
                end = (
                    self._time_to_minutes(effective_schedule.end_time) + 1440 * window.end_day_offset
                    if effective_schedule.end_time is not None
                    else 1440
                )
                current = self._time_to_minutes(time_str) + 1440 * days_ago
                matches_time = start <= current < end
                if not matches_time or not effective_schedule.applies_to_date(start_date):
                    continue
                start_day = VALID_DAYS[(VALID_DAYS.index(current_day.lower()) - days_ago) % 7]
                if schedule.recurrence_type == "weekly" and not schedule.applies_to_day(start_day):
                    continue
                tiers[schedule.recurrence_type].append((current - start, effective_schedule))

        for tier_name in ("one_off_date", "annual_date", "weekly"):
            tier_matches = tiers[tier_name]
            if tier_matches:
                tier_matches.sort(key=lambda match: (match[0], -match[1].created_at.timestamp()))
                winner = tier_matches[0][1]
                logger.debug(
                    f"Active schedule: {winner.id} ({tier_name}) for {today.isoformat()} {time_str} (board={bid})"
                )
                return winner

        return None

    def window_edges(self, board_id: str | None, start_date: date, days: int) -> list[datetime]:
        """Local wall-clock instants where any enabled entry of the board starts or ends.

        Covers windows that start on ``start_date`` and the ``days - 1`` dates
        after it, with sun-based times resolved per date. An open-ended window
        ends at the next midnight. Naive datetimes in the configured zone,
        sorted; H2 evaluates the schedule at each to find the next change.
        """
        bid = board_id or DEFAULT_BOARD_ID
        location = self._get_location()
        edges: set[datetime] = set()
        for schedule in self.list_schedules(board_id=bid):
            if not schedule.enabled:
                continue
            for offset in range(days):
                day = start_date + timedelta(days=offset)
                window = self._resolve_effective_times(schedule, day, location)
                start = window.schedule.start_time
                end = window.schedule.end_time
                edges.add(datetime.combine(day, time.fromisoformat(start)))
                if end is None:
                    edges.add(datetime.combine(day + timedelta(days=1), time(0, 0)))
                else:
                    edges.add(datetime.combine(day + timedelta(days=window.end_day_offset), time.fromisoformat(end)))
        return sorted(edges)

    def _get_location(self) -> tuple[float | None, float | None, str]:
        """Get the configured location and timezone for sun time resolution.

        Returns:
            Tuple of (latitude, longitude, timezone_str).
        """
        settings = get_settings_service()
        loc = settings.get_location_settings()
        return (loc.latitude, loc.longitude, get_effective_timezone())

    def _resolve_effective_times(
        self,
        schedule: ScheduleEntry,
        target_date: date,
        location: tuple[float | None, float | None, str],
    ) -> _ResolvedWindow:
        """Resolve an occurrence without losing the endpoint's calendar date."""
        if schedule.start_type == "fixed" and schedule.end_type == "fixed":
            return _ResolvedWindow(
                schedule, int(schedule.end_time is not None and schedule.end_time <= schedule.start_time)
            )

        lat, lon, tz = location
        resolved_start, resolved_end = resolve_schedule_sun_times(
            start_type=schedule.start_type,
            start_sun_offset=schedule.start_sun_offset,
            start_time_fallback=schedule.start_time,
            end_type=schedule.end_type,
            end_sun_offset=schedule.end_sun_offset,
            end_time_fallback=schedule.end_time,
            latitude=lat,
            longitude=lon,
            target_date=target_date,
            timezone_str=tz,
        )

        end_day_offset = int(resolved_end is not None and resolved_end <= resolved_start)
        if end_day_offset and schedule.end_type != "fixed":
            # An overnight sun endpoint occurs on the next calendar date.
            _, resolved_end = resolve_schedule_sun_times(
                start_type=schedule.start_type,
                start_sun_offset=schedule.start_sun_offset,
                start_time_fallback=schedule.start_time,
                end_type=schedule.end_type,
                end_sun_offset=schedule.end_sun_offset,
                end_time_fallback=schedule.end_time,
                latitude=lat,
                longitude=lon,
                target_date=target_date + timedelta(days=1),
                timezone_str=tz,
            )

        # Build a copy with resolved times (model_copy available in Pydantic v2)
        return _ResolvedWindow(
            schedule.model_copy(update={"start_time": resolved_start, "end_time": resolved_end}),
            end_day_offset,
        )

    # Default page management

    # The primary board's default page has two names: its real board id (what
    # ``PATCH /v1/boards/primary`` and the display loop use) and the legacy
    # ``""`` slot (what an id-less ``GET /schedules`` reads). They are one
    # setting, the same way ``list_schedules`` treats ``""`` rows as the
    # primary's. Reads resolve an id-less request to the primary, so they find
    # what a write to the primary stored. A write to the primary also empties
    # the legacy slot: the primary's own entry now answers for it, and a stale
    # legacy value would otherwise reappear (storage falls back to it) the
    # moment that entry is cleared.

    def get_default_page(self, board_id: str | None = None) -> str | None:
        """Get the default page ID for schedule gaps for the given board."""
        return self.get_default_page_state(board_id)["default_page_id"]

    def _default_page_state_locked(self, settings, board_id: str | None) -> dict:
        bid = board_id or settings.get_primary_board_id() or DEFAULT_BOARD_ID
        return {
            "default_page_id": self.storage.get_default_page_id(bid),
            "revision": f"{self.storage.default_revision}:{settings.runtime_revision}",
        }

    def get_default_page_revision(self, board_id: str | None = None) -> str:
        """Conservative token for all defaults and primary-fallback identity.

        All default writes and persisted settings changes invalidate it, even
        unrelated writes. Settings generation prevents primary-board ABA reuse.
        The owning settings lock precedes the schedules lock.
        """
        return self.get_default_page_state(board_id)["revision"]

    def get_default_page_state(self, board_id: str | None = None) -> dict:
        settings = get_settings_service()
        with settings.lock, self.storage.lock:
            return self._default_page_state_locked(settings, board_id)

    def set_default_page(
        self, page_id: str | None, board_id: str | None = None, *, expected_revision: str | None = None
    ) -> dict:
        """Set the default page ID for schedule gaps for the given board."""
        settings = get_settings_service()
        with settings.lock, self.storage.lock:
            if (
                expected_revision is not None
                and expected_revision != self._default_page_state_locked(settings, board_id)["revision"]
            ):
                raise DefaultPageRevisionConflict()
            primary_id = settings.get_primary_board_id()
            bid = board_id or primary_id or DEFAULT_BOARD_ID
            # The board's default and the cleared legacy alias land in one commit.
            self.storage.set_default_page_id(page_id, board_id=bid, clear_legacy=bool(primary_id and bid == primary_id))
            return self._default_page_state_locked(settings, board_id)

    # Validation

    def validate_schedules(
        self,
        board_id: str | None = None,
        candidate: ScheduleCreate | None = None,
        candidate_id: str | None = None,
    ) -> ScheduleValidationResult:
        """Validate schedules for overlaps and gaps (optionally for one board).

        Date-specific recurrences (annual_date / one_off_date) are intentional
        overrides and are excluded from overlap/gap detection in v1: they're
        expected to "overlap" the weekly schedule and we don't want to surface
        that as a conflict.

        ``candidate`` is an unsaved entry checked alongside the saved ones and
        never stored: it replaces ``candidate_id`` (an edit, which keeps that
        entry's age for the same-start tie-break) or, without one, is a new
        entry carrying ``CANDIDATE_ID``, newer than every saved entry.

        Raises:
            ValueError: the candidate's configuration is incomplete.
        """
        entries = self.list_schedules(board_id=board_id)
        if candidate is not None:
            edited = next((entry for entry in entries if entry.id == candidate_id), None) if candidate_id else None
            entries = [entry for entry in entries if entry.id != candidate_id]
            data = candidate.model_dump()
            data["board_id"] = edited.board_id if edited else (candidate.board_id or board_id or DEFAULT_BOARD_ID)
            proposed = ScheduleEntry(
                **data,
                id=candidate_id or CANDIDATE_ID,
                **({"created_at": edited.created_at} if edited else {}),
            )
            errors = proposed.validate_config()
            if errors:
                raise ValueError("; ".join(errors))
            entries.append(proposed)
        weekly_schedules = [s for s in entries if s.enabled and s.recurrence_type == "weekly"]

        # Resolve sun-based start/end times before checking for overlaps and
        # gaps so validation reflects what the user actually scheduled (e.g.
        # "sunset until 22:00") rather than the placeholder fallback HH:MM
        # values stored on disk (see #924).
        location = self._get_location()
        today = get_today_in_timezone(location[2])
        resolved_schedules = [self._resolve_effective_times(s, today, location) for s in weekly_schedules]

        # Preserve original schedule IDs on overlaps so the UI can highlight
        # the right rows; _resolve_effective_times copies the entry so ids
        # already round-trip, but we pass resolved copies explicitly here.
        overlaps = self._detect_overlaps(resolved_schedules)
        gaps = self._detect_gaps(resolved_schedules)

        return ScheduleValidationResult(valid=len(overlaps) == 0, overlaps=overlaps, gaps=gaps)

    def _detect_overlaps(self, schedules: list[_ResolvedWindow]) -> list[Overlap]:
        """Detect overlapping schedules.

        Two schedules overlap if they share minutes on a calendar day (an
        overnight window counts on the day it spills into). Each distinct
        shared window of a pair is one overlap carrying its days in week
        order, its minutes, and the entry the hub shows then: the same rule as
        :meth:`get_active_schedule_entry` (the window that started most
        recently wins; on a tie the newer entry). Within one shared window
        both entries are live throughout, so that winner holds for all of it;
        a pair that meets before and after midnight yields two overlaps.

        Args:
            schedules: List of enabled schedules to check

        Returns:
            List of overlaps found
        """
        overlaps = []

        # Check each pair of schedules
        for i, window1 in enumerate(schedules):
            for window2 in schedules[i + 1 :]:
                schedule1, schedule2 = window1.schedule, window2.schedule
                pieces1 = self._daily_pieces(window1)
                pieces2 = self._daily_pieces(window2)
                hits = [
                    (day, max(a, c), min(b, d), origin1, origin2)
                    for day in VALID_DAYS
                    for a, b, origin1 in pieces1[day]
                    for c, d, origin2 in pieces2[day]
                    if a < d and c < b
                ]
                if not hits:
                    continue

                # English fallback for API/MCP readers; days in week order.
                end1_str = schedule1.end_time or "open"
                end2_str = schedule2.end_time or "open"
                conflict_desc = (
                    f"Schedules overlap on {', '.join(dict.fromkeys(hit[0] for hit in hits))}: "
                    f"{schedule1.start_time}-{end1_str} and "
                    f"{schedule2.start_time}-{end2_str}"
                )

                # One Overlap per distinct shared window: an overnight entry can
                # meet another entry twice a day (before and after midnight),
                # and the hub's winner differs between the two pieces.
                groups: dict[tuple[int, int, str], list[str]] = {}
                for day, start, end, origin1, origin2 in hits:
                    rank1 = (start - origin1, -schedule1.created_at.timestamp())
                    rank2 = (start - origin2, -schedule2.created_at.timestamp())
                    winner = schedule1 if rank1 <= rank2 else schedule2
                    days = groups.setdefault((start, end, winner.id), [])
                    if day not in days:
                        days.append(day)
                for (start, end, winner_id), days in groups.items():
                    overlaps.append(
                        Overlap(
                            schedule1_id=schedule1.id,
                            schedule2_id=schedule2.id,
                            conflict_description=conflict_desc,
                            days=days,
                            start_time=self._minutes_to_time(start % 1440),
                            end_time=self._minutes_to_time(end % 1440),
                            winner_id=winner_id,
                        )
                    )

        return overlaps

    def _times_overlap(self, start1: str, end1: str | None, start2: str, end2: str | None) -> bool:
        """Check if two time ranges overlap.

        Handles midnight rollover schedules where end_time < start_time,
        and open-ended schedules where end_time is None.

        Args:
            start1: Start time of first range (HH:MM)
            end1: End time of first range (HH:MM, exclusive) or None (open-ended)
            start2: Start time of second range (HH:MM)
            end2: End time of second range (HH:MM, exclusive) or None (open-ended)

        Returns:
            True if times overlap
        """
        TOTAL_MINUTES = 24 * 60  # 1440
        s1 = self._time_to_minutes(start1)
        s2 = self._time_to_minutes(start2)

        # Treat None end_time as end-of-day (open-ended → runs to 23:59 = 1440)
        e1 = self._time_to_minutes(end1) if end1 is not None else TOTAL_MINUTES
        e2 = self._time_to_minutes(end2) if end2 is not None else TOTAL_MINUTES

        wrap1 = end1 is not None and e1 <= s1  # Schedule 1 crosses midnight
        wrap2 = end2 is not None and e2 <= s2  # Schedule 2 crosses midnight

        if not wrap1 and not wrap2:
            # Both normal ranges (or open-ended): standard overlap check
            return s1 < e2 and s2 < e1
        if wrap1 and wrap2:
            # Both cross midnight: they always overlap (both cover midnight)
            return True
        # One wraps, one doesn't. Check if the normal range intersects
        # either part of the wraparound range.
        # Normalize: make range1 the wrapping one, range2 the normal one
        if wrap2:
            s1, e1, s2, e2 = s2, e2, s1, e1
        # range1 wraps: covers [s1, 1440) and [0, e1)
        # range2 is normal: covers [s2, e2)
        # Overlap if range2 intersects [s1, 1440) or [0, e1)
        return s2 < e1 or e2 > s1

    def _daily_pieces(self, window: _ResolvedWindow) -> dict[str, list[tuple[int, int, int]]]:
        """Split weekly windows onto the calendar days they actually cover.

        Each piece is ``(start, end, origin)`` in that day's minutes, where
        ``origin`` is when the whole window started: the piece's own start, or
        a negative minute for the part of an overnight window that spilled
        over from the day before.
        """
        schedule = window.schedule
        pieces = {day: [] for day in VALID_DAYS}
        start = self._time_to_minutes(schedule.start_time)
        end = self._time_to_minutes(schedule.end_time) if schedule.end_time is not None else 1440
        for day in schedule.get_days():
            if window.end_day_offset:
                pieces[day].append((start, 1440, start))
                next_day = VALID_DAYS[(VALID_DAYS.index(day) + 1) % 7]
                pieces[next_day].append((0, end, start - 1440))
            else:
                pieces[day].append((start, end, start))
        return pieces

    def _daily_intervals(self, window: _ResolvedWindow) -> dict[str, list[tuple[int, int]]]:
        """``_daily_pieces`` without the window origin."""
        return {day: [(a, b) for a, b, _ in pieces] for day, pieces in self._daily_pieces(window).items()}

    def _detect_gaps(self, schedules: list[_ResolvedWindow]) -> list[Gap]:
        """Detect gaps in schedule coverage.

        For each day of the week, find time periods with no scheduled page.
        Only report gaps larger than 15 minutes (single time slot).
        Handles midnight rollover schedules and open-ended schedules
        (end_time=None treated as running to end-of-day).

        Args:
            schedules: List of enabled schedules

        Returns:
            List of gaps found
        """
        TOTAL_MINUTES = 24 * 60  # 1440 minutes in a day
        gaps = []

        intervals = [self._daily_intervals(schedule) for schedule in schedules]
        for day in VALID_DAYS:
            covered = [False] * TOTAL_MINUTES
            for schedule_intervals in intervals:
                for start, end in schedule_intervals[day]:
                    for minute in range(start, end):
                        covered[minute] = True

            # Find uncovered ranges
            gap_start = None
            for m in range(TOTAL_MINUTES):
                if not covered[m] and gap_start is None:
                    gap_start = m
                elif covered[m] and gap_start is not None:
                    gap_minutes = m - gap_start
                    if gap_minutes > 15:
                        gaps.append(
                            Gap(
                                start_time=self._minutes_to_time(gap_start),
                                end_time=self._minutes_to_time(m),
                                days=[day],
                            )
                        )
                    gap_start = None

            # Handle gap at end of day
            if gap_start is not None:
                gap_minutes = TOTAL_MINUTES - gap_start
                if gap_minutes > 15:
                    gaps.append(Gap(start_time=self._minutes_to_time(gap_start), end_time="23:59", days=[day]))

        # Merge gaps across multiple days with same times
        return self._merge_gaps_by_time(gaps)

    def _merge_gaps_by_time(self, gaps: list[Gap]) -> list[Gap]:
        """Merge gaps with same start/end times across multiple days.

        Args:
            gaps: List of gaps (one per day)

        Returns:
            List of merged gaps
        """
        if not gaps:
            return []

        # Group by time range
        time_groups = {}
        for gap in gaps:
            key = (gap.start_time, gap.end_time)
            if key not in time_groups:
                time_groups[key] = []
            time_groups[key].extend(gap.days)

        # Create merged gaps
        merged = []
        for (start_time, end_time), days in time_groups.items():
            merged.append(
                Gap(
                    start_time=start_time,
                    end_time=end_time,
                    days=sorted(set(days)),  # Remove duplicates and sort
                )
            )

        return merged

    def _time_to_minutes(self, time_str: str) -> int:
        """Convert HH:MM time string to minutes since midnight."""
        parts = time_str.split(":")
        return int(parts[0]) * 60 + int(parts[1])

    def _minutes_to_time(self, minutes: int) -> str:
        """Convert minutes since midnight to HH:MM time string."""
        h = minutes // 60
        m = minutes % 60
        return f"{h:02d}:{m:02d}"

    def _time_diff_minutes(self, start_time: str, end_time: str) -> int:
        """Calculate difference between two times in minutes."""
        return self._time_to_minutes(end_time) - self._time_to_minutes(start_time)


# Singleton instance
_schedule_service: ScheduleService | None = None


def get_schedule_service() -> ScheduleService:
    """Get or create the schedule service singleton."""
    global _schedule_service
    if _schedule_service is None:
        _schedule_service = ScheduleService()
    return _schedule_service
