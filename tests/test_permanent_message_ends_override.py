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
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from src.settings.service import SettingsService, TemporaryOverride
from tests.test_native_playlist import native_engine  # noqa: F401 - fixture
from tests.test_per_board_engine import (
    _board,
    _drive,
    _page_service,
    _schedule_service,
    _service_with_runtimes,
    _time_service,
)
from tests.test_v1_contract import RUNTIME_SERVICE, SERVICE, _seed_page, boards, client  # noqa: F401 - fixtures

BOARD = "board-1"
#: Extra fields for the store's board row (a test may turn Schedule Mode on).
_STORE_BOARD: dict = {}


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
                {"board": {"boards": [{"id": BOARD, "name": "Lobby", "device_type": "flagship", **_STORE_BOARD}]}},
            )
        )
        yield SettingsService(settings_file=str(path))


def _timed(page_id: str, minutes: int = 60) -> TemporaryOverride:
    return TemporaryOverride(page_id=page_id, expires_at=(datetime.now(UTC) + timedelta(minutes=minutes)).isoformat())


def _mark(svc, store, schedule=None):
    """A manual write landed on the board (the executor's ``_after_send``)."""
    with (
        patch("src.main.get_settings_service", return_value=store),
        patch("src.main.get_schedule_service", return_value=schedule or _schedule_service({})),
        patch("src.time_service.get_time_service", return_value=_time_service()),
    ):
        svc.mark_showing_out_of_band(BOARD)


def _pass(svc, store, pages, schedule, *, wait=False):
    """One display pass; by default the engine tick's fire-and-forget mode."""
    sent = _drive(svc, [_board(BOARD, "Lobby")], settings=store, pages=pages, schedule=schedule, wait=wait)
    assert svc.wait_until_idle(timeout=5)
    return sent


def test_a_permanent_message_over_an_override_the_engine_painted_stays_up(store, monkeypatch):
    """Change Page's timed override is painted by the engine itself. Ending it
    must not swap the timed page for the schedule's page either."""
    svc, clients = _service_with_runtimes([_board(BOARD, "Lobby")])
    pages = _page_service({"pS": {"content": "SCHEDULED"}, "pT": {"content": "TIMED"}})
    schedule = _schedule_service({BOARD: "pS"})
    monkeypatch.setattr(store, "is_schedule_enabled", lambda board_id=None: True)
    store.set_temporary_override(_timed("pT"), board_id=BOARD)
    _pass(svc, store, pages, schedule)
    assert svc.runtimes[BOARD].last_active_page_id == "pT"

    _mark(svc, store, schedule)

    assert store.get_temporary_override(BOARD) is None
    clients[BOARD].render.reset_mock()
    _pass(svc, store, pages, schedule)
    assert not clients[BOARD].render.called, "the schedule's page replaced the permanent message"
    assert svc.is_showing_out_of_band(BOARD) is True


def test_the_message_gives_way_when_the_source_content_next_changes(store, monkeypatch):
    """The adopted baseline is consumed once; it never swallows a real change."""
    svc, clients = _service_with_runtimes([_board(BOARD, "Lobby")])
    specs = {"pS": {"content": "SCHEDULED"}, "pT": {"content": "TIMED"}}
    pages = _page_service(specs)
    schedule = _schedule_service({BOARD: "pS"})
    monkeypatch.setattr(store, "is_schedule_enabled", lambda board_id=None: True)
    store.set_temporary_override(_timed("pT"), board_id=BOARD)
    _pass(svc, store, pages, schedule)
    _mark(svc, store, schedule)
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


def test_an_explicit_refresh_still_repaints(store, monkeypatch):
    """Refresh Display (a ``wait=True`` pass) is a user asking for the page."""
    svc, clients = _service_with_runtimes([_board(BOARD, "Lobby")])
    pages = _page_service({"pS": {"content": "SCHEDULED"}, "pT": {"content": "TIMED"}})
    schedule = _schedule_service({BOARD: "pS"})
    monkeypatch.setattr(store, "is_schedule_enabled", lambda board_id=None: True)
    store.set_temporary_override(_timed("pT"), board_id=BOARD)
    _pass(svc, store, pages, schedule)
    _mark(svc, store, schedule)

    clients[BOARD].render.reset_mock()
    _pass(svc, store, pages, schedule, wait=True)
    assert clients[BOARD].render.called


