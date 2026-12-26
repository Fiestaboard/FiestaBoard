"""Tests for the countdown plugin."""

import json
from datetime import datetime
from pathlib import Path
from unittest.mock import patch
from zoneinfo import ZoneInfo

import plugins.countdown as countdown_module
from plugins.countdown import CountdownPlugin
from src.devices import BoardContext

# Patch the module object captured at import time rather than the
# "plugins.countdown" dotted path. The plugin loader replaces the
# sys.modules entry when it loads plugins (src/plugins/loader.py), so in a
# full-suite run the dotted path resolves to a different module object than
# the one CountdownPlugin above was defined in — and the mock never applies.


class TestCountdownPlugin:
    """Test suite for CountdownPlugin."""

    def test_plugin_id(self, sample_manifest):
        """Test plugin ID matches directory name and manifest."""
        plugin = CountdownPlugin(sample_manifest)
        assert plugin.plugin_id == "countdown"

    def test_validate_config_valid(self, sample_manifest):
        """Test config validation with valid config."""
        plugin = CountdownPlugin(sample_manifest)
        config = {
            "event_name": "Test Event",
            "target_datetime": "2025-06-15T00:00:00",
            "timezone": "America/New_York",
        }
        errors = plugin.validate_config(config)
        assert len(errors) == 0

    def test_validate_config_invalid_timezone(self, sample_manifest):
        """Test config validation detects invalid timezone."""
        plugin = CountdownPlugin(sample_manifest)
        config = {
            "target_datetime": "2025-06-15T00:00:00",
            "timezone": "Invalid/Timezone",
        }
        errors = plugin.validate_config(config)
        assert len(errors) > 0
        assert any("timezone" in e.lower() for e in errors)

    def test_validate_config_missing_target(self, sample_manifest):
        """Test config validation detects missing target datetime."""
        plugin = CountdownPlugin(sample_manifest)
        config = {"event_name": "Test"}
        errors = plugin.validate_config(config)
        assert len(errors) > 0
        assert any("target" in e.lower() or "required" in e.lower() for e in errors)

    def test_validate_config_invalid_datetime(self, sample_manifest):
        """Test config validation detects invalid datetime format."""
        plugin = CountdownPlugin(sample_manifest)
        config = {"target_datetime": "not-a-date"}
        errors = plugin.validate_config(config)
        assert len(errors) > 0
        assert any("invalid" in e.lower() for e in errors)

    def test_validate_config_default_timezone(self, sample_manifest):
        """Test config validation with default timezone."""
        plugin = CountdownPlugin(sample_manifest)
        config = {"target_datetime": "2025-06-15T00:00:00"}
        errors = plugin.validate_config(config)
        assert len(errors) == 0

    @patch.object(countdown_module, "datetime")
    def test_fetch_data_future_event(self, mock_datetime, sample_manifest, sample_config):
        """Test fetch_data with a future target date."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_now = datetime(2025, 5, 24, 20, 50, 0, tzinfo=tz)
        mock_datetime.now.return_value = mock_now
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = sample_config
        result = plugin.fetch_data()

        assert result.available is True
        assert result.error is None
        assert result.data is not None

        data = result.data
        assert data["event_name"] == "Last Day of School"
        assert data["is_expired"] == "false"
        assert int(data["days"]) >= 0
        assert int(data["hours"]) >= 0
        assert int(data["minutes"]) >= 0
        assert int(data["seconds"]) >= 0
        assert int(data["total_seconds"]) > 0

    @patch.object(countdown_module, "datetime")
    def test_fetch_data_exact_values(self, mock_datetime, sample_manifest, sample_config):
        """Test fetch_data returns correct countdown values."""
        tz = ZoneInfo("America/Los_Angeles")
        # 21 days, 3 hours, 10 minutes before target
        mock_now = datetime(2025, 5, 24, 20, 50, 0, tzinfo=tz)
        mock_datetime.now.return_value = mock_now
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = sample_config
        result = plugin.fetch_data()

        data = result.data
        assert data["days"] == "21"
        assert data["hours"] == "3"
        assert data["minutes"] == "10"
        assert data["seconds"] == "0"

    @patch.object(countdown_module, "datetime")
    def test_fetch_data_expired_event(self, mock_datetime, sample_manifest, sample_config):
        """Test fetch_data when the event has already passed."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_now = datetime(2025, 7, 1, 0, 0, 0, tzinfo=tz)
        mock_datetime.now.return_value = mock_now
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = sample_config
        result = plugin.fetch_data()

        assert result.available is True
        data = result.data
        assert data["is_expired"] == "true"
        assert data["days"] == "0"
        assert data["hours"] == "0"
        assert data["minutes"] == "0"
        assert data["seconds"] == "0"
        assert data["total_seconds"] == "0"

    def test_fetch_data_missing_target(self, sample_manifest):
        """Test fetch_data handles missing target datetime."""
        plugin = CountdownPlugin(sample_manifest)
        plugin.config = {"enabled": True}
        result = plugin.fetch_data()

        assert result.available is False
        assert result.error is not None
        assert "not configured" in result.error.lower()

    def test_fetch_data_invalid_target(self, sample_manifest):
        """Test fetch_data handles invalid target datetime."""
        plugin = CountdownPlugin(sample_manifest)
        plugin.config = {"target_datetime": "not-a-date"}
        result = plugin.fetch_data()

        assert result.available is False
        assert result.error is not None

    def test_fetch_data_invalid_timezone(self, sample_manifest):
        """Test fetch_data handles invalid timezone gracefully."""
        plugin = CountdownPlugin(sample_manifest)
        plugin.config = {
            "target_datetime": "2025-06-15T00:00:00",
            "timezone": "Invalid/Timezone",
        }
        result = plugin.fetch_data()

        assert result.available is False
        assert result.error is not None

    @patch.object(countdown_module, "datetime")
    def test_fetch_data_all_variables(self, mock_datetime, sample_manifest, sample_config):
        """Test fetch_data returns all expected variables from manifest."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_now = datetime(2025, 5, 24, 20, 50, 0, tzinfo=tz)
        mock_datetime.now.return_value = mock_now
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = sample_config
        result = plugin.fetch_data()

        assert result.available is True
        data = result.data

        manifest_path = Path(__file__).parent.parent / "manifest.json"
        with open(manifest_path) as f:
            manifest = json.load(f)

        simple = manifest["variables"]["simple"]
        var_names = list(simple.keys()) if isinstance(simple, dict) else list(simple)
        for var in var_names:
            assert var in data, f"Variable '{var}' declared in manifest but not in data"

    @patch.object(countdown_module, "datetime")
    def test_fetch_data_formatted_lines(self, mock_datetime, sample_manifest, sample_config):
        """Test fetch_data returns formatted lines for the board."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_now = datetime(2025, 5, 24, 20, 50, 0, tzinfo=tz)
        mock_datetime.now.return_value = mock_now
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = sample_config
        result = plugin.fetch_data()

        assert result.formatted_lines is not None
        assert len(result.formatted_lines) == 6

    @patch.object(countdown_module, "datetime")
    def test_get_formatted_display(self, mock_datetime, sample_manifest, sample_config):
        """Test get_formatted_display returns 6 lines."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_now = datetime(2025, 5, 24, 20, 50, 0, tzinfo=tz)
        mock_datetime.now.return_value = mock_now
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = sample_config
        lines = plugin.get_formatted_display()

        assert lines is not None
        assert len(lines) == 6
        assert "COUNTDOWN" in lines[0].upper()
        assert "DAYS" in lines[3].upper()
        assert "HOURS" in lines[4].upper()
        assert "MINUTES" in lines[5].upper()

    @patch.object(countdown_module, "datetime")
    def test_get_formatted_display_expired(self, mock_datetime, sample_manifest, sample_config):
        """Test formatted display when event has passed."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_now = datetime(2025, 7, 1, 0, 0, 0, tzinfo=tz)
        mock_datetime.now.return_value = mock_now
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = sample_config
        lines = plugin.get_formatted_display()

        assert lines is not None
        assert len(lines) == 6
        assert any("PASSED" in line.upper() for line in lines)

    def test_get_formatted_display_fetch_fails(self, sample_manifest):
        """Test formatted display when fetch_data fails."""
        plugin = CountdownPlugin(sample_manifest)
        plugin.config = {"enabled": True}
        lines = plugin.get_formatted_display()

        assert lines is None

    @patch.object(countdown_module, "datetime")
    def test_fetch_data_formatted_string(self, mock_datetime, sample_manifest, sample_config):
        """Test the formatted countdown string."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_now = datetime(2025, 5, 24, 20, 50, 0, tzinfo=tz)
        mock_datetime.now.return_value = mock_now
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = sample_config
        result = plugin.fetch_data()

        assert result.data["formatted"] == "21D 3H 10M"

    @patch.object(countdown_module, "datetime")
    def test_fetch_data_dst_spring_forward(self, mock_datetime, sample_manifest):
        """Countdown across the DST spring-forward boundary loses an hour (#926).

        When both ``now`` and ``target`` share the same ``ZoneInfo`` reference,
        Python's ``datetime`` subtraction ignores ``tzinfo`` and returns wall-clock
        delta — which is wrong across DST transitions where wall-clock and elapsed
        seconds disagree by an hour.
        """
        tz = ZoneInfo("America/Los_Angeles")
        # PST 20:00 on 2025-03-08 -> PDT 20:00 on 2025-03-09.
        # DST springs forward at 02:00 local on 2025-03-09, so the real elapsed
        # time is 23 hours, not 24 wall-clock hours.
        mock_now = datetime(2025, 3, 8, 20, 0, 0, tzinfo=tz)
        mock_datetime.now.return_value = mock_now
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = {
            "target_datetime": "2025-03-09T20:00:00",
            "timezone": "America/Los_Angeles",
        }
        result = plugin.fetch_data()

        assert result.available is True
        data = result.data
        # 23 hours of real elapsed time => 0 days, 23 hours.
        assert data["days"] == "0"
        assert data["hours"] == "23"
        assert data["total_seconds"] == "82800"

    @patch.object(countdown_module, "datetime")
    def test_fetch_data_dst_fall_back(self, mock_datetime, sample_manifest):
        """Countdown across the DST fall-back boundary gains an hour (#926)."""
        tz = ZoneInfo("America/Los_Angeles")
        # PDT 20:00 on 2025-11-01 -> PST 20:00 on 2025-11-02.
        # DST falls back at 02:00 local on 2025-11-02, so the real elapsed
        # time is 25 hours, not 24 wall-clock hours.
        mock_now = datetime(2025, 11, 1, 20, 0, 0, tzinfo=tz)
        mock_datetime.now.return_value = mock_now
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = {
            "target_datetime": "2025-11-02T20:00:00",
            "timezone": "America/Los_Angeles",
        }
        result = plugin.fetch_data()

        assert result.available is True
        data = result.data
        assert data["days"] == "1"
        assert data["hours"] == "1"
        assert data["total_seconds"] == "90000"

    @patch.object(countdown_module, "datetime")
    def test_fetch_data_default_event_name(self, mock_datetime, sample_manifest):
        """Test default event name when not configured."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_now = datetime(2025, 5, 24, 20, 50, 0, tzinfo=tz)
        mock_datetime.now.return_value = mock_now
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = {
            "target_datetime": "2025-06-15T00:00:00",
            "timezone": "America/Los_Angeles",
        }
        result = plugin.fetch_data()

        assert result.data["event_name"] == "Event"


class TestCountdownCountUp:
    """Count-up ("days since") mode — #1795."""

    @patch.object(countdown_module, "datetime")
    def test_count_up_past_target_counts_elapsed_time(self, mock_datetime, sample_manifest, sample_config):
        """With count_up on and a past target, values count upward from it."""
        tz = ZoneInfo("America/Los_Angeles")
        # 30 days, 20 hours, 50 minutes after the 2025-06-15T00:00:00 target.
        mock_datetime.now.return_value = datetime(2025, 7, 15, 20, 50, 0, tzinfo=tz)
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = {**sample_config, "count_up": True}
        result = plugin.fetch_data()

        assert result.available is True
        data = result.data
        assert data["days"] == "30"
        assert data["hours"] == "20"
        assert data["minutes"] == "50"
        assert data["seconds"] == "0"
        assert data["total_seconds"] == "2667000"
        assert data["is_expired"] == "true"
        assert data["is_count_up"] == "true"
        assert data["formatted"] == "30D 20H 50M"

    @patch.object(countdown_module, "datetime")
    def test_count_up_flagship_display_says_since(self, mock_datetime, sample_manifest, sample_config):
        """Flagship display announces time SINCE the event, not a passed event."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_datetime.now.return_value = datetime(2025, 7, 15, 20, 50, 0, tzinfo=tz)
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = {**sample_config, "count_up": True}
        lines = plugin.get_data(BoardContext.from_device_type("flagship")).formatted_lines

        assert lines is not None
        assert len(lines) == 6
        assert all(len(line) <= 22 for line in lines)
        assert "SINCE" in lines[0].upper()
        assert not any("PASSED" in line.upper() for line in lines)
        assert "30 DAYS" in lines[3].upper()

    @patch.object(countdown_module, "datetime")
    def test_count_up_note_compact_says_since(self, mock_datetime, sample_manifest, sample_config):
        """Note (15x3) count-up layout fits and says SINCE instead of TO GO."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_datetime.now.return_value = datetime(2025, 7, 15, 20, 50, 0, tzinfo=tz)
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = {**sample_config, "count_up": True}
        lines = plugin.get_data(BoardContext.from_device_type("note")).formatted_lines

        assert lines is not None
        assert len(lines) == 3
        assert all(len(line) <= 15 for line in lines)
        assert any("SINCE" in line.upper() for line in lines)
        assert not any("TO GO" in line.upper() for line in lines)

    @patch.object(countdown_module, "datetime")
    def test_count_up_future_target_counts_down_until_it_arrives(self, mock_datetime, sample_manifest, sample_config):
        """count_up with a future target counts down to it (then up after)."""
        tz = ZoneInfo("America/Los_Angeles")
        # 21 days, 3 hours, 10 minutes before the target.
        mock_datetime.now.return_value = datetime(2025, 5, 24, 20, 50, 0, tzinfo=tz)
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = {**sample_config, "count_up": True}
        result = plugin.fetch_data()

        data = result.data
        assert data["days"] == "21"
        assert data["hours"] == "3"
        assert data["minutes"] == "10"
        assert data["is_expired"] == "false"
        assert data["is_count_up"] == "false"
        assert data["formatted"] == "21D 3H 10M"

    @patch.object(countdown_module, "datetime")
    def test_count_up_off_past_target_still_reports_expired_zeros(self, mock_datetime, sample_manifest, sample_config):
        """Default (count_up off) keeps the historical expired behavior exactly."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_datetime.now.return_value = datetime(2025, 7, 1, 0, 0, 0, tzinfo=tz)
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = sample_config
        data = plugin.fetch_data().data

        assert data["is_expired"] == "true"
        assert data["is_count_up"] == "false"
        assert data["total_seconds"] == "0"
        assert data["formatted"] == "Event has passed"

    def test_manifest_declares_count_up_boolean_default_off(self):
        """count_up is a boolean setting defaulting to false in the schema."""
        manifest_path = Path(__file__).parent.parent / "manifest.json"
        with open(manifest_path) as f:
            manifest = json.load(f)

        prop = manifest["settings_schema"]["properties"]["count_up"]
        assert prop["type"] == "boolean"
        assert prop["default"] is False


class TestCountdownHubTimezone:
    """B19: with no timezone of its own the countdown uses the hub's, as date_time does."""

    def test_manifest_timezone_has_no_fixed_default(self, sample_manifest):
        """A fixed default (America/Los_Angeles) would be seeded into every new config."""
        prop = sample_manifest["settings_schema"]["properties"]["timezone"]
        assert "default" not in prop

    def test_fetch_data_uses_hub_timezone_when_unset(self, sample_manifest):
        plugin = CountdownPlugin(sample_manifest)
        plugin.config = {"target_datetime": "2030-01-01T00:00:00"}
        with (
            patch("src.config.Config") as mock_config,
            patch.object(countdown_module, "ZoneInfo", wraps=ZoneInfo) as zone,
        ):
            mock_config.GENERAL_TIMEZONE = "Asia/Tokyo"
            result = plugin.fetch_data()
        assert result.available is True
        assert zone.call_args_list[0].args == ("Asia/Tokyo",)

    def test_plugin_timezone_still_wins(self, sample_manifest):
        plugin = CountdownPlugin(sample_manifest)
        plugin.config = {"target_datetime": "2030-01-01T00:00:00", "timezone": "Europe/London"}
        with (
            patch("src.config.Config") as mock_config,
            patch.object(countdown_module, "ZoneInfo", wraps=ZoneInfo) as zone,
        ):
            mock_config.GENERAL_TIMEZONE = "Asia/Tokyo"
            plugin.fetch_data()
        assert zone.call_args_list[0].args == ("Europe/London",)


class TestCountdownManifestMetadata:
    """Tests for the rich metadata format in the countdown manifest."""

    def test_manifest_uses_dict_simple_format(self):
        """Manifest uses the dict format for simple variables with metadata."""
        manifest_path = Path(__file__).parent.parent / "manifest.json"
        with open(manifest_path) as f:
            manifest = json.load(f)

        simple = manifest["variables"]["simple"]
        assert isinstance(simple, dict), "simple should use the rich dict format"

    def test_all_variables_have_descriptions(self):
        """Every variable in the manifest has a description."""
        manifest_path = Path(__file__).parent.parent / "manifest.json"
        with open(manifest_path) as f:
            manifest = json.load(f)

        simple = manifest["variables"]["simple"]
        for var_name, meta in simple.items():
            assert meta.get("description"), f"Variable '{var_name}' missing description"

    def test_all_variables_have_valid_groups(self):
        """Every variable references a group that is defined."""
        manifest_path = Path(__file__).parent.parent / "manifest.json"
        with open(manifest_path) as f:
            manifest = json.load(f)

        groups = set(manifest["variables"].get("groups", {}).keys())
        simple = manifest["variables"]["simple"]
        for var_name, meta in simple.items():
            group = meta.get("group", "")
            if group:
                assert group in groups, f"Variable '{var_name}' references undefined group '{group}'"

    def test_groups_are_defined(self):
        """Manifest defines variable groups."""
        manifest_path = Path(__file__).parent.parent / "manifest.json"
        with open(manifest_path) as f:
            manifest = json.load(f)

        groups = manifest["variables"].get("groups", {})
        assert len(groups) > 0, "Manifest should define at least one group"
        for group_id, group_def in groups.items():
            assert "label" in group_def, f"Group '{group_id}' missing label"


class TestCountdownBoardAwareness:
    """The countdown display adapts to the board it renders on."""

    @patch.object(countdown_module, "datetime")
    def test_flagship_unchanged_six_lines(self, mock_datetime, sample_manifest, sample_config):
        """Flagship (22x6) keeps the full six-line labelled layout."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_datetime.now.return_value = datetime(2025, 5, 24, 20, 50, 0, tzinfo=tz)
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = sample_config
        result = plugin.get_data(BoardContext.from_device_type("flagship"))

        lines = result.formatted_lines
        assert lines is not None
        assert len(lines) == 6
        assert all(len(line) <= 22 for line in lines)
        assert "COUNTDOWN" in lines[0].upper()

    @patch.object(countdown_module, "datetime")
    def test_note_compact_three_lines(self, mock_datetime, sample_manifest, sample_config):
        """Note (15x3) drops to a compact three-line layout that fits 15 cols."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_datetime.now.return_value = datetime(2025, 5, 24, 20, 50, 0, tzinfo=tz)
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = sample_config
        result = plugin.get_data(BoardContext.from_device_type("note"))

        lines = result.formatted_lines
        assert lines is not None
        assert len(lines) == 3
        assert all(len(line) <= 15 for line in lines)

    @patch.object(countdown_module, "datetime")
    def test_note_compact_expired(self, mock_datetime, sample_manifest, sample_config):
        """An expired event on a Note still fits the compact three-line layout."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_datetime.now.return_value = datetime(2025, 7, 1, 0, 0, 0, tzinfo=tz)
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = sample_config
        lines = plugin.get_data(BoardContext.from_device_type("note")).formatted_lines

        assert lines is not None
        assert len(lines) == 3
        assert all(len(line) <= 15 for line in lines)
        assert any("PASSED" in line.upper() for line in lines)

    @patch.object(countdown_module, "datetime")
    def test_expired_event_fits_a_15_wide_board_taller_than_a_note(self, mock_datetime, sample_manifest, sample_config):
        """A 15x5 FiestaPanel (or a 1x4 note array) gets the full layout, whose
        16-tile "EVENT HAS PASSED" does not fit 15 columns — it must wrap."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_datetime.now.return_value = datetime(2025, 7, 1, 0, 0, 0, tzinfo=tz)
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = sample_config
        lines = plugin.get_data(BoardContext("panel", rows=5, cols=15)).formatted_lines

        assert len(lines) <= 5
        assert all(len(line) <= 15 for line in lines)
        assert [line.strip() for line in lines if "PASSED" in line] == ["HAS PASSED"]

    @patch.object(countdown_module, "datetime")
    def test_a_10_wide_led_board_gets_a_header_that_fits(self, mock_datetime, sample_manifest, sample_config):
        """A Pixoo 64 in its large 5x7 face is 8x10: "COUNTDOWN UNTIL" (15
        tiles) does not fit 10 columns, so the header shortens."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_datetime.now.return_value = datetime(2025, 5, 24, 20, 50, 0, tzinfo=tz)
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = sample_config
        lines = plugin.get_data(BoardContext("panel", rows=8, cols=10)).formatted_lines

        assert all(len(line) <= 10 for line in lines), lines
        assert lines[0].strip() == "COUNTDOWN"

    @patch.object(countdown_module, "datetime")
    def test_expired_event_stays_on_one_row_when_it_fits(self, mock_datetime, sample_manifest, sample_config):
        tz = ZoneInfo("America/Los_Angeles")
        mock_datetime.now.return_value = datetime(2025, 7, 1, 0, 0, 0, tzinfo=tz)
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = sample_config
        lines = plugin.get_data(BoardContext("panel", rows=7, cols=17)).formatted_lines

        assert any(line.strip() == "EVENT HAS PASSED" for line in lines)

    @patch.object(countdown_module, "datetime")
    def test_per_board_cache_isolation(self, mock_datetime, sample_manifest, sample_config):
        """Flagship and Note renders cache independently (no cross-contamination)."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_datetime.now.return_value = datetime(2025, 5, 24, 20, 50, 0, tzinfo=tz)
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = sample_config

        flagship_lines = plugin.get_data(BoardContext.from_device_type("flagship")).formatted_lines
        note_lines = plugin.get_data(BoardContext.from_device_type("note")).formatted_lines

        assert len(flagship_lines) == 6
        assert len(note_lines) == 3
        # Re-fetching flagship within TTL must still return the 6-line layout,
        # not the 3-line note variant that was cached afterwards.
        assert len(plugin.get_data(BoardContext.from_device_type("flagship")).formatted_lines) == 6

    @patch.object(countdown_module, "datetime")
    def test_no_board_defaults_to_flagship(self, mock_datetime, sample_manifest, sample_config):
        """With no board bound, output matches the historical 22x6 layout."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_datetime.now.return_value = datetime(2025, 5, 24, 20, 50, 0, tzinfo=tz)
        mock_datetime.fromisoformat = datetime.fromisoformat

        plugin = CountdownPlugin(sample_manifest)
        plugin.config = sample_config
        result = plugin.get_data()  # no board

        assert result.formatted_lines is not None
        assert len(result.formatted_lines) == 6


class TestCountdownCacheFreshness:
    """The countdown plugin must never be served from a stale cache (#1738)."""

    @patch.object(countdown_module, "datetime")
    def test_get_data_reflects_advanced_clock(self, mock_datetime, sample_manifest, sample_config):
        """A get_data() call after the wall clock moves reports the shorter remaining time."""
        tz = ZoneInfo("America/Los_Angeles")
        mock_datetime.fromisoformat = datetime.fromisoformat
        plugin = CountdownPlugin(sample_manifest)
        plugin.config = sample_config

        mock_datetime.now.return_value = datetime(2025, 6, 14, 22, 0, 0, tzinfo=tz)
        assert plugin.get_data().data["formatted"] == "0D 2H 0M"

        mock_datetime.now.return_value = datetime(2025, 6, 14, 23, 0, 0, tzinfo=tz)
        assert plugin.get_data().data["formatted"] == "0D 1H 0M"
