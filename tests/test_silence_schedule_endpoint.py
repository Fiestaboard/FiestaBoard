"""Tests for the dedicated silence schedule settings endpoint.

`silence_schedule` is a system feature (not a plugin), so it has its own
endpoint at `PUT /settings/silence-schedule` backed by
`config_manager.set_feature("silence_schedule", ...)`. These tests cover the
happy path, validation errors, round-trip via `get_feature`, and that
`/silence-status` reflects writes made through this endpoint.
"""

from unittest.mock import Mock, patch

import pytest
from fastapi.testclient import TestClient

from src.api_server import app


@pytest.fixture
def client():
    return TestClient(app)


@pytest.fixture
def mock_config_manager_for_silence():
    """Mock config manager with a working silence_schedule feature."""
    # Both bindings: PUT /settings/silence-schedule still resolves through
    # api_server, GET /silence-status resolves through the service router.
    with (
        patch("src.api_server.get_config_manager") as mock_get,
        patch("src.service_api.routes.get_config_manager", new=mock_get),
    ):
        cm = Mock()
        store = {"enabled": False, "start_time": "04:00+00:00", "end_time": "15:00+00:00"}

        def _get_feature(name):
            if name == "silence_schedule":
                return dict(store)
            return {}

        def _set_feature(name, value):
            if name == "silence_schedule":
                store.clear()
                store.update(value)
                return True
            return False

        cm.get_feature.side_effect = _get_feature
        cm.set_feature.side_effect = _set_feature
        cm.migrate_silence_schedule_to_utc.return_value = False
        mock_get.return_value = cm
        yield cm, store


@pytest.fixture
def pages_exist():
    """Every page id names a page: a page-mode write must name a real one (walk S-f)."""
    with patch("src.api_server.get_page_service") as get_page_service:
        get_page_service.return_value.get_page.return_value = Mock()
        yield get_page_service


class TestUpdateSilenceScheduleEndpoint:
    def test_update_success(self, client, mock_config_manager_for_silence):
        cm, _store = mock_config_manager_for_silence
        response = client.put(
            "/settings/silence-schedule",
            json={
                "enabled": True,
                "start_time": "04:00+00:00",
                "end_time": "15:00+00:00",
            },
        )

        assert response.status_code == 200
        data = response.json()
        # "status" dropped by the conventions pass (Phase 2, Task 8).
        assert data["config"]["enabled"] is True
        assert data["config"]["start_time"] == "04:00+00:00"
        assert data["config"]["end_time"] == "15:00+00:00"
        # Default mode is now "freeze"; indicator fields fall back to defaults
        assert data["config"]["mode"] == "freeze"
        assert data["config"]["page_id"] is None
        assert data["config"]["indicator_text"] == "SNOOZING"
        assert data["config"]["indicator_position"] == "center"

        cm.set_feature.assert_called_once_with(
            "silence_schedule",
            {
                "enabled": True,
                "start_time": "04:00+00:00",
                "end_time": "15:00+00:00",
                "mode": "freeze",
                "page_id": None,
                "indicator_text": "SNOOZING",
                "indicator_position": "center",
                "show_queued_on_exit": False,
            },
        )

    def test_update_roundtrip_via_get_feature(self, client, mock_config_manager_for_silence):
        _cm, store = mock_config_manager_for_silence
        client.put(
            "/settings/silence-schedule",
            json={
                "enabled": True,
                "start_time": "05:30+00:00",
                "end_time": "13:15+00:00",
            },
        )

        # Feature dict should reflect the write
        assert store == {
            "enabled": True,
            "start_time": "05:30+00:00",
            "end_time": "13:15+00:00",
            "mode": "freeze",
            "page_id": None,
            "indicator_text": "SNOOZING",
            "indicator_position": "center",
            "show_queued_on_exit": False,
        }

    def test_update_missing_fields_returns_422(self, client, mock_config_manager_for_silence):
        response = client.put(
            "/settings/silence-schedule",
            json={"enabled": True},
        )
        assert response.status_code == 422

    def test_update_wrong_types_returns_422(self, client, mock_config_manager_for_silence):
        response = client.put(
            "/settings/silence-schedule",
            json={
                "enabled": "yes",
                "start_time": 0,
                "end_time": None,
            },
        )
        assert response.status_code == 422

    def test_update_persist_failure_returns_500(self, client):
        with patch("src.api_server.get_config_manager") as mock_get:
            cm = Mock()
            cm.set_feature.return_value = False
            cm.get_feature.return_value = {}
            mock_get.return_value = cm

            response = client.put(
                "/settings/silence-schedule",
                json={
                    "enabled": True,
                    "start_time": "04:00+00:00",
                    "end_time": "15:00+00:00",
                },
            )
            assert response.status_code == 500

    def test_silence_status_reflects_write(self, client, mock_config_manager_for_silence):
        """After writing via the endpoint, /silence-status should see the new values."""
        client.put(
            "/settings/silence-schedule",
            json={
                "enabled": True,
                "start_time": "04:00+00:00",
                "end_time": "15:00+00:00",
            },
        )

        response = client.get("/silence-status")
        assert response.status_code == 200
        data = response.json()
        assert data["enabled"] is True
        assert data["start_time_utc"] == "04:00+00:00"
        assert data["end_time_utc"] == "15:00+00:00"
        # New silence-mode fields are surfaced
        assert data["mode"] == "freeze"
        assert data["page_id"] is None
        assert data["indicator_text"] == "SNOOZING"
        assert data["indicator_position"] == "center"