# --- Through /v1, the way the QA (and the web UI's send endpoint) did it ------------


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
    assert svc.runtimes[BOARD].adopt_pending is None


def test_a_write_landing_mid_pass_is_not_painted_over(store):
    """Review (1): a pass that consumed the live override before the write
    landed must neither paint the old timed page nor adopt it as the baseline.

    The engine has painted the timed page itself, and the page's content moves
    on (a clock, say), so the stale pass really has something to send."""
    svc, clients = _service_with_runtimes([_board(BOARD, "Lobby")])
    specs = {"pS": {"content": "SCHEDULED"}, "pT": {"content": "TIMED 10:00"}}
    pages = _page_service(specs)
    schedule = _schedule_service({})
    _pass(svc, store, pages, schedule)  # manual mode: pins and paints pS
    assert store.get_active_page_id(board_id=BOARD) == "pS"
    store.set_temporary_override(_timed("pT"), board_id=BOARD)
    _pass(svc, store, pages, schedule)  # the engine paints the timed page
    assert svc.runtimes[BOARD].last_active_page_id == "pT"

    preview = pages.preview_page.side_effect

    def write_lands_during_render(pid, **kw):
        if pid == "pT":
            _mark(svc, store)
        return preview(pid, **kw)

    specs["pT"]["content"] = "TIMED 10:01"
    pages.preview_page.side_effect = write_lands_during_render
    clients[BOARD].render.reset_mock()
    _pass(svc, store, pages, schedule)
    assert not clients[BOARD].render.called, "a stale pass painted the old timed page over the permanent message"
    pages.preview_page.side_effect = preview
    _pass(svc, store, pages, schedule)

    assert not clients[BOARD].render.called, "the next tick painted over the permanent message"
    assert svc.is_showing_out_of_band(BOARD) is True


def test_a_pass_inside_the_end_override_window_is_not_painted(store):
    """Re-review (d): a pass that starts after the override is removed but
    before the adoption is recorded must not paint the page over the write."""
    import threading

    svc, clients = _service_with_runtimes([_board(BOARD, "Lobby")])
    pages = _page_service({"pS": {"content": "SCHEDULED"}, "pT": {"content": "TIMED"}})
    schedule = _schedule_service({})
    _pass(svc, store, pages, schedule)
    store.set_temporary_override(_timed("pT"), board_id=BOARD)
    _pass(svc, store, pages, schedule)

    end = store.end_live_temporary_override
    passes = []

    def end_then_a_pass_starts(board_id=None):
        ended = end(board_id)
        engine = threading.Thread(target=svc.check_and_send_active_page, kwargs={"wait": False})
        passes.append(engine)
        engine.start()
        engine.join(timeout=1.0)  # with the lock held this pass waits for the adoption
        return ended

    clients[BOARD].render.reset_mock()
    # One set of patches for both threads: patching from two threads at once
    # unwinds out of order and leaks mocks into later tests.
    with (
        patch("src.main.get_settings_service", return_value=store),
        patch("src.main.get_page_service", return_value=pages),
        patch("src.main.get_schedule_service", return_value=schedule),
        patch("src.main.get_collection_service"),
        patch("src.time_service.get_time_service", return_value=_time_service()),
        patch("src.main.Config") as cfg,
        patch.object(svc, "_check_trigger_override", return_value=None),
        patch.object(svc, "request_board_refresh"),
        patch.object(store, "end_live_temporary_override", end_then_a_pass_starts),
    ):
        cfg.is_silence_mode_active.return_value = False
        cfg.silence_config_for.return_value = {"mode": "indicator"}
        svc.mark_showing_out_of_band(BOARD)
        passes[0].join(timeout=5)
        assert svc.wait_until_idle(timeout=5)

    assert not clients[BOARD].render.called, "a pass in the window painted over the permanent message"


