"""silence_timing lands its boundary on the configured minute (QA A9).

Quiet hours 8:00 PM - 7:00 AM showed "until 6:59 AM": GET /silence-status
reported ``ends_at_utc`` as ``...T14:59:59.945685`` because the boundary was
computed as ``now + int(seconds)``, which keeps now's microseconds and
truncates the rest, landing just under a second early.
"""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from src import board_guards
from src.time_service import TimeService


class _Frozen(TimeService):
    def __init__(self, instant: datetime):
        super().__init__("UTC")
        self.instant = instant

    def get_current_utc(self) -> datetime:
        return self.instant


@pytest.fixture
def clock(monkeypatch):
    def freeze(instant: datetime) -> None:
        monkeypatch.setattr("src.time_service.get_time_service", lambda: _Frozen(instant))

    return freeze


WINDOW = {"enabled": True, "start_time": "04:00+00:00", "end_time": "15:00+00:00"}


def test_window_end_is_the_configured_minute_while_active(clock):
    clock(datetime(2026, 11, 9, 7, 12, 3, 54_315, tzinfo=UTC))
    timing = board_guards.silence_timing(WINDOW)
    assert timing.active is True
    assert timing.next_change_at == "2026-11-09T15:00:00+00:00"


def test_window_start_is_the_configured_minute_while_inactive(clock):
    clock(datetime(2026, 11, 9, 16, 0, 0, 999_999, tzinfo=UTC))
    timing = board_guards.silence_timing(WINDOW)
    assert timing.active is False
    # already past today's 04:00, so tomorrow's
    assert timing.next_change_at == "2026-11-10T04:00:00+00:00"


def test_silence_ends_hhmm_names_the_configured_minute(clock):
    clock(datetime(2026, 11, 9, 7, 12, 3, 54_315, tzinfo=UTC))
    assert board_guards.silence_ends_hhmm(board_guards.silence_timing(WINDOW).next_change_at) == "15:00"


def test_seconds_until_change_still_counts_whole_seconds(clock):
    clock(datetime(2026, 11, 9, 14, 59, 0, 500_000, tzinfo=UTC))
    assert board_guards.silence_timing(WINDOW).seconds_until_next_change == 59
