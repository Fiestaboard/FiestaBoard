"""An entry that ends at "23:59" runs through the end of its day.

Entry ends are exclusive (``start <= t < end``), and 23:59 is the latest time
the pickers offer, so an entry saved as "00:00–23:59" used to stop a minute
early: 23:59–00:00 was uncovered every night (the board fell to the default
page for that minute, and gap detection hid it as a gap under 15 minutes).
The hub already used "23:59" to mean end of day elsewhere (a trailing gap ends
"23:59"; the agenda draws it as midnight), so a saved end of "23:59" now means
the same thing: through 24:00. Stored data is unchanged; this is a rule.
"""

from __future__ import annotations

from datetime import date, datetime, time

import pytest

from src.schedules.models import ScheduleEntry
from src.schedules.service import ScheduleService
from src.schedules.storage import ScheduleStorage
from tests.test_next_change_at import _la, _next, _schedule, _utc, board, clock, quiet  # noqa: F401 - fixtures
from tests.test_v1_contract import _seed_page, boards, client  # noqa: F401 - fixtures


@pytest.fixture
def service(tmp_path, monkeypatch):
    service = ScheduleService(ScheduleStorage(str(tmp_path / "schedules.json")))
    monkeypatch.setattr(service, "_get_location", lambda: (None, None, "UTC"))
    monkeypatch.setattr("src.schedules.service.get_today_in_timezone", lambda tz: date(2026, 6, 15))  # a Monday
    return service


def _add(service, start, end, page="p", **extra):
    entry = ScheduleEntry(page_id=page, start_time=start, end_time=end, **extra)
    service.storage.create(entry)
    return entry


# --- Matching ------------------------------------------------------------------------


def test_an_entry_ending_2359_matches_the_last_minute_of_the_day():
    entry = ScheduleEntry(page_id="p", start_time="00:00", end_time="23:59")
    assert entry.applies_to_time("23:59") is True


def test_an_all_day_entry_is_active_at_23_59_30(service):
    entry = _add(service, "00:00", "23:59")
    active = service.get_active_schedule_entry(time(23, 59, 30), "monday")
    assert active is not None and active.id == entry.id


def test_an_entry_ending_2359_does_not_spill_into_the_next_day(service):
    _add(service, "22:00", "23:59", day_pattern="custom", custom_days=["monday"])
    assert service.get_active_schedule_entry(time(0, 0), "tuesday") is None


def test_an_evening_then_morning_pair_leaves_no_minute_uncovered(service):
    evening = _add(service, "22:00", "23:59", page="evening")
    morning = _add(service, "00:00", "06:00", page="morning")
    assert service.get_active_schedule_entry(time(23, 59), "monday").id == evening.id
    assert service.get_active_schedule_entry(time(0, 0), "monday").id == morning.id


# --- Validation (gaps and overlaps) --------------------------------------------------


def test_gap_detection_counts_23_59_as_covered(service):
    window = service._resolve_effective_times(
        ScheduleEntry(page_id="p", start_time="22:00", end_time="23:59"), date(2026, 6, 15), (None, None, "UTC")
    )
    assert window.end_day_offset == 0
    assert service._daily_intervals(window)["monday"] == [(22 * 60, 1440)]


def test_an_evening_then_morning_pair_has_no_gap(service):
    _add(service, "22:00", "23:59", page="evening")
    _add(service, "00:00", "06:00", page="morning")
    _add(service, "06:00", "22:00", page="day")
    assert service.validate_schedules().gaps == []


def test_an_entry_ending_2359_overlaps_one_starting_at_2359(service):
    _add(service, "22:00", "23:59", page="evening")
    _add(service, "23:59", "01:00", page="late")
    overlaps = service.validate_schedules().overlaps
    assert [(o.start_time, o.end_time) for o in overlaps] == [("23:59", "00:00")]


def test_a_sun_end_clamped_to_2359_runs_to_midnight(service, monkeypatch):
    """resolve_sun_time clamps an end pushed past midnight to "23:59": that is end of day too."""
    monkeypatch.setattr(service, "_get_location", lambda: (40.7128, -74.0060, "UTC"))
    monkeypatch.setattr("src.schedules.service.resolve_schedule_sun_times", lambda **kwargs: ("20:00", "23:59"))
    entry = _add(service, "20:00", "21:00", end_type="sunset", end_sun_offset=600)
    assert service.get_active_schedule_entry(time(23, 59), "monday").id == entry.id


# --- Next change ---------------------------------------------------------------------


def test_window_edges_put_a_2359_end_at_midnight(service):
    _add(service, "18:00", "23:59")
    edges = service.window_edges(None, date(2026, 6, 15), 1)
    assert edges == [datetime(2026, 6, 15, 18, 0), datetime(2026, 6, 16, 0, 0)]


def test_next_change_does_not_fire_at_23_59(board, clock):  # noqa: F811
    board_id, pages = board
    _schedule(board_id, pages["Evening"], "18:00", "23:59")
    _schedule(board_id, pages["Breakfast"], "00:00", "07:00")
    clock(_la(2026, 11, 9, 23, 30))
    change = _next(board_id)
    assert (change.at, change.reason, change.page_id) == (
        _utc(_la(2026, 11, 10, 0, 0)),
        "schedule",
        pages["Breakfast"],
    )