class TestSilenceScheduleModes:
    """Tests for the silence-mode options (indicator/freeze/page)."""

    def test_freeze_mode_persists(self, client, mock_config_manager_for_silence):
        _, store = mock_config_manager_for_silence
        response = client.put(
            "/settings/silence-schedule",
            json={
                "enabled": True,
                "start_time": "04:00+00:00",
                "end_time": "15:00+00:00",
                "mode": "freeze",
            },
        )
        assert response.status_code == 200
        assert response.json()["config"]["mode"] == "freeze"
        assert store["mode"] == "freeze"

    def test_page_mode_requires_page_id(self, client, mock_config_manager_for_silence):
        response = client.put(
            "/settings/silence-schedule",
            json={
                "enabled": True,
                "start_time": "04:00+00:00",
                "end_time": "15:00+00:00",
                "mode": "page",
            },
        )
        assert response.status_code == 400

    def test_page_mode_with_page_id(self, client, mock_config_manager_for_silence, pages_exist):
        _, store = mock_config_manager_for_silence
        response = client.put(
            "/settings/silence-schedule",
            json={
                "enabled": True,
                "start_time": "04:00+00:00",
                "end_time": "15:00+00:00",
                "mode": "page",
                "page_id": "page-abc",
            },
        )
        assert response.status_code == 200
        config = response.json()["config"]
        assert config["mode"] == "page"
        assert config["page_id"] == "page-abc"
        assert store["page_id"] == "page-abc"

    # CHANGED (w0/schema-honesty): 200-with-"freeze" -> 422. `mode` now
    # declares its vocabulary (src.config.SilenceMode), so an unknown mode is
    # refused instead of silently becoming "freeze" — a client that asked for
    # "indicater" used to get a frozen board and a 200 saying it worked.
    def test_invalid_mode_is_refused(self, client, mock_config_manager_for_silence):
        response = client.put(
            "/settings/silence-schedule",
            json={
                "enabled": True,
                "start_time": "04:00+00:00",
                "end_time": "15:00+00:00",
                "mode": "garbage",
            },
        )
        assert response.status_code == 422

    def test_omitting_mode_still_defaults_to_freeze(self, client, mock_config_manager_for_silence):
        """The fallback that remains: absent is not the same as invalid."""
        response = client.put(
            "/settings/silence-schedule",
            json={"enabled": True, "start_time": "04:00+00:00", "end_time": "15:00+00:00"},
        )
        assert response.status_code == 200
        assert response.json()["config"]["mode"] == "freeze"

    def test_silence_status_exposes_mode_and_page_id(self, client, mock_config_manager_for_silence, pages_exist):
        client.put(
            "/settings/silence-schedule",
            json={
                "enabled": True,
                "start_time": "04:00+00:00",
                "end_time": "15:00+00:00",
                "mode": "page",
                "page_id": "page-xyz",
            },
        )
        response = client.get("/silence-status")
        assert response.status_code == 200
        data = response.json()
        assert data["mode"] == "page"
        assert data["page_id"] == "page-xyz"