def test_manual_mode_with_no_pin_keeps_the_message_up(store):
    """Re-review (b): no pinned page, so the board's ref is None and the next
    tick pins the first page. That default must not paint over the write."""
    svc, clients = _service_with_runtimes([_board(BOARD, "Lobby")])
    pages = _page_service({"pS": {"content": "SCHEDULED"}, "pT": {"content": "TIMED"}})
    schedule = _schedule_service({})
    store.set_temporary_override(_timed("pT"), board_id=BOARD)
    _pass(svc, store, pages, schedule)
    assert store.get_active_page_id(board_id=BOARD) is None

    _mark(svc, store)
    clients[BOARD].render.reset_mock()
    _pass(svc, store, pages, schedule)

    assert not clients[BOARD].render.called, "the default first page replaced the permanent message"
    assert store.get_active_page_id(board_id=BOARD) == "pS"


def test_a_forced_message_during_silence_is_not_snoozed_over(store):
    """Review (2): a timed override beats silence (#949). A permanent message
    sent with override_silence ends it, and must not give way to SNOOZING."""
    svc, clients = _service_with_runtimes([_board(BOARD, "Lobby")])
    pages = _page_service({"pS": {"content": "SCHEDULED"}, "pT": {"content": "TIMED"}})
    schedule = _schedule_service({BOARD: "pS"})
    store.set_temporary_override(_timed("pT"), board_id=BOARD)
    _drive(svc, [_board(BOARD, "Lobby")], settings=store, pages=pages, schedule=schedule, silence=True)
    assert svc.runtimes[BOARD].last_active_page_id == "pT"

    _mark(svc, store)
    clients[BOARD].render.reset_mock()
    _drive(svc, [_board(BOARD, "Lobby")], settings=store, pages=pages, schedule=schedule, silence=True, wait=False)
    assert svc.wait_until_idle(timeout=5)

    assert not clients[BOARD].render.called, "SNOOZING replaced the forced message"
    assert svc.runtimes[BOARD].snoozing_message_sent is True


def test_a_schedule_change_before_the_next_tick_is_painted(store, monkeypatch):
    """Review (3): only the page the board resolved to when the write landed
    is adopted. A different page by the next tick is a real change."""
    svc, clients = _service_with_runtimes([_board(BOARD, "Lobby")])
    pages = _page_service({"pS": {"content": "SCHEDULED"}, "pN": {"content": "NEXT"}, "pT": {"content": "TIMED"}})
    active = {BOARD: "pS"}
    schedule = _schedule_service(active)
    monkeypatch.setattr(store, "is_schedule_enabled", lambda board_id=None: True)
    store.set_temporary_override(_timed("pT"), board_id=BOARD)
    _pass(svc, store, pages, schedule)
    _mark(svc, store, schedule)

    active[BOARD] = "pN"
    clients[BOARD].render.reset_mock()
    _pass(svc, store, pages, schedule)
    assert clients[BOARD].render.called
    assert svc.runtimes[BOARD].last_active_page_id == "pN"


def test_native_rotation_adopts_its_playlist_after_a_write_ends_the_override(native_engine):  # noqa: F811
    """The native-playlist branch of the adoption (#2751 review)."""
    env = native_engine

    def tick():
        env.service.check_and_send_for_board("b1", env.rt, is_primary=True, board=env.board, contexts={}, wait=False)
        assert env.service.wait_until_idle(timeout=5)

    tick()
    assert len(env.plugin.playlists) == 1
    env.settings.consume_temporary_override.return_value = SimpleNamespace(
        is_expired=lambda at=None: False, is_inline=False, page_id="pA"
    )
    tick()  # the override paints pA as a plain frame
    # A permanent write lands and ends the live override.
    env.settings.consume_temporary_override.return_value = None
    env.settings.end_live_temporary_override.return_value = True
    env.settings.get_temporary_override.return_value = None
    env.service.mark_showing_out_of_band("b1")
    tick()
    assert len(env.plugin.playlists) == 1, "the playlist was resynced over the permanent message"
    assert env.rt.showing_out_of_band is True


# --- Through the real routes ---------------------------------------------------------


