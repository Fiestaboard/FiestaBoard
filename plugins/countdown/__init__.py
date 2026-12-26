"""Countdown plugin for FiestaBoard.

Displays the remaining time to an event timestamp in real time.
"""

import logging
import os
from datetime import UTC, datetime
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from src.plugins.base import PluginBase, PluginResult

logger = logging.getLogger(__name__)


class CountdownPlugin(PluginBase):
    """Countdown timer plugin.

    Provides remaining days, hours, minutes, and seconds until a
    configured target date/time.
    """

    def __init__(self, manifest: dict[str, Any]):
        """Initialize the countdown plugin."""
        super().__init__(manifest)

    @property
    def plugin_id(self) -> str:
        return "countdown"

    def validate_config(self, config: dict[str, Any]) -> list[str]:
        """Validate countdown configuration."""
        errors = []

        # Empty means the hub's timezone (B19); only a zone of its own is checked.
        timezone = config.get("timezone")
        if timezone:
            try:
                ZoneInfo(timezone)
            except (ZoneInfoNotFoundError, ValueError):
                errors.append(f"Invalid timezone: {timezone}")

        target = config.get("target_datetime") or os.getenv("COUNTDOWN_TARGET")
        if not target:
            errors.append("Target date/time is required")
        else:
            try:
                datetime.fromisoformat(target)
            except (ValueError, TypeError):
                errors.append(f"Invalid target datetime format: {target}. Use ISO format (e.g., 2025-06-15T00:00:00)")

        return errors

    def _timezone(self) -> str:
        """The plugin's own timezone, else the hub's (B19), as date_time does."""
        timezone_str = self.config.get("timezone")
        if not timezone_str:
            from src.config import Config

            timezone_str = Config.GENERAL_TIMEZONE or "America/Los_Angeles"
        return timezone_str

    def fetch_data(self) -> PluginResult:
        """Fetch countdown data."""
        try:
            tz = ZoneInfo(self._timezone())
            now = datetime.now(tz)

            target_str = self.config.get("target_datetime") or os.getenv("COUNTDOWN_TARGET")
            if not target_str:
                return PluginResult(
                    available=False,
                    error="Target date/time not configured",
                )

            try:
                target_naive = datetime.fromisoformat(target_str)
            except (ValueError, TypeError):
                return PluginResult(
                    available=False,
                    error=f"Invalid target datetime: {target_str}",
                )

            # Attach timezone info if the target is naive (zoneinfo uses replace).
            if target_naive.tzinfo is None:
                target = target_naive.replace(tzinfo=tz)
            else:
                target = target_naive

            event_name = self.config.get("event_name") or os.getenv("COUNTDOWN_EVENT_NAME") or "Event"

            # Convert both sides to UTC before subtracting. When two aware
            # datetimes share the same tzinfo, Python returns the wall-clock
            # delta and silently drops DST transitions — so a "1 day" target
            # straddling spring-forward would report 24h instead of 23h (#926).
            delta = target.astimezone(UTC) - now.astimezone(UTC)
            total_seconds = int(delta.total_seconds())

            # Count-up ("days since") mode: once the target has passed, count
            # upward from it instead of freezing at zero (#1795). While the
            # target is still in the future, count down to it as usual.
            count_up = bool(self.config.get("count_up", False))
            counting_up = count_up and total_seconds <= 0

            if counting_up:
                total_seconds = -total_seconds

            if total_seconds <= 0 and not counting_up:
                data = {
                    "event_name": event_name,
                    "target_datetime": target_str,
                    "days": "0",
                    "hours": "0",
                    "minutes": "0",
                    "seconds": "0",
                    "total_seconds": "0",
                    "is_expired": "true",
                    "is_count_up": "false",
                    "formatted": "Event has passed",
                }
            else:
                days = total_seconds // 86400
                hours = (total_seconds % 86400) // 3600
                minutes = (total_seconds % 3600) // 60
                seconds = total_seconds % 60

                data = {
                    "event_name": event_name,
                    "target_datetime": target_str,
                    "days": str(days),
                    "hours": str(hours),
                    "minutes": str(minutes),
                    "seconds": str(seconds),
                    "total_seconds": str(total_seconds),
                    "is_expired": "true" if counting_up else "false",
                    "is_count_up": "true" if counting_up else "false",
                    "formatted": f"{days}D {hours}H {minutes}M",
                }

            return PluginResult(
                available=True,
                data=data,
                formatted_lines=self._format_display(data),
            )

        except Exception as e:
            logger.exception("Error fetching countdown data")
            return PluginResult(
                available=False,
                error=str(e),
            )

    def get_formatted_display(self) -> list[str] | None:
        """Return default formatted countdown display."""
        result = self.fetch_data()
        if not result.available or not result.data:
            return None
        return self._format_display(result.data)

    def _format_display(self, data: dict[str, Any]) -> list[str]:
        """Format countdown data for the board display, adapted to its size.

        Flagship (22x6) gets the full labelled layout; a short board like the
        Note (15x3) gets a compact 3-line layout with shorter labels so the
        countdown still fits. ``self.board`` is None outside a board-scoped
        render — fall back to the Flagship 22x6 layout.
        """
        board = self.board
        width = board.width if board else 22
        height = board.height if board else 6

        event_name = data.get("event_name", "Event")
        is_expired = data.get("is_expired") == "true"
        is_count_up = data.get("is_count_up") == "true"

        if height <= 3:
            # Compact layout for short boards (e.g. Note).
            if is_count_up:
                days = data.get("days", "0")
                hours = data.get("hours", "0")
                return [
                    event_name[:width].upper().center(width),
                    f"{days}D {hours}H".center(width),
                    "SINCE".center(width),
                ]
            if is_expired:
                return [
                    event_name[:width].upper().center(width),
                    "EVENT".center(width),
                    "HAS PASSED".center(width),
                ]
            days = data.get("days", "0")
            hours = data.get("hours", "0")
            return [
                event_name[:width].upper().center(width),
                f"{days}D {hours}H".center(width),
                "TO GO".center(width),
            ]

        if is_expired and not is_count_up:
            # 16 tiles: a 15-wide board taller than a Note (a 1x4 note array,
            # a 15-column FiestaPanel) gets this layout but not the room.
            passed = "EVENT HAS PASSED"
            passed_rows = [passed] if len(passed) <= width else ["EVENT", "HAS PASSED"]
            lines = [
                "COUNTDOWN",
                event_name[:width].upper().center(width),
                "",
                *(row.center(width) for row in passed_rows),
                "",
                "",
            ][:6]
        else:
            days = data.get("days", "0")
            hours = data.get("hours", "0")
            minutes = data.get("minutes", "0")

            header = "TIME SINCE" if is_count_up else "COUNTDOWN UNTIL"
            if len(header) > width:
                # A 10-wide LED board (a Pixoo 64 in its large 5x7 face).
                header = header.split()[0]
            lines = [
                header.center(width),
                event_name[:width].upper().center(width),
                "",
                f"{days} DAYS".center(width),
                f"{hours} HOURS".center(width),
                f"{minutes} MINUTES".center(width),
            ]

        return lines[:height]


# Export the plugin class
Plugin = CountdownPlugin