class TestSilenceIndicatorTextAndPosition:
    """Tests for the indicator_text and indicator_position fields."""

    def _put(self, client, **extra):
        body = {
            "enabled": True,
            "start_time": "04:00+00:00",
            "end_time": "15:00+00:00",
            "mode": "indicator",
        }
        body.update(extra)
        return client.put("/settings/silence-schedule", json=body)

    def test_custom_indicator_text_is_uppercased(self, client, mock_config_manager_for_silence):
        _, store = mock_config_manager_for_silence
        response = self._put(client, indicator_text="bedtime")
        assert response.status_code == 200
        assert response.json()["config"]["indicator_text"] == "BEDTIME"
        assert store["indicator_text"] == "BEDTIME"

    def test_indicator_text_is_stripped(self, client, mock_config_manager_for_silence):
        _, store = mock_config_manager_for_silence
        response = self._put(client, indicator_text="  hush  ")
        assert response.status_code == 200
        assert response.json()["config"]["indicator_text"] == "HUSH"
        assert store["indicator_text"] == "HUSH"

    def test_whitespace_only_text_falls_back_to_default(self, client, mock_config_manager_for_silence):
        _, store = mock_config_manager_for_silence
        response = self._put(client, indicator_text="   ")
        assert response.status_code == 200
        assert response.json()["config"]["indicator_text"] == "SNOOZING"
        assert store["indicator_text"] == "SNOOZING"

    def test_missing_text_defaults_to_snoozing(self, client, mock_config_manager_for_silence):
        _, store = mock_config_manager_for_silence
        response = self._put(client)  # no indicator_text
        assert response.status_code == 200
        assert response.json()["config"]["indicator_text"] == "SNOOZING"
        assert store["indicator_text"] == "SNOOZING"

    def test_null_text_defaults_to_snoozing(self, client, mock_config_manager_for_silence):
        _, _store = mock_config_manager_for_silence
        response = self._put(client, indicator_text=None)
        assert response.status_code == 200
        assert response.json()["config"]["indicator_text"] == "SNOOZING"

    @pytest.mark.parametrize(
        "position",
        ["center", "top-left", "top-right", "bottom-left", "bottom-right"],
    )
    def test_each_valid_position_persists(self, client, mock_config_manager_for_silence, position):
        _, store = mock_config_manager_for_silence
        response = self._put(client, indicator_position=position)
        assert response.status_code == 200
        assert response.json()["config"]["indicator_position"] == position
        assert store["indicator_position"] == position

    def test_invalid_position_falls_back_to_center(self, client, mock_config_manager_for_silence):
        _, store = mock_config_manager_for_silence
        response = self._put(client, indicator_position="upside-down")
        assert response.status_code == 200
        assert response.json()["config"]["indicator_position"] == "center"
        assert store["indicator_position"] == "center"

    def test_missing_position_defaults_to_center(self, client, mock_config_manager_for_silence):
        _, _store = mock_config_manager_for_silence
        response = self._put(client)
        assert response.status_code == 200
        assert response.json()["config"]["indicator_position"] == "center"

    def test_combined_indicator_settings_roundtrip(self, client, mock_config_manager_for_silence):
        _, _store = mock_config_manager_for_silence
        response = self._put(
            client,
            indicator_text="quiet hours",
            indicator_position="bottom-right",
        )
        assert response.status_code == 200
        cfg = response.json()["config"]
        assert cfg["mode"] == "indicator"
        assert cfg["indicator_text"] == "QUIET HOURS"
        assert cfg["indicator_position"] == "bottom-right"

        status = client.get("/silence-status")
        assert status.status_code == 200
        data = status.json()
        assert data["indicator_text"] == "QUIET HOURS"
        assert data["indicator_position"] == "bottom-right"

    def test_long_text_is_persisted_unchanged(self, client, mock_config_manager_for_silence):
        """Endpoint should not truncate; truncation happens at render time."""
        _, _store = mock_config_manager_for_silence
        long_text = "A" * 50
        response = self._put(client, indicator_text=long_text)
        assert response.status_code == 200
        assert response.json()["config"]["indicator_text"] == long_text


