"""A permanent manual write ends the board's timed override.

Upgrade QA: send a page for 60 minutes, then a permanent message (no
duration). The next display tick painted the OLD timed page back over the
permanent message, and ``GET /v1/boards/{b}`` kept reporting the stale
override, because nothing on the manual-write path touched the stored
override.

A manual write that the board accepted replaces whatever was on it,
including a timed override's content: the override is cleared, and the
engine keeps the manual content up until its source content next changes
(#1794), exactly as it does for a manual write with no override running.
A held write (silence) never reached the board and ends nothing.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import pytest

from src.settings.service import SettingsService, TemporaryOverride
from tests.test_per_board_engine import _board, _drive, _page_service, _schedule_service, _service_with_runtimes
from tests.test_v1_contract import RUNTIME_SERVICE, SERVICE, _seed_page, boards, client  # noqa: F401 - fixtures

BOARD = "board-1"


@pytest.fixture
def store(tmp_path):
    with patch("src.config.Config") as cfg:
        cfg.FB_TRANSITION_STRATEGY = "column"
        cfg.FB_TRANSITION_INTERVAL_MS = 100
        cfg.FB_TRANSITION_STEP_SIZE = 2
        cfg.OUTPUT_TARGET = "board"
        path = tmp_path / "settings.json"
        path.write_text(
            json.dumps(
                {"board": {"boards": [{"id": BOARD, "name": "Lobby", "device_type": "flagship"}]}},
            )
        )
        yield SettingsService(settings_file=str(path))


def _timed(page_id: str, minutes: int = 60) -> TemporaryOverride:
    return TemporaryOverride(page_id=page_id, expires_at=(datetime.now(UTC) + timedelta(minutes=minutes)).isoformat())


def _mark(svc, store):
    """A manual write landed on the board (the executor's ``_after_send``)."""
    with patch("src.main.get_settings_service", return_value=store):
        svc.mark_showing_out_of_band(BOARD)


def _pass(svc, store, pages, schedule, *, wait=False):
    """One display pass; by default the engine tick's fire-and-forget mode."""
    sent = _drive(svc, [_board(BOARD, "Lobby")], settings=store, pages=pages, schedule=schedule, wait=wait)
    assert svc.wait_until_idle(timeout=5)
    return sent


def test_a_permanent_message_after_a_timed_page_sent_by_api_is_not_painted_over(store):
    """The QA sequence: both writes went straight to the board, out of band."""
    svc, clients = _service_with_runtimes([_board(BOARD, "Lobby")])
    pages = _page_service({"pS": {"content": "SCHEDULED"}, "pT": {"content": "TIMED"}})
    schedule = _schedule_service({BOARD: "pS"})
    _pass(svc, store, pages, schedule)  # the engine shows the schedule's page

    # POST /v1/boards/b/message {"page_id": "pT", "duration_minutes": 60}:
    # the write lands, then the override is armed.
    _mark(svc, store)
    store.set_temporary_override(_timed("pT"), board_id=BOARD)
    # POST /v1/boards/b/message {"text": "PERMANENT MESSAGE"}
    _mark(svc, store)

    assert store.get_temporary_override(BOARD) is None
    clients[BOARD].render.reset_mock()
    _pass(svc, store, pages, schedule)
    assert not clients[BOARD].render.called, "the next tick repainted over the permanent message"

    from src.main import resolve_board_ref

    with patch("src.main.get_settings_service", return_value=store):
        # The board's source is what it resolves to without the override
        # (this store has Schedule Mode off, so the pinned page), not the
        # stale override GET /v1/boards/{b} kept reporting.
        assert resolve_board_ref(BOARD) == ("pS", "manual")


def test_a_permanent_message_over_an_override_the_engine_painted_stays_up(store):
    """Change Page's timed override is painted by the engine itself. Ending it
    must not swap the timed page for the schedule's page either."""
    svc, clients = _service_with_runtimes([_board(BOARD, "Lobby")])
    pages = _page_service({"pS": {"content": "SCHEDULED"}, "pT": {"content": "TIMED"}})
    schedule = _schedule_service({BOARD: "pS"})
    store.set_temporary_override(_timed("pT"), board_id=BOARD)
    _pass(svc, store, pages, schedule)
    assert svc.runtimes[BOARD].last_active_page_id == "pT"

    _mark(svc, store)

    assert store.get_temporary_override(BOARD) is None
    clients[BOARD].render.reset_mock()
    _pass(svc, store, pages, schedule)
    assert not clients[BOARD].render.called, "the schedule's page replaced the permanent message"
    assert svc.is_showing_out_of_band(BOARD) is True


def test_the_message_gives_way_when_the_source_content_next_changes(store):
    """The adopted baseline is consumed once; it never swallows a real change."""
    svc, clients = _service_with_runtimes([_board(BOARD, "Lobby")])
    specs = {"pS": {"content": "SCHEDULED"}, "pT": {"content": "TIMED"}}
    pages = _page_service(specs)
    schedule = _schedule_service({BOARD: "pS"})
    store.set_temporary_override(_timed("pT"), board_id=BOARD)
    _pass(svc, store, pages, schedule)
    _mark(svc, store)
    _pass(svc, store, pages, schedule)

    specs["pS"]["content"] = "SCHEDULED, UPDATED"
    clients[BOARD].render.reset_mock()
    _pass(svc, store, pages, schedule)
    assert clients[BOARD].render.called
    assert svc.is_showing_out_of_band(BOARD) is False


def test_a_manual_write_with_no_override_keeps_todays_behaviour(store):
    svc, clients = _service_with_runtimes([_board(BOARD, "Lobby")])
    specs = {"pS": {"content": "SCHEDULED"}}
    pages = _page_service(specs)
    schedule = _schedule_service({BOARD: "pS"})
    _pass(svc, store, pages, schedule)
    _mark(svc, store)

    specs["pS"]["content"] = "CHANGED"
    clients[BOARD].render.reset_mock()
    _pass(svc, store, pages, schedule)
    assert clients[BOARD].render.called


def test_an_explicit_refresh_still_repaints(store):
    """Refresh Display (a ``wait=True`` pass) is a user asking for the page."""
    svc, clients = _service_with_runtimes([_board(BOARD, "Lobby")])
    pages = _page_service({"pS": {"content": "SCHEDULED"}, "pT": {"content": "TIMED"}})
    schedule = _schedule_service({BOARD: "pS"})
    store.set_temporary_override(_timed("pT"), board_id=BOARD)
    _pass(svc, store, pages, schedule)
    _mark(svc, store)

    clients[BOARD].render.reset_mock()
    _pass(svc, store, pages, schedule, wait=True)
    assert clients[BOARD].render.called


# --- Through /v1, the way the QA (and the web UI's send endpoint) did it ------------


def test_v1_permanent_message_ends_the_timed_page(client, boards):  # noqa: F811
    from src.main import BoardRuntime, DisplayService
    from src.settings.service import get_settings_service

    primary, _ = boards
    page_id = _seed_page(client, "Timed")
    svc = DisplayService()
    board_client = _v1_board_client()
    svc.runtimes = {primary: BoardRuntime(client=board_client, board_id=primary)}
    svc._primary_board_id = primary

    with patch(SERVICE, return_value=svc), patch(RUNTIME_SERVICE, return_value=svc):
        timed = client.post("/v1/boards/primary/message", json={"page_id": page_id, "duration_minutes": 60})
        assert timed.status_code == 200, timed.text
        assert get_settings_service().get_temporary_override(primary) is not None

        permanent = client.post("/v1/boards/primary/message", json={"text": "PERMANENT MESSAGE"})
        assert permanent.status_code == 200, permanent.text

        assert get_settings_service().get_temporary_override(primary) is None
        detail = client.get("/v1/boards/primary").json()
    assert detail["source"] != "override"
    assert detail["override_expires_at"] is None and detail["override_page_id"] is None


def test_v1_a_new_timed_message_replaces_the_running_one(client, boards):  # noqa: F811
    from src.main import BoardRuntime, DisplayService
    from src.settings.service import get_settings_service

    primary, _ = boards
    page_id = _seed_page(client, "Timed")
    svc = DisplayService()
    svc.runtimes = {primary: BoardRuntime(client=_v1_board_client(), board_id=primary)}
    svc._primary_board_id = primary

    with patch(SERVICE, return_value=svc), patch(RUNTIME_SERVICE, return_value=svc):
        client.post("/v1/boards/primary/message", json={"page_id": page_id, "duration_minutes": 60})
        again = client.post("/v1/boards/primary/message", json={"text": "BACK IN 5", "duration_minutes": 5})
        assert again.status_code == 200, again.text

    override = get_settings_service().get_temporary_override(primary)
    assert override is not None and override.page_id is None and override.template


def _v1_board_client():
    from tests.test_v1_contract import _board_client

    board_client = _board_client()
    board_client.is_virtual = False
    return board_client


def test_an_expired_override_is_left_for_its_revert(store):
    """A write after expiry but before the engine consumed it must not swallow
    the pending ``page`` revert that re-pins the board."""
    expired = TemporaryOverride(
        page_id="pT",
        expires_at=(datetime.now(UTC) - timedelta(minutes=1)).isoformat(),
        revert_mode="page",
        revert_page_id="pR",
    )
    store.set_temporary_override(expired, board_id=BOARD)
    svc, _clients = _service_with_runtimes([_board(BOARD, "Lobby")])

    _mark(svc, store)

    assert store.peek_temporary_override(BOARD) is not None
    assert svc.runtimes[BOARD].adopt_source_baseline is False