@pytest.fixture
def hub(client):  # noqa: F811
    """One flagship board behind a real DisplayService, driven by real routes."""
    from src.main import BoardRuntime, DisplayService
    from src.settings.service import get_settings_service
    from tests.test_v1_contract import _board_client

    settings = get_settings_service()
    primary = settings.set_boards([{"device_type": "flagship", "name": "Lobby"}]).boards[0]["id"]
    page_id = _seed_page(client, "Timed")
    other_id = _seed_page(client, "Other timed")
    board_client = _board_client()
    board_client.is_virtual = False
    svc = DisplayService()
    svc.runtimes = {primary: BoardRuntime(client=board_client, board_id=primary)}
    svc._primary_board_id = primary
    pages = _page_service(
        {"pS": {"content": "SCHEDULED"}, page_id: {"content": "TIMED"}, other_id: {"content": "OTHER"}}
    )
    schedule = _schedule_service({})

    def tick(wait=False):
        board = settings.get_board_settings().boards[0]
        _drive(svc, [board], settings=settings, pages=pages, schedule=schedule, wait=wait)
        assert svc.wait_until_idle(timeout=5)

    with (
        patch(SERVICE, return_value=svc),
        patch(RUNTIME_SERVICE, return_value=svc),
        patch("src.main.get_schedule_service", return_value=schedule),
        patch("src.settings.routes.get_service", return_value=svc),
        patch("src.display_runtime.peek_service", return_value=svc),
    ):
        yield SimpleNamespace(
            client=client,
            id=primary,
            page_id=page_id,
            other_id=other_id,
            svc=svc,
            board=board_client,
            settings=settings,
            tick=tick,
        )


def test_route_permanent_message_after_a_timed_page_is_not_painted_over(hub):
    """The QA sequence, through POST /v1/boards/primary/message both times."""
    hub.tick()  # the engine shows the first page
    timed = hub.client.post("/v1/boards/primary/message", json={"page_id": hub.page_id, "duration_minutes": 60})
    assert timed.status_code == 200, timed.text
    permanent = hub.client.post("/v1/boards/primary/message", json={"text": "PERMANENT MESSAGE"})
    assert permanent.status_code == 200, permanent.text
    assert hub.settings.get_temporary_override(hub.id) is None

    hub.board.render.reset_mock()
    hub.tick()
    assert not hub.board.render.called, "the next tick repainted over the permanent message"
    detail = hub.client.get("/v1/boards/primary").json()
    assert detail["source"] != "override" and detail["override_expires_at"] is None


def test_route_a_new_timed_message_over_a_timed_one_is_painted(hub):
    """Review (4): the new override's arming drops the pending adoption, so the
    engine paints it and the board stops reading as out of band."""
    hub.tick()
    hub.client.post("/v1/boards/primary/message", json={"page_id": hub.other_id, "duration_minutes": 30})
    hub.tick()
    again = hub.client.post("/v1/boards/primary/message", json={"page_id": hub.page_id, "duration_minutes": 30})
    assert again.status_code == 200, again.text
    assert hub.svc.runtimes[hub.id].adopt_pending is None, "arming the new override left an adoption pending"

    hub.board.render.reset_mock()
    hub.tick()
    assert hub.board.render.called
    assert hub.svc.is_showing_out_of_band(hub.id) is False


def test_route_an_unchanged_permanent_message_still_ends_the_override(hub):
    """Review (5): the board already shows exactly this, so the write is skipped
    as unchanged, but it is still a permanent write that ends the timer."""
    hub.tick()
    timed = hub.client.post("/v1/boards/primary/message", json={"page_id": hub.page_id, "duration_minutes": 60})
    assert timed.status_code == 200, timed.text
    hub.board.render.return_value = (True, False)  # unchanged: nothing moved
    with patch("src.display_runtime._publish_mqtt_state_update") as publish:
        permanent = hub.client.post("/v1/boards/primary/message", json={"page_id": hub.page_id})
    assert permanent.status_code == 200 and permanent.json()["sent"] is False, permanent.text
    assert hub.settings.get_temporary_override(hub.id) is None
    # Re-review (c): Home Assistant hears about it now, not on the next publish.
    publish.assert_called()