class TestSilenceStatusSecondsUntilNextChange:
    """Tests for the seconds_until_next_change field driving the home banner."""

    @staticmethod
    def _patch_now(monkeypatch, fixed_utc):
        from datetime import UTC, datetime

        from src import time_service as ts_mod

        ts_mod.reset_time_service()
        service = ts_mod.get_time_service()

        def fake_now():
            return datetime.fromisoformat(fixed_utc).replace(tzinfo=UTC)

        monkeypatch.setattr(service, "get_current_utc", fake_now)
        return service

    def test_returns_none_when_disabled(self, client, mock_config_manager_for_silence, monkeypatch):
        self._patch_now(monkeypatch, "2024-01-15T12:00:00")
        # Default fixture has enabled=False
        response = client.get("/silence-status")
        assert response.status_code == 200
        assert response.json()["seconds_until_next_change"] is None

    def test_counts_down_to_silence_start(self, client, mock_config_manager_for_silence, monkeypatch):
        """When silence is enabled and inactive, count down to start_time."""
        self._patch_now(monkeypatch, "2024-01-15T11:58:30")
        client.put(
            "/settings/silence-schedule",
            json={
                "enabled": True,
                "start_time": "12:00+00:00",  # 1m30s away
                "end_time": "20:00+00:00",
            },
        )
        response = client.get("/silence-status")
        assert response.status_code == 200
        data = response.json()
        assert data["active"] is False
        assert data["seconds_until_next_change"] == 90

    def test_counts_down_to_silence_end_when_active(self, client, mock_config_manager_for_silence, monkeypatch):
        """When already in silence, count down to end_time."""
        self._patch_now(monkeypatch, "2024-01-15T19:30:00")
        client.put(
            "/settings/silence-schedule",
            json={
                "enabled": True,
                "start_time": "12:00+00:00",
                "end_time": "20:00+00:00",  # 30m away
            },
        )
        response = client.get("/silence-status")
        assert response.status_code == 200
        data = response.json()
        assert data["active"] is True
        assert data["seconds_until_next_change"] == 30 * 60

    def test_wraps_to_tomorrow_when_boundary_already_passed(self, client, mock_config_manager_for_silence, monkeypatch):
        """parse_iso_time anchors to today; if start is earlier than now, add 24h."""
        self._patch_now(monkeypatch, "2024-01-15T13:00:00")
        client.put(
            "/settings/silence-schedule",
            json={
                "enabled": True,
                "start_time": "12:00+00:00",  # earlier today
                "end_time": "10:00+00:00",  # also earlier today (window wraps midnight)
            },
        )
        response = client.get("/silence-status")
        assert response.status_code == 200
        data = response.json()
        # 13:00 is inside a 12:00->10:00(+1d) window, so silence is active and
        # we count down to end_time (10:00 tomorrow = 21h away).
        assert data["active"] is True
        assert data["seconds_until_next_change"] == 21 * 3600


def test_silence_status_performs_no_config_writes(client, mock_config_manager_for_silence):
    """GET /silence-status is a read; it must not write config (#1746).

    The handler used to call ``migrate_silence_schedule_to_utc()``, turning a
    plain status poll — which the UI polls on a timer — into a config
    read-modify-write. The migration belongs at startup instead.
    """
    cm, _store = mock_config_manager_for_silence

    response = client.get("/silence-status")

    assert response.status_code == 200
    cm.migrate_silence_schedule_to_utc.assert_not_called()
    cm.set_feature.assert_not_called()


def test_startup_runs_the_silence_migration():
    """#1746: the migration moves to startup, so it runs once per boot."""
    from src import api_server

    cm = Mock()
    cm.migrate_silence_schedule_to_utc.return_value = True
    with patch("src.api_server.get_config_manager", return_value=cm):
        api_server._run_startup_migrations()

    cm.migrate_silence_schedule_to_utc.assert_called_once_with()


def test_startup_migration_failure_does_not_block_boot():
    """A broken migration must not take the API down on startup."""
    from src import api_server

    cm = Mock()
    cm.migrate_silence_schedule_to_utc.side_effect = RuntimeError("disk on fire")
    with patch("src.api_server.get_config_manager", return_value=cm):
        api_server._run_startup_migrations()  # must not raise
