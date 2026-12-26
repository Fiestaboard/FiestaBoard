"""Additional tests for api_server.py to boost coverage on untested endpoint groups.

Covers: service start/stop, welcome message, board config reset, config validation,
general config updates, board scan, MQTT status/discovery, active page setting,
display settings, silence status, display send, page send, force refresh,
debug endpoints (error paths), plugin endpoints, stocks, and transit cache.
"""

from unittest.mock import Mock, patch

import pytest
from fastapi.testclient import TestClient

from src.api_server import app


@pytest.fixture
def client():
    """Create a test client."""
    return TestClient(app)


# ---------------------------------------------------------------------------
# Shared fixtures
# ---------------------------------------------------------------------------


@pytest.fixture
def mock_service():
    """Mock the get_service() return and related globals."""
    service = Mock()
    service.vb_client = Mock()
    service.vb_client.send_characters.return_value = (True, True)
    service.vb_client.render.return_value = (True, True)
    service.vb_client.clear_cache.return_value = None
    service.vb_client.test_connection.return_value = True
    service.vb_client.get_cache_status.return_value = {"has_cached_text": False}
    service.board_clients = {}
    service.running = True
    service.initialize.return_value = True
    service.reinitialize_board_client.return_value = None
    service.check_and_send_active_page.return_value = None
    # Patched on api_server and on the pages and config routers, which since
    # Phase 2 §2.3 import the accessor from src/display_runtime.py at import
    # time. `src.display_runtime` itself is stubbed too: that is where
    # `reinitialize_board_clients` resolves the service, and DELETE
    # /config/board asserts the rebuild happened.
    with (
        patch("src.api_server.get_service", return_value=service),
        patch("src.pages.routes.get_service", return_value=service),
        patch("src.config_api.routes.get_service", return_value=service),
        patch("src.display_runtime.get_service", return_value=service),
        patch("src.displays.routes.get_service", return_value=service),
    ):
        yield service


@pytest.fixture
def mock_config_manager():
    """Mock the config manager.

    Both bindings are stubbed on purpose. ``get_config_manager`` is a *shared*
    accessor: the converted config router resolves it from
    ``src.config_manager``, while every unconverted domain still resolves it
    through ``src.api_server``. Repointing rather than stubbing both would
    silently stop steering the handlers that have not moved yet.
    """
    with (
        patch("src.api_server.get_config_manager") as mock_get,
        patch("src.config_api.routes.get_config_manager", new=mock_get),
        patch("src.config_api.service.get_config_manager", new=mock_get),
        patch("src.service_api.routes.get_config_manager", new=mock_get),
        patch("src.board_api.routes.get_config_manager", new=mock_get),
    ):
        cm = Mock()
        cm.get_board.return_value = {
            "api_mode": "local",
            "local_api_key": "test_key_12345",
            "host": "192.168.1.100",
        }
        cm.validate.return_value = (True, [])
        cm.get_general.return_value = {"timezone": "UTC", "refresh_interval_seconds": 60}
        cm.set_general.return_value = True
        cm.get_feature.return_value = {
            "enabled": False,
            "start_time": "20:00+00:00",
            "end_time": "07:00+00:00",
        }
        cm.reset_board_config.return_value = None
        cm.migrate_silence_schedule_to_utc.return_value = None
        mock_get.return_value = cm
        yield cm


@pytest.fixture
def mock_settings_service():
    """Mock the settings service.

    Patched on api_server, on the pages router (which binds it at import time
    since Phase 2 slice 3), on the config router (Phase 2 Task 8) and on
    src/board_guards.py (where the board lookup and pause/silence guards now
    live). One stub, every resolution path.
    """
    with (
        patch("src.api_server.get_settings_service") as mock_get,
        patch("src.pages.routes.get_settings_service") as routes_get,
        patch("src.config_api.routes.get_settings_service") as config_get,
        patch("src.config_api.service.get_settings_service", new=config_get),
        patch("src.board_guards.get_settings_service") as guards_get,
        patch("src.displays.routes.get_settings_service") as displays_get,
    ):
        ss = Mock()
        transition = Mock()
        transition.strategy = "column"
        transition.step_interval_ms = 100
        transition.step_size = 1
        ss.get_transition_settings.return_value = transition

        output = Mock()
        output.target = "ui"
        output.to_dict.return_value = {"target": "ui"}
        ss.get_output_settings.return_value = output

        board_settings = Mock()
        board_settings.boards = [{"id": "b1", "device_type": "flagship"}]
        board_settings.to_dict.return_value = {"boards": [{"id": "b1"}]}
        ss.get_board_settings.return_value = board_settings

        display = Mock()
        display.to_dict.return_value = {
            "reduce_motion": False,
            "board_animations": "on",
            "site_animations": "on",
            # Added with the conventions pass: the response_model now
            # validates the payload, and this stub predated the field.
            "board_flap_speed": "standard",
        }
        ss.get_display_settings.return_value = display
        ss.update_display_settings.return_value = display

        ss.get_active_page_id.return_value = "page1"
        ss.should_send_to_board.return_value = False
        ss.set_active_page_id.return_value = None
        mock_get.return_value = ss
        routes_get.return_value = ss
        config_get.return_value = ss
        guards_get.return_value = ss
        displays_get.return_value = ss
        yield ss


@pytest.fixture
def mock_page_service():
    """Mock the page service.

    Patched on both api_server and the pages router, which binds its
    collaborators at import time since Phase 2 slice 3.
    """
    with (
        patch("src.api_server.get_page_service") as mock_get,
        patch("src.pages.routes.get_page_service") as routes_get,
    ):
        ps = Mock()
        page = Mock()
        page.transition_strategy = None
        page.transition_interval_ms = None
        page.transition_step_size = None
        page.device_type = "flagship"
        page.notes_wide = 1
        page.notes_tall = 1
        ps.get_page.return_value = page

        preview = Mock()
        preview.available = True
        preview.formatted = "HELLO WORLD"
        preview.display_type = "page:template"
        preview.raw = {}
        preview.error = None
        ps.preview_page.return_value = preview

        mock_get.return_value = ps
        routes_get.return_value = ps
        yield ps


@pytest.fixture
def mock_collection_service():
    """Mock the collection service."""
    with (
        patch("src.api_server.get_collection_service") as mock_get,
        patch("src.pages.routes.get_collection_service") as routes_get,
    ):
        cs = Mock()
        cs.get_collection.return_value = None
        cs.resolve_page_id.return_value = None
        mock_get.return_value = cs
        routes_get.return_value = cs
        yield cs


# ===========================================================================
# Priority 1 – Service & Board Operations
# ===========================================================================


class TestStartService:
    """Tests for POST /start."""

    def test_start_already_running(self, client):
        """When service is already running, return status already_running."""
        with patch("src.api_server._service_running", True), patch("src.api_server.get_service", return_value=Mock()):
            response = client.post("/start")
            assert response.status_code == 200
            # Phase 2 Task 8: the status word became {"running", "changed"}.
            assert response.json() == {
                "running": True,
                "changed": False,
                "message": "Service is already running",
            }

    def test_start_no_service(self, client):
        """When service cannot be created, return 503."""
        with patch("src.api_server._service_running", False), patch("src.api_server.get_service", return_value=None):
            response = client.post("/start")
            assert response.status_code == 503

    def test_start_service_needs_reinit(self, client):
        """When service.vb_client is None, retry initialization."""
        service = Mock()
        service.vb_client = None
        service.initialize.return_value = False
        with patch("src.api_server._service_running", False), patch("src.api_server.get_service", return_value=service):
            response = client.post("/start")
            assert response.status_code == 503
            assert "initialization failed" in response.json()["detail"].lower()

    def test_start_service_success(self, client):
        """Successful service start."""
        service = Mock()
        service.vb_client = Mock()

        def fake_start():
            import src.api_server as mod

            mod._service_running = True

        with (
            patch("src.api_server._service_running", False),
            patch("src.api_server.get_service", return_value=service),
            patch("src.api_server.threading") as mock_threading,
            patch("src.api_server.asyncio") as mock_asyncio,
        ):
            thread = Mock()
            mock_threading.Thread.return_value = thread
            thread.start.side_effect = fake_start
            # mock asyncio.sleep to be a coroutine
            import asyncio

            mock_asyncio.sleep = asyncio.sleep
            response = client.post("/start")
            assert response.status_code == 200
            assert response.json()["running"] is True
            assert response.json()["changed"] is True

    def test_start_service_fails_to_start(self, client):
        """Service thread starts but _service_running stays False."""
        service = Mock()
        service.vb_client = Mock()
        with (
            patch("src.api_server._service_running", False),
            patch("src.api_server.get_service", return_value=service),
            patch("src.api_server.threading") as mock_threading,
        ):
            thread = Mock()
            mock_threading.Thread.return_value = thread
            response = client.post("/start")
            assert response.status_code == 500


class TestStopService:
    """Tests for POST /stop."""

    def test_stop_not_running(self, client):
        """Stopping when not running returns not_running."""
        with patch("src.api_server._service_running", False):
            response = client.post("/stop")
            assert response.status_code == 200
            assert response.json() == {
                "running": False,
                "changed": False,
                "message": "Service is not running",
            }

    def test_stop_success(self, client):
        """Stopping a running service."""
        service = Mock()
        # Set the singleton itself rather than stubbing the accessor: the
        # handler and the assertions below must see the same object through
        # whichever of the two bindings they happen to hold.
        with (
            patch("src.api_server._service_running", True),
            patch("src.display_runtime._service", service),
        ):
            response = client.post("/stop")
            assert response.status_code == 200
            assert response.json()["running"] is False
            assert response.json()["changed"] is True


class TestSendWelcomeMessage:
    """Tests for POST /send-welcome-message."""

    def test_welcome_silence_mode(self, client):
        """Welcome is blocked during silence mode."""
        # _silence_active reads Config from src/board_guards.py since Phase 2
        # slice 3, so the silence verdict is stubbed there.
        with patch("src.board_guards.Config") as mock_config:
            mock_config.is_silence_mode_active.return_value = True
            response = client.post("/send-welcome-message")
            # Phase 2 Task 8: a refusal is a status code, not a word at 200.
            assert response.status_code == 409

    @staticmethod
    def _settings_with_boards(boards):
        ss = Mock()
        board_settings = Mock()
        board_settings.boards = boards
        ss.get_board_settings.return_value = board_settings
        return ss

    def test_welcome_board_client_build_failure(self, client):
        """A configured board whose client cannot be built → 503 naming it.

        Was ``test_welcome_board_not_configured`` and vacuous: with an empty
        boards store the handler never reaches the client factory, so it
        answered 503 from the "no board with a usable connection" branch and
        passed with **both** patches deleted. A board is configured here so
        the refused-build branch is the one under test, and the detail is
        asserted so the two 503s are told apart.

        The welcome writes through the board's live runtime, so the refusal is
        the one the service recorded when the runtime factory refused to build
        the board's driver.
        """
        from tests.live_boards import install_live_boards

        board = {
            "id": "b1",
            "device_type": "flagship",
            "api_mode": "local",
            "host": "192.168.1.100",
            "local_api_key": "test_key_12345",
        }
        with patch("src.main.build_driver", side_effect=ValueError("no key")):
            install_live_boards([board])
        with patch("src.board_guards.Config") as mock_config:
            mock_config.is_silence_mode_active.return_value = False
            response = client.post("/send-welcome-message")
        assert response.status_code == 503
        assert response.json()["detail"] == "Board not configured: no key"

    def test_welcome_with_no_boards_reports_no_usable_connection(self, client):
        """The empty-store branch is a different 503 from the build failure."""
        ss = self._settings_with_boards([])
        with (
            patch("src.board_guards.Config") as mock_config,
            patch("src.board_guards.get_settings_service", return_value=ss),
        ):
            mock_config.is_silence_mode_active.return_value = False
            response = client.post("/send-welcome-message")
        assert response.status_code == 503
        assert response.json()["detail"] == "Board not configured: no board with a usable connection"

    def test_welcome_success(self, client):
        """Welcome message sent successfully."""
        with (
            # /send-welcome-message reads the silence verdict through
            # _silence_active -> src.board_guards.Config since Phase 2 slice 3.
            # src.api_server.Config steered nothing: with it, flipping every
            # stub below to True left all eight tests green.
            patch("src.board_guards.Config") as mock_config,
            # The welcome writes through the primary board's LIVE driver.
            patch("src.display_runtime.live_driver") as mock_live_driver,
            patch("src.board_api.routes.text_to_board_array") as mock_ttba,
            patch("src.api_server.get_settings_service") as mock_ss,
            # _primary_board_entry resolves the store through src/board_guards.py
            # since the config slice, so the welcome handler needs both stubs.
            patch("src.board_guards.get_settings_service") as guards_ss,
        ):
            mock_config.is_silence_mode_active.return_value = False

            board_client = Mock()
            board_client.send_characters.return_value = (True, True)
            board_client.render.return_value = (True, True)
            mock_live_driver.return_value = board_client

            mock_ttba.return_value = [[0] * 22 for _ in range(6)]

            ss = Mock()
            transition = Mock()
            transition.strategy = "column"
            transition.step_interval_ms = 100
            transition.step_size = 1
            ss.get_transition_settings.return_value = transition
            board_settings = Mock()
            board_settings.boards = [
                {
                    "id": "b1",
                    "device_type": "flagship",
                    "api_mode": "local",
                    "host": "192.168.1.100",
                    "local_api_key": "test_key_12345",
                }
            ]
            ss.get_board_settings.return_value = board_settings
            mock_ss.return_value = ss
            guards_ss.return_value = ss

            response = client.post("/send-welcome-message")
            assert response.status_code == 200
            assert response.json()["sent"] is True

    def test_welcome_send_failure(self, client):
        """Welcome message fails to send."""
        with (
            # /send-welcome-message reads the silence verdict through
            # _silence_active -> src.board_guards.Config since Phase 2 slice 3.
            # src.api_server.Config steered nothing: with it, flipping every
            # stub below to True left all eight tests green.
            patch("src.board_guards.Config") as mock_config,
            # The welcome writes through the primary board's LIVE driver.
            patch("src.display_runtime.live_driver") as mock_live_driver,
            patch("src.board_api.routes.text_to_board_array") as mock_ttba,
            patch("src.api_server.get_settings_service") as mock_ss,
            # _primary_board_entry resolves the store through src/board_guards.py
            # since the config slice, so the welcome handler needs both stubs.
            patch("src.board_guards.get_settings_service") as guards_ss,
        ):
            mock_config.is_silence_mode_active.return_value = False

            board_client = Mock()
            board_client.send_characters.return_value = (False, False)
            board_client.render.return_value = (False, False)
            mock_live_driver.return_value = board_client

            mock_ttba.return_value = [[0] * 22 for _ in range(6)]

            ss = Mock()
            transition = Mock()
            transition.strategy = "column"
            transition.step_interval_ms = 100
            transition.step_size = 1
            ss.get_transition_settings.return_value = transition
            board_settings = Mock()
            board_settings.boards = [
                {
                    "id": "b1",
                    "device_type": "flagship",
                    "api_mode": "local",
                    "host": "192.168.1.100",
                    "local_api_key": "test_key_12345",
                }
            ]
            ss.get_board_settings.return_value = board_settings
            mock_ss.return_value = ss
            guards_ss.return_value = ss

            response = client.post("/send-welcome-message")
            assert response.status_code == 500

    def test_welcome_unchanged(self, client):
        """Welcome message unchanged (was_sent=False, success=True)."""
        with (
            # /send-welcome-message reads the silence verdict through
            # _silence_active -> src.board_guards.Config since Phase 2 slice 3.
            # src.api_server.Config steered nothing: with it, flipping every
            # stub below to True left all eight tests green.
            patch("src.board_guards.Config") as mock_config,
            # The welcome writes through the primary board's LIVE driver.
            patch("src.display_runtime.live_driver") as mock_live_driver,
            patch("src.board_api.routes.text_to_board_array") as mock_ttba,
            patch("src.api_server.get_settings_service") as mock_ss,
            # _primary_board_entry resolves the store through src/board_guards.py
            # since the config slice, so the welcome handler needs both stubs.
            patch("src.board_guards.get_settings_service") as guards_ss,
        ):
            mock_config.is_silence_mode_active.return_value = False

            board_client = Mock()
            board_client.send_characters.return_value = (True, False)
            board_client.render.return_value = (True, False)
            mock_live_driver.return_value = board_client

            mock_ttba.return_value = [[0] * 22 for _ in range(6)]

            ss = Mock()
            transition = Mock()
            transition.strategy = "column"
            transition.step_interval_ms = 100
            transition.step_size = 1
            ss.get_transition_settings.return_value = transition
            board_settings = Mock()
            board_settings.boards = [
                {
                    "id": "b1",
                    "device_type": "flagship",
                    "api_mode": "cloud",
                    "cloud_key": "test_cloud_key",
                }
            ]
            ss.get_board_settings.return_value = board_settings
            mock_ss.return_value = ss
            guards_ss.return_value = ss

            response = client.post("/send-welcome-message")
            assert response.status_code == 200
            # Phase 2 Task 8: `sent: false` replaces status/skipped.
            assert response.json()["sent"] is False

    def test_welcome_uses_note_template_for_note_board(self, client):
        """When the configured board is a Note, render the 3x15 template."""
        with (
            # /send-welcome-message reads the silence verdict through
            # _silence_active -> src.board_guards.Config since Phase 2 slice 3.
            # src.api_server.Config steered nothing: with it, flipping every
            # stub below to True left all eight tests green.
            patch("src.board_guards.Config") as mock_config,
            # The welcome writes through the primary board's LIVE driver.
            patch("src.display_runtime.live_driver") as mock_live_driver,
            patch("src.board_api.routes.text_to_board_array") as mock_ttba,
            patch("src.api_server.get_settings_service") as mock_ss,
            # _primary_board_entry resolves the store through src/board_guards.py
            # since the config slice, so the welcome handler needs both stubs.
            patch("src.board_guards.get_settings_service") as guards_ss,
        ):
            mock_config.is_silence_mode_active.return_value = False

            board_client = Mock()
            board_client.send_characters.return_value = (True, True)
            board_client.render.return_value = (True, True)
            mock_live_driver.return_value = board_client

            mock_ttba.return_value = [[0] * 15 for _ in range(3)]

            ss = Mock()
            transition = Mock()
            transition.strategy = "column"
            transition.step_interval_ms = 100
            transition.step_size = 1
            ss.get_transition_settings.return_value = transition
            board_settings = Mock()
            board_settings.boards = [
                {
                    "device_type": "note",
                    "api_mode": "local",
                    "host": "192.168.1.100",
                    "local_api_key": "test_key_12345",
                }
            ]
            ss.get_board_settings.return_value = board_settings
            mock_ss.return_value = ss
            guards_ss.return_value = ss

            response = client.post("/send-welcome-message")
            assert response.status_code == 200
            assert response.json()["sent"] is True

            # Verify text_to_board_array was called with Note dimensions
            assert mock_ttba.call_count == 1
            kwargs = mock_ttba.call_args.kwargs
            assert kwargs.get("rows") == 3
            assert kwargs.get("cols") == 15
            # And that the rendered welcome text has 3 lines; the center row
            # (plain text, not color markers) fits in the 15-column Note width.
            welcome_text = mock_ttba.call_args.args[0]
            lines = welcome_text.split("\n")
            assert len(lines) == 3
            # Center line is the only one without color markers
            center = lines[1]
            assert "{" not in center
            assert len(center) <= 15

    def test_welcome_uses_flagship_template_for_flagship_board(self, client):
        """When the configured board is a Flagship, render the 6x22 template."""
        with (
            # /send-welcome-message reads the silence verdict through
            # _silence_active -> src.board_guards.Config since Phase 2 slice 3.
            # src.api_server.Config steered nothing: with it, flipping every
            # stub below to True left all eight tests green.
            patch("src.board_guards.Config") as mock_config,
            # The welcome writes through the primary board's LIVE driver.
            patch("src.display_runtime.live_driver") as mock_live_driver,
            patch("src.board_api.routes.text_to_board_array") as mock_ttba,
            patch("src.api_server.get_settings_service") as mock_ss,
            # _primary_board_entry resolves the store through src/board_guards.py
            # since the config slice, so the welcome handler needs both stubs.
            patch("src.board_guards.get_settings_service") as guards_ss,
        ):
            mock_config.is_silence_mode_active.return_value = False

            board_client = Mock()
            board_client.send_characters.return_value = (True, True)
            board_client.render.return_value = (True, True)
            mock_live_driver.return_value = board_client

            mock_ttba.return_value = [[0] * 22 for _ in range(6)]

            ss = Mock()
            transition = Mock()
            transition.strategy = "column"
            transition.step_interval_ms = 100
            transition.step_size = 1
            ss.get_transition_settings.return_value = transition
            board_settings = Mock()
            board_settings.boards = [
                {
                    "device_type": "flagship",
                    "api_mode": "local",
                    "host": "192.168.1.100",
                    "local_api_key": "test_key_12345",
                }
            ]
            ss.get_board_settings.return_value = board_settings
            mock_ss.return_value = ss
            guards_ss.return_value = ss

            response = client.post("/send-welcome-message")
            assert response.status_code == 200
            assert response.json()["sent"] is True

            assert mock_ttba.call_count == 1
            kwargs = mock_ttba.call_args.kwargs
            assert kwargs.get("rows") == 6
            assert kwargs.get("cols") == 22
            welcome_text = mock_ttba.call_args.args[0]
            assert "HIYA FROM FIESTABOARD" in welcome_text

    def test_welcome_uses_note_array_template(self, client):
        """note_array 2-wide board: text_to_board_array called with rows=3, cols=30."""
        with (
            # /send-welcome-message reads the silence verdict through
            # _silence_active -> src.board_guards.Config since Phase 2 slice 3.
            # src.api_server.Config steered nothing: with it, flipping every
            # stub below to True left all eight tests green.
            patch("src.board_guards.Config") as mock_config,
            # The welcome writes through the primary board's LIVE driver.
            patch("src.display_runtime.live_driver") as mock_live_driver,
            patch("src.board_api.routes.text_to_board_array") as mock_ttba,
            patch("src.api_server.get_settings_service") as mock_ss,
            # _primary_board_entry resolves the store through src/board_guards.py
            # since the config slice, so the welcome handler needs both stubs.
            patch("src.board_guards.get_settings_service") as guards_ss,
        ):
            mock_config.is_silence_mode_active.return_value = False

            board_client = Mock()
            board_client.render.return_value = (True, True)
            mock_live_driver.return_value = board_client

            mock_ttba.return_value = [[0] * 30 for _ in range(3)]

            ss = Mock()
            transition = Mock()
            transition.strategy = "column"
            transition.step_interval_ms = 100
            transition.step_size = 1
            ss.get_transition_settings.return_value = transition
            board_settings = Mock()
            board_settings.boards = [
                {
                    "device_type": "note_array",
                    "notes_wide": 2,
                    "notes_tall": 1,
                    "api_mode": "cloud",
                    "note_array_token": "test-token",
                }
            ]
            ss.get_board_settings.return_value = board_settings
            mock_ss.return_value = ss
            guards_ss.return_value = ss

            response = client.post("/send-welcome-message")
            assert response.status_code == 200
            assert response.json()["sent"] is True

            assert mock_ttba.call_count == 1
            kwargs = mock_ttba.call_args.kwargs
            assert kwargs.get("rows") == 3
            assert kwargs.get("cols") == 30

    def test_welcome_note_array_2tall(self, client):
        """note_array 2-tall board: text_to_board_array called with rows=6, cols=15."""
        with (
            # /send-welcome-message reads the silence verdict through
            # _silence_active -> src.board_guards.Config since Phase 2 slice 3.
            # src.api_server.Config steered nothing: with it, flipping every
            # stub below to True left all eight tests green.
            patch("src.board_guards.Config") as mock_config,
            # The welcome writes through the primary board's LIVE driver.
            patch("src.display_runtime.live_driver") as mock_live_driver,
            patch("src.board_api.routes.text_to_board_array") as mock_ttba,
            patch("src.api_server.get_settings_service") as mock_ss,
            # _primary_board_entry resolves the store through src/board_guards.py
            # since the config slice, so the welcome handler needs both stubs.
            patch("src.board_guards.get_settings_service") as guards_ss,
        ):
            mock_config.is_silence_mode_active.return_value = False

            board_client = Mock()
            board_client.render.return_value = (True, True)
            mock_live_driver.return_value = board_client

            mock_ttba.return_value = [[0] * 15 for _ in range(6)]

            ss = Mock()
            transition = Mock()
            transition.strategy = "column"
            transition.step_interval_ms = 100
            transition.step_size = 1
            ss.get_transition_settings.return_value = transition
            board_settings = Mock()
            board_settings.boards = [
                {
                    "device_type": "note_array",
                    "notes_wide": 1,
                    "notes_tall": 2,
                    "api_mode": "cloud",
                    "note_array_token": "test-token",
                }
            ]
            ss.get_board_settings.return_value = board_settings
            mock_ss.return_value = ss
            guards_ss.return_value = ss

            response = client.post("/send-welcome-message")
            assert response.status_code == 200
            assert response.json()["sent"] is True

            assert mock_ttba.call_count == 1
            kwargs = mock_ttba.call_args.kwargs
            assert kwargs.get("rows") == 6
            assert kwargs.get("cols") == 15


class TestBuildWelcomeTemplate:
    """Unit tests for _build_welcome_template helper."""

    def test_flagship_default_message(self):
        from src.board_api.welcome import build_welcome_template

        template = build_welcome_template("flagship", "")
        assert len(template) == 6
        # Center row (index 2) carries the default Flagship message
        assert template[2] == "HIYA FROM FIESTABOARD"

    def test_note_default_message(self):
        from src.board_api.welcome import build_welcome_template

        template = build_welcome_template("note", "")
        assert len(template) == 3
        # Center row (index 1) carries the default Note message
        assert template[1] == "HIYA FIESTA!"
        # Center text fits in 15 cols
        assert len(template[1]) <= 15

    def test_note_custom_message_truncated_to_15(self):
        from src.board_api.welcome import build_welcome_template

        template = build_welcome_template("note", "this message is way too long for a note")
        assert len(template) == 3
        assert template[1] == "THIS MESSAGE IS"
        assert len(template[1]) == 15

    def test_flagship_custom_message_truncated_to_22(self):
        from src.board_api.welcome import build_welcome_template

        template = build_welcome_template("flagship", "this message is much longer than twenty two cols")
        assert len(template) == 6
        assert template[2] == "THIS MESSAGE IS MUCH L"
        assert len(template[2]) == 22

    def test_unknown_device_falls_back_to_flagship(self):
        from src.board_api.welcome import build_welcome_template

        template = build_welcome_template("unknown", "")
        assert len(template) == 6
        assert template[2] == "HIYA FROM FIESTABOARD"

    def test_note_array_2wide_template_has_3_rows(self):
        """note_array 2-wide (3×30) template has exactly 3 rows."""
        from src.board_api.welcome import build_welcome_template

        template = build_welcome_template("note_array", "", notes_wide=2, notes_tall=1)
        assert len(template) == 3

    def test_note_array_2wide_template_center_fits_cols(self):
        """note_array 2-wide center row contains the custom message and fits ≤30 chars."""
        from src.board_api.welcome import build_welcome_template

        template = build_welcome_template("note_array", "HI", notes_wide=2, notes_tall=1)
        # center row is at index dims.rows // 2 = 1
        center_row = template[1]
        assert center_row == "HI"
        assert len(center_row) <= 30

    def test_note_array_2tall_template_has_6_rows(self):
        """note_array 2-tall (6×15) template has exactly 6 rows."""
        from src.board_api.welcome import build_welcome_template

        template = build_welcome_template("note_array", "", notes_wide=1, notes_tall=2)
        assert len(template) == 6

    def test_note_array_custom_msg_truncated_to_cols(self):
        """note_array 2-wide truncates custom message to 30 chars."""
        from src.board_api.welcome import build_welcome_template

        template = build_welcome_template("note_array", "a" * 50, notes_wide=2, notes_tall=1)
        center_row = template[1]
        assert len(center_row) == 30


# ===========================================================================
# Priority 2 – Configuration Endpoints
# ===========================================================================


class TestResetBoardConfig:
    """Tests for DELETE /config/board."""

    def test_reset_board_config(self, client, mock_config_manager, mock_service, mock_settings_service):
        """Reset board config clears legacy config, settings boards, and reinitializes."""
        response = client.delete("/config/board")
        assert response.status_code == 200
        assert response.json()["status"] == "reset"
        mock_config_manager.reset_board_config.assert_called_once()
        mock_service.reinitialize_board_client.assert_called_once()
        # Settings service boards should be reset to a single unconfigured board
        mock_settings_service.set_boards.assert_called_once()
        boards_arg = mock_settings_service.set_boards.call_args[0][0]
        assert len(boards_arg) == 1
        assert boards_arg[0]["output_config"]["local_api_key"] == ""
        assert boards_arg[0]["output_config"]["cloud_key"] == ""
        assert boards_arg[0]["output_config"]["host"] == ""

    def test_reset_board_config_no_service(self, client, mock_config_manager, mock_settings_service):
        """Reset when service is None still succeeds."""
        with patch("src.api_server.get_service", return_value=None):
            response = client.delete("/config/board")
            assert response.status_code == 200
            mock_config_manager.reset_board_config.assert_called_once()


class TestValidateConfig:
    """Tests for GET /config/validate."""

    def test_validate_config_valid_local(self, client, mock_config_manager):
        """Valid local config returns valid=True, is_first_run=False."""
        response = client.get("/config/validate")
        assert response.status_code == 200
        data = response.json()
        assert data["valid"] is True
        assert data["is_first_run"] is False
        assert data["missing_fields"] == []

    def test_validate_config_first_run_local_no_key(self, client, mock_config_manager, mock_settings_service):
        """Local mode with missing key is first-run."""
        mock_config_manager.get_board.return_value = {
            "api_mode": "local",
            "local_api_key": "",
            "host": "",
        }
        response = client.get("/config/validate")
        data = response.json()
        assert data["is_first_run"] is True
        assert "board.local_api_key" in data["missing_fields"]
        assert "board.host" in data["missing_fields"]

    def test_validate_config_first_run_cloud(self, client, mock_config_manager, mock_settings_service):
        """Cloud mode with missing key is first-run."""
        mock_config_manager.get_board.return_value = {
            "api_mode": "cloud",
            "cloud_key": "",
        }
        response = client.get("/config/validate")
        data = response.json()
        assert data["is_first_run"] is True
        assert "board.cloud_key" in data["missing_fields"]

    def test_validate_config_multi_board_overrides_first_run(self, client, mock_config_manager, mock_settings_service):
        """A configured board instance in multi-board settings clears first-run state.

        When a user sets up a board via Settings (rather than the wizard),
        the legacy single-board config remains empty but the new
        ``settings.boards`` list contains a configured board. The
        validate endpoint must report ``is_first_run=False`` and
        ``valid=True`` so the home page does not nag the user to run
        the wizard.
        """
        # Legacy board config is empty (would normally trigger first-run)
        mock_config_manager.get_board.return_value = {
            "api_mode": "local",
            "local_api_key": "",
            "host": "",
        }
        mock_config_manager.validate.return_value = (
            False,
            [
                "Board local_api_key is required when api_mode is 'local'",
                "Board host is required when api_mode is 'local'",
            ],
        )
        # But the multi-board settings has a fully configured local board
        board_settings = Mock()
        board_settings.boards = [
            {
                "id": "b1",
                "name": "My Board",
                "device_type": "flagship",
                "board_color": "black",
                "enabled": True,
                "api_mode": "local",
                "host": "192.168.1.100",
                "local_api_key": "configured-key",
                "cloud_key": "",
            }
        ]
        mock_settings_service.get_board_settings.return_value = board_settings

        response = client.get("/config/validate")
        assert response.status_code == 200
        data = response.json()
        assert data["is_first_run"] is False
        assert data["valid"] is True
        assert data["missing_fields"] == []
        # Board-related errors should be removed
        assert not any(e.startswith("Board ") for e in data["errors"])

    def test_validate_config_multi_board_unconfigured_still_first_run(
        self, client, mock_config_manager, mock_settings_service
    ):
        """Multi-board settings with no credentials does NOT clear first-run state."""
        mock_config_manager.get_board.return_value = {
            "api_mode": "local",
            "local_api_key": "",
            "host": "",
        }
        board_settings = Mock()
        board_settings.boards = [
            {
                "id": "b1",
                "name": "My Board",
                "device_type": "flagship",
                "api_mode": "local",
                "host": "",
                "local_api_key": "",
                "cloud_key": "",
            }
        ]
        mock_settings_service.get_board_settings.return_value = board_settings

        response = client.get("/config/validate")
        data = response.json()
        assert data["is_first_run"] is True
        assert "board.local_api_key" in data["missing_fields"]
        assert "board.host" in data["missing_fields"]


class TestUpdateGeneralConfig:
    """Tests for PUT /config/general."""

    def test_update_timezone(self, client, mock_config_manager):
        """Update timezone. The 200 body is the saved config, not an envelope."""
        response = client.put("/config/general", json={"timezone": "America/New_York"})
        assert response.status_code == 200
        assert response.json()["timezone"] == "America/New_York"

    def test_update_refresh_interval(self, client, mock_config_manager):
        """Update refresh interval."""
        response = client.put("/config/general", json={"refresh_interval_seconds": 120})
        assert response.status_code == 200

    def test_update_output_target(self, client, mock_config_manager):
        """Update output target."""
        response = client.put("/config/general", json={"output_target": "board"})
        assert response.status_code == 200

    def test_update_general_failure(self, client, mock_config_manager):
        """set_general returns False → 500."""
        mock_config_manager.set_general.return_value = False
        # A valid zone: an invalid one is now a 422 before the save is tried.
        response = client.put("/config/general", json={"timezone": "Europe/Paris"})
        assert response.status_code == 500

    def test_update_timezone_resets_cached_time_service(self, client, mock_config_manager):
        """Changing the timezone must rebuild the cached TimeService (issue #1273).

        The Date/Time plugin reads Config.GENERAL_TIMEZONE fresh on every render,
        so it reflects a timezone change immediately. The scheduler, however, asks
        the cached TimeService singleton for "now". If the PUT does not reset that
        singleton, the scheduler keeps firing rotations in the *stale* timezone
        (defaulting to America/Los_Angeles / Pacific) even though the UI and the
        Date/Time plugin show the newly configured zone (e.g. America/Chicago).

        This asserts the endpoint rewires the cached TimeService so the scheduler
        and plugins share one timezone source of truth.
        """
        from src import time_service as ts_module

        # Simulate a server that booted before the user configured a timezone:
        # the cached singleton is anchored to Pacific time.
        ts_module.reset_time_service()
        with patch("src.time_service._get_configured_timezone", return_value="America/Los_Angeles"):
            stale = ts_module.get_time_service()
        assert stale.default_timezone == "America/Los_Angeles"

        # Before the PUT, the stored config still reports the old timezone
        # (this is what the endpoint compares against to detect a change).
        mock_config_manager.get_general.return_value = {
            "timezone": "America/Los_Angeles",
            "refresh_interval_seconds": 60,
        }
        # User sets America/Chicago in the UI. After the save + reset, the
        # rebuilt TimeService reads the new configured zone (mirrors how the
        # Date/Time plugin reads Config.GENERAL_TIMEZONE fresh each render).
        with patch("src.time_service._get_configured_timezone", return_value="America/Chicago"):
            response = client.put("/config/general", json={"timezone": "America/Chicago"})
            assert response.status_code == 200

            # The scheduler resolves "now" via get_time_service(); it must now use
            # the configured Central time, not the stale Pacific default.
            current = ts_module.get_time_service()
            assert current.default_timezone == "America/Chicago"

        ts_module.reset_time_service()


class TestBoardScan:
    """Tests for POST /config/board/scan."""

    def test_scan_default_timeout(self, client):
        """Scan with default timeout."""
        discovered = [{"ip": "192.168.1.50", "port": 7000, "hostname": "vestaboard.local", "source": "mdns"}]
        with patch("src.outputs.registry.discover_devices", return_value=discovered):
            response = client.post("/config/board/scan")
            assert response.status_code == 200
            assert "boards" in response.json()

    def test_scan_custom_timeout(self, client):
        """Scan with custom timeout."""
        with patch("src.outputs.registry.discover_devices", return_value=[]) as mock_scan:
            response = client.post("/config/board/scan", json={"timeout": 2.0})
            assert response.status_code == 200
            assert response.json()["boards"] == []
            mock_scan.assert_called_once_with("vestaboard", timeout=2.0, hint=None)

    def test_scan_timeout_clamped(self, client):
        """Timeout is clamped to [1, 15]."""
        with patch("src.outputs.registry.discover_devices", return_value=[]) as mock_scan:
            response = client.post("/config/board/scan", json={"timeout": 100})
            assert response.status_code == 200
            mock_scan.assert_called_once_with("vestaboard", timeout=15.0, hint=None)


# ===========================================================================
# Priority 3 – MQTT Operations
# ===========================================================================


class TestMQTTStatus:
    """Tests for GET /mqtt/status."""

    def test_mqtt_status_no_client(self, client):
        """No MQTT client returns disabled."""
        with patch("src.mqtt.get_mqtt_client", return_value=None):
            response = client.get("/mqtt/status")
            assert response.status_code == 200
            data = response.json()
            assert data["enabled"] is False

    def test_mqtt_status_connected(self, client):
        """Connected MQTT client."""
        mqtt = Mock()
        mqtt.is_connected.return_value = True
        mqtt.is_running.return_value = True
        with patch("src.mqtt.get_mqtt_client", return_value=mqtt):
            response = client.get("/mqtt/status")
            data = response.json()
            assert data["enabled"] is True
            assert data["connected"] is True
            assert data["running"] is True

    def test_mqtt_status_exception(self, client):
        """An error is a 500 — never a body that reads as "MQTT is off"."""
        with patch("src.mqtt.get_mqtt_client", side_effect=Exception("boom")):
            response = client.get("/mqtt/status")
            assert response.status_code == 500


class TestMQTTRepublishDiscovery:
    """Tests for POST /mqtt/republish-discovery."""

    def test_republish_success(self, client):
        """Successful republish."""
        mqtt = Mock()
        mqtt.is_connected.return_value = True
        with patch("src.mqtt.get_mqtt_client", return_value=mqtt):
            response = client.post("/mqtt/republish-discovery")
            assert response.status_code == 200
            assert response.json() == {"message": "Discovery messages republished"}
            mqtt.publish_discovery.assert_called_once()

    def test_republish_not_connected(self, client):
        """MQTT not connected → 503."""
        with patch("src.mqtt.get_mqtt_client", return_value=None):
            response = client.post("/mqtt/republish-discovery")
            assert response.status_code == 503

    def test_republish_client_disconnected(self, client):
        """Client exists but disconnected → 503."""
        mqtt = Mock()
        mqtt.is_connected.return_value = False
        with patch("src.mqtt.get_mqtt_client", return_value=mqtt):
            response = client.post("/mqtt/republish-discovery")
            assert response.status_code == 503

    def test_republish_exception(self, client):
        """Internal error → 500."""
        mqtt = Mock()
        mqtt.is_connected.return_value = True
        mqtt.publish_discovery.side_effect = RuntimeError("oops")
        with patch("src.mqtt.get_mqtt_client", return_value=mqtt):
            response = client.post("/mqtt/republish-discovery")
            assert response.status_code == 500


# ===========================================================================
# Priority 4 – Settings
# ===========================================================================


class TestSetActivePage:
    """Tests for PUT /settings/active-page."""

    def test_set_active_page_with_board_send(
        self, client, mock_settings_service, mock_page_service, mock_service, mock_collection_service
    ):
        """Setting an active page also sends to board when enabled."""
        mock_settings_service.should_send_to_board.return_value = True
        with (
            patch("src.api_server.resolve_dimensions") as mock_dims,
            patch("src.board_api.routes.text_to_board_array") as mock_ttba,
        ):
            mock_dims.return_value = Mock(rows=6, cols=22)
            mock_ttba.return_value = [[0] * 22 for _ in range(6)]
            response = client.put("/settings/active-page", json={"page_id": "page1"})
            assert response.status_code == 200
            assert response.json()["sent_to_board"] is True

    def test_set_active_page_collection(
        self, client, mock_settings_service, mock_page_service, mock_service, mock_collection_service
    ):
        """Setting a collection ID as active page."""
        mock_collection_service.get_collection.return_value = Mock()
        mock_collection_service.resolve_page_id.return_value = "resolved_page"
        with patch("src.api_server.is_collection_id", return_value=True):
            response = client.put("/settings/active-page", json={"page_id": "collection:abc"})
            assert response.status_code == 200
            mock_collection_service.get_collection.assert_called_once()

    def test_set_active_page_collection_not_found(
        self, client, mock_settings_service, mock_page_service, mock_service, mock_collection_service
    ):
        """Collection not found → 404."""
        mock_collection_service.get_collection.return_value = None
        with patch("src.api_server.is_collection_id", return_value=True):
            response = client.put("/settings/active-page", json={"page_id": "collection:nope"})
            assert response.status_code == 404

    def test_set_active_page_send_fails(
        self, client, mock_settings_service, mock_page_service, mock_service, mock_collection_service
    ):
        """Board send failure still returns success but sent_to_board is False."""
        mock_settings_service.should_send_to_board.return_value = True
        mock_service.vb_client.send_characters.return_value = (False, False)
        mock_service.vb_client.render.return_value = (False, False)
        with (
            patch("src.api_server.resolve_dimensions") as mock_dims,
            patch("src.board_api.routes.text_to_board_array") as mock_ttba,
        ):
            mock_dims.return_value = Mock(rows=6, cols=22)
            mock_ttba.return_value = [[0] * 22 for _ in range(6)]
            response = client.put("/settings/active-page", json={"page_id": "page1"})
            # send_characters returns (False, False), the endpoint logs a warning
            assert response.status_code == 200

    def test_set_active_page_render_unavailable_reports_error(
        self, client, mock_settings_service, mock_page_service, mock_service, mock_collection_service
    ):
        """A page whose render is unavailable (e.g. plugin/network failure) must
        surface an explicit error instead of silently reporting success (#1791)."""
        mock_settings_service.should_send_to_board.return_value = True
        preview = Mock()
        preview.available = False
        preview.formatted = ""
        preview.error = "Weather API unreachable"
        mock_page_service.preview_page.return_value = preview
        response = client.put("/settings/active-page", json={"page_id": "page1"})
        assert response.status_code == 200
        data = response.json()
        assert data["sent_to_board"] is False
        assert "Weather API unreachable" in data["error"]

    def test_set_active_page_board_write_failure_reports_error(
        self, client, mock_settings_service, mock_page_service, mock_service, mock_collection_service
    ):
        """A failed board write must surface an explicit error field (#1791)."""
        mock_settings_service.should_send_to_board.return_value = True
        mock_service.vb_client.render.return_value = (False, False)
        with (
            patch("src.api_server.resolve_dimensions") as mock_dims,
            patch("src.board_api.routes.text_to_board_array") as mock_ttba,
        ):
            mock_dims.return_value = Mock(rows=6, cols=22)
            mock_ttba.return_value = [[0] * 22 for _ in range(6)]
            response = client.put("/settings/active-page", json={"page_id": "page1"})
        assert response.status_code == 200
        data = response.json()
        assert data["sent_to_board"] is False
        assert data["error"]

    def test_set_active_page_successful_send_has_no_error(
        self, client, mock_settings_service, mock_page_service, mock_service, mock_collection_service
    ):
        """A successful send must not carry an error field."""
        mock_settings_service.should_send_to_board.return_value = True
        with (
            patch("src.api_server.resolve_dimensions") as mock_dims,
            patch("src.board_api.routes.text_to_board_array") as mock_ttba,
        ):
            mock_dims.return_value = Mock(rows=6, cols=22)
            mock_ttba.return_value = [[0] * 22 for _ in range(6)]
            response = client.put("/settings/active-page", json={"page_id": "page1"})
        assert response.status_code == 200
        data = response.json()
        assert data["sent_to_board"] is True
        assert data.get("error") is None


class TestRefreshFailureReporting:
    """POST /refresh and /force-refresh must report send failures instead of
    unconditionally claiming success (issue #1791).

    The reason comes back from the ``*_with_status`` call itself, never from a
    follow-up read of ``last_send_error`` — that attribute is shared with the
    engine thread, which can clear or overwrite it in between.
    """

    def test_refresh_reports_send_failure(self, client, mock_service):
        mock_service.check_and_send_active_page_with_status.return_value = (
            False,
            "Failed to render active page: p1",
        )
        response = client.post("/refresh")
        assert response.status_code == 500
        assert "Failed to render active page: p1" in response.json()["detail"]

    def test_refresh_reports_a_secondary_boards_failure(self, client, mock_service):
        """/refresh drives every board, so a failing secondary must not return
        success even though the primary was fine."""
        mock_service.check_and_send_active_page_with_status.return_value = (
            True,
            "board b2: Failed to send active page to board: p2",
        )
        response = client.post("/refresh")
        assert response.status_code == 500
        assert "board b2" in response.json()["detail"]

    def test_refresh_success_reports_sent_flag(self, client, mock_service):
        mock_service.check_and_send_active_page_with_status.return_value = (True, None)
        response = client.post("/refresh")
        assert response.status_code == 200
        data = response.json()
        # Phase 2 Task 8: the "status": "success" envelope is gone; `sent` was
        # always the field that carried the information.
        assert "status" not in data
        assert data["sent"] is True

    def test_refresh_benign_skip_is_still_success(self, client, mock_service):
        """Not sending because nothing changed (or paused) is not a failure."""
        mock_service.check_and_send_active_page_with_status.return_value = (False, None)
        response = client.post("/refresh")
        assert response.status_code == 200
        data = response.json()
        assert "status" not in data
        assert data["sent"] is False

    def test_refresh_does_not_read_last_send_error_after_the_call(self, client, mock_service):
        """Guard against reintroducing the race: a stale/concurrent
        ``last_send_error`` must not turn a clean pass into a 500."""
        mock_service.check_and_send_active_page_with_status.return_value = (True, None)
        mock_service.get_last_send_error.return_value = "engine thread failure from another tick"
        response = client.post("/refresh")
        assert response.status_code == 200
        assert response.json()["sent"] is True

    def test_refresh_board_id_reports_that_boards_failure(self, client, mock_service, mock_settings_service):
        mock_settings_service.get_primary_board_id.return_value = "b1"
        mock_service.check_and_send_for_board_with_status.return_value = (False, "send failed")
        response = client.post("/refresh?board_id=b1")
        assert response.status_code == 500
        assert "send failed" in response.json()["detail"]

    def test_force_refresh_reports_send_failure(self, client, mock_service):
        mock_service.check_and_send_active_page_with_status.return_value = (
            False,
            "Failed to send active page to board: p1",
        )
        response = client.post("/force-refresh")
        assert response.status_code == 500
        assert "Failed to send active page to board: p1" in response.json()["detail"]

    def test_force_refresh_success_reports_sent_flag(self, client, mock_service):
        mock_service.check_and_send_active_page_with_status.return_value = (True, None)
        response = client.post("/force-refresh")
        assert response.status_code == 200
        assert response.json()["sent"] is True


class TestDisplaySettings:
    """Tests for PUT /settings/display."""

    def test_update_display_settings(self, client, mock_settings_service):
        """Update display settings."""
        response = client.put("/settings/display", json={"reduce_motion": True})
        assert response.status_code == 200
        # Bare DisplaySettings since the conventions pass (Phase 2, Task 8):
        # the body is the stubbed service's settings, unwrapped.
        assert response.json() == mock_settings_service.update_display_settings.return_value.to_dict()
        mock_settings_service.update_display_settings.assert_called_once()

    def test_get_display_settings(self, client, mock_settings_service):
        """Get display settings."""
        response = client.get("/settings/display")
        assert response.status_code == 200


class TestSilenceStatus:
    """Tests for GET /silence-status."""

    def test_silence_disabled(self, client, mock_config_manager):
        """Silence disabled returns active=False."""
        from datetime import UTC, datetime

        with patch("src.time_service.get_time_service") as mock_ts:
            ts = Mock()
            # Use a real datetime so the endpoint can subtract from
            # parse_iso_time(next_change_utc) when computing seconds_until_next_change.
            ts.get_current_utc.return_value = datetime(2024, 1, 15, 12, 0, tzinfo=UTC)
            ts.parse_iso_time.return_value = None
            mock_ts.return_value = ts
            response = client.get("/silence-status")
            assert response.status_code == 200
            data = response.json()
            assert data["enabled"] is False
            assert data["active"] is False

    def test_silence_enabled_active(self, client, mock_config_manager):
        """Silence enabled and currently active."""
        from datetime import UTC, datetime

        mock_config_manager.get_feature.return_value = {
            "enabled": True,
            "start_time": "22:00+00:00",
            "end_time": "06:00+00:00",
        }
        with patch("src.time_service.get_time_service") as mock_ts:
            ts = Mock()
            ts.is_time_in_window.return_value = True
            ts.get_current_utc.return_value = datetime(2024, 1, 15, 23, 0, tzinfo=UTC)
            # parse_iso_time of "06:00+00:00" anchored to today.
            ts.parse_iso_time.return_value = datetime(2024, 1, 15, 6, 0, tzinfo=UTC)
            mock_ts.return_value = ts
            response = client.get("/silence-status")
            data = response.json()
            assert data["enabled"] is True
            assert data["active"] is True
            assert data["next_change_utc"] == "06:00+00:00"

    def test_silence_enabled_inactive(self, client, mock_config_manager):
        """Silence enabled but not currently active."""
        from datetime import UTC, datetime

        mock_config_manager.get_feature.return_value = {
            "enabled": True,
            "start_time": "22:00+00:00",
            "end_time": "06:00+00:00",
        }
        with patch("src.time_service.get_time_service") as mock_ts:
            ts = Mock()
            ts.is_time_in_window.return_value = False
            ts.get_current_utc.return_value = datetime(2024, 1, 15, 12, 0, tzinfo=UTC)
            # parse_iso_time of "22:00+00:00" anchored to today.
            ts.parse_iso_time.return_value = datetime(2024, 1, 15, 22, 0, tzinfo=UTC)
            mock_ts.return_value = ts
            response = client.get("/silence-status")
            data = response.json()
            assert data["enabled"] is True
            assert data["active"] is False
            assert data["next_change_utc"] == "22:00+00:00"


# ===========================================================================
# Priority 5 – Content Operations
# ===========================================================================


class TestSendDisplay:
    """Tests for POST /displays/{display_type}/send."""

    def test_send_display_invalid_target(self, client):
        """Invalid target returns 400."""
        response = client.post("/displays/weather/send?target=invalid")
        assert response.status_code == 400

    def test_send_display_no_service(self, client):
        """No service returns 503."""
        with (
            patch("src.displays.routes.get_display_service"),
            patch("src.displays.routes.get_settings_service"),
            patch("src.displays.routes.get_service", return_value=None),
        ):
            response = client.post("/displays/weather/send")
            assert response.status_code == 503

    def test_send_display_no_vb_client(self, client):
        """Service without vb_client returns 503."""
        svc = Mock()
        svc.vb_client = None
        with (
            patch("src.displays.routes.get_display_service"),
            patch("src.displays.routes.get_settings_service"),
            patch("src.displays.routes.get_service", return_value=svc),
        ):
            response = client.post("/displays/weather/send")
            assert response.status_code == 503

    def test_send_display_unknown_type(self, client, mock_service, mock_settings_service):
        """Unknown display type → 400."""
        with patch("src.displays.routes.get_display_service") as mock_ds:
            display_service = Mock()
            result = Mock()
            result.available = False
            result.error = "Unknown display type: fake_display"
            display_service.get_display.return_value = result
            mock_ds.return_value = display_service
            response = client.post("/displays/fake_display/send")
            assert response.status_code == 400

    def test_send_display_not_available(self, client, mock_service, mock_settings_service):
        """Display not available → 503."""
        with patch("src.displays.routes.get_display_service") as mock_ds:
            display_service = Mock()
            result = Mock()
            result.available = False
            result.error = "Plugin not configured"
            display_service.get_display.return_value = result
            mock_ds.return_value = display_service
            response = client.post("/displays/weather/send")
            assert response.status_code == 503

    def test_send_display_to_board(self, client, mock_service, mock_settings_service):
        """Send display to board successfully."""
        mock_settings_service.should_send_to_board.return_value = True
        with (
            patch("src.displays.routes.get_display_service") as mock_ds,
            patch("src.displays.routes.text_to_board_array") as mock_ttba,
            patch("src.displays.routes.resolve_dimensions") as mock_dims,
        ):
            display_service = Mock()
            result = Mock()
            result.available = True
            result.formatted = "WEATHER DATA"
            result.error = None
            display_service.get_display.return_value = result
            mock_ds.return_value = display_service

            mock_dims.return_value = Mock(rows=6, cols=22)
            mock_ttba.return_value = [[0] * 22 for _ in range(6)]

            response = client.post("/displays/weather/send")
            assert response.status_code == 200
            assert response.json()["sent_to_board"] is True

    def test_send_display_board_failure(self, client, mock_service, mock_settings_service):
        """Board send failure → 500."""
        mock_settings_service.should_send_to_board.return_value = True
        mock_service.vb_client.send_characters.return_value = (False, False)
        mock_service.vb_client.render.return_value = (False, False)
        with (
            patch("src.displays.routes.get_display_service") as mock_ds,
            patch("src.displays.routes.text_to_board_array") as mock_ttba,
            patch("src.displays.routes.resolve_dimensions") as mock_dims,
        ):
            display_service = Mock()
            result = Mock()
            result.available = True
            result.formatted = "DATA"
            result.error = None
            display_service.get_display.return_value = result
            mock_ds.return_value = display_service

            mock_dims.return_value = Mock(rows=6, cols=22)
            mock_ttba.return_value = [[0] * 22 for _ in range(6)]

            response = client.post("/displays/weather/send")
            assert response.status_code == 500

    def test_send_display_target_override(self, client, mock_service, mock_settings_service):
        """Explicit target=ui skips board send."""
        with patch("src.displays.routes.get_display_service") as mock_ds:
            display_service = Mock()
            result = Mock()
            result.available = True
            result.formatted = "DATA"
            result.error = None
            display_service.get_display.return_value = result
            mock_ds.return_value = display_service

            response = client.post("/displays/weather/send?target=ui")
            assert response.status_code == 200
            assert response.json()["sent_to_board"] is False


class TestSendPage:
    """Tests for POST /pages/{page_id}/send."""

    def test_send_page_no_service(self, client):
        """No display service → 503.

        The stubs must be on ``src.pages.routes``: the handler moved there in
        Phase 2 slice 3 and binds its collaborators at import time. Stubbing
        ``src.api_server.get_service`` steered nothing — the handler built a
        *real* ``DisplayService`` (with ``vb_client=None``, and cached in
        ``src.display_runtime._service`` for every later test in the worker)
        and the 503 came from that. Swapping the stub for a healthy ``Mock()``
        still gave 503.
        """
        with (
            patch("src.pages.routes.get_page_service"),
            patch("src.pages.routes.get_settings_service"),
            patch("src.pages.routes.get_service", return_value=None),
        ):
            response = client.post("/pages/page1/send")
        assert response.status_code == 503

    def test_send_page_not_found(self, client, mock_service, mock_settings_service):
        """Page not found → 404.

        Stubbed on the pages router, which is what the handler reads. With the
        ``src.api_server`` target the verdict came from the real (empty) page
        store, so making the page *exist* still gave 404.
        """
        with patch("src.pages.routes.get_page_service") as mock_ps:
            ps = Mock()
            ps.get_page.return_value = None
            mock_ps.return_value = ps
            response = client.post("/pages/nonexistent/send")
        assert response.status_code == 404

    def test_send_page_render_none(self, client, mock_service, mock_settings_service, mock_page_service):
        """Preview returns None → 404."""
        mock_page_service.preview_page.return_value = None
        response = client.post("/pages/page1/send")
        assert response.status_code == 404

    def test_send_page_render_unavailable(self, client, mock_service, mock_settings_service, mock_page_service):
        """Preview not available → 503."""
        preview = Mock()
        preview.available = False
        preview.error = "Template error"
        mock_page_service.preview_page.return_value = preview
        response = client.post("/pages/page1/send")
        assert response.status_code == 503

    def test_send_page_success_ui_only(self, client, mock_service, mock_settings_service, mock_page_service):
        """Send page with output target UI only (default)."""
        response = client.post("/pages/page1/send")
        assert response.status_code == 200
        assert response.json()["sent_to_board"] is False

    def test_send_page_to_board(self, client, mock_service, mock_settings_service, mock_page_service):
        """Send page to board successfully."""
        mock_settings_service.should_send_to_board.return_value = True
        with (
            # POST /pages/{page_id}/send lives in src/pages/routes.py since
            # Phase 2 slice 3: the silence verdict is read through
            # src.board_guards.Config, and the grid is built with the
            # resolve_dimensions / text_to_board_array this router binds. The
            # src.api_server.* names steer nothing here — with them, inverting
            # every stub below left all ten tests green.
            patch("src.board_guards.Config") as mock_config,
            patch("src.pages.routes.resolve_dimensions") as mock_dims,
            patch("src.pages.routes.text_to_board_array") as mock_ttba,
        ):
            mock_config.is_silence_mode_active.return_value = False
            mock_dims.return_value = Mock(rows=6, cols=22)
            mock_ttba.return_value = [[0] * 22 for _ in range(6)]

            response = client.post("/pages/page1/send")
            assert response.status_code == 200
            assert response.json()["sent_to_board"] is True

    def test_send_page_silence_mode_blocks(self, client, mock_service, mock_settings_service, mock_page_service):
        """Silence mode blocks board send but does not error."""
        mock_settings_service.should_send_to_board.return_value = True
        # _silence_active reads Config from src/board_guards.py since Phase 2
        # slice 3, so the silence verdict is stubbed there.
        with patch("src.board_guards.Config") as mock_config:
            mock_config.is_silence_mode_active.return_value = True
            response = client.post("/pages/page1/send")
            assert response.status_code == 200
            assert response.json()["sent_to_board"] is False

    def test_send_page_board_failure(self, client, mock_service, mock_settings_service, mock_page_service):
        """Board send failure → 500."""
        mock_settings_service.should_send_to_board.return_value = True
        mock_service.vb_client.send_characters.return_value = (False, False)
        mock_service.vb_client.render.return_value = (False, False)
        with (
            # POST /pages/{page_id}/send lives in src/pages/routes.py since
            # Phase 2 slice 3: the silence verdict is read through
            # src.board_guards.Config, and the grid is built with the
            # resolve_dimensions / text_to_board_array this router binds. The
            # src.api_server.* names steer nothing here — with them, inverting
            # every stub below left all ten tests green.
            patch("src.board_guards.Config") as mock_config,
            patch("src.pages.routes.resolve_dimensions") as mock_dims,
            patch("src.pages.routes.text_to_board_array") as mock_ttba,
        ):
            mock_config.is_silence_mode_active.return_value = False
            mock_dims.return_value = Mock(rows=6, cols=22)
            mock_ttba.return_value = [[0] * 22 for _ in range(6)]
            response = client.post("/pages/page1/send")
            assert response.status_code == 500

    def test_send_page_invalid_target(self, client):
        """Invalid target → 400."""
        response = client.post("/pages/page1/send?target=invalid")
        assert response.status_code == 400

    def test_send_page_target_board(self, client, mock_service, mock_settings_service, mock_page_service):
        """Explicit target=board sends to board."""
        with (
            # POST /pages/{page_id}/send lives in src/pages/routes.py since
            # Phase 2 slice 3: the silence verdict is read through
            # src.board_guards.Config, and the grid is built with the
            # resolve_dimensions / text_to_board_array this router binds. The
            # src.api_server.* names steer nothing here — with them, inverting
            # every stub below left all ten tests green.
            patch("src.board_guards.Config") as mock_config,
            patch("src.pages.routes.resolve_dimensions") as mock_dims,
            patch("src.pages.routes.text_to_board_array") as mock_ttba,
        ):
            mock_config.is_silence_mode_active.return_value = False
            mock_dims.return_value = Mock(rows=6, cols=22)
            mock_ttba.return_value = [[0] * 22 for _ in range(6)]
            response = client.post("/pages/page1/send?target=board")
            assert response.status_code == 200
            assert response.json()["sent_to_board"] is True


class TestForceRefresh:
    """Tests for POST /force-refresh."""

    def test_force_refresh_no_service(self, client):
        """No service → 503."""
        with patch("src.api_server.get_service", return_value=None):
            response = client.post("/force-refresh")
            assert response.status_code == 503

    def test_force_refresh_success(self, client, mock_service):
        """Successful force refresh."""
        response = client.post("/force-refresh")
        assert response.status_code == 200
        mock_service.vb_client.clear_cache.assert_called_once()
        mock_service.check_and_send_active_page.assert_called_once()

    def test_force_refresh_no_vb_client(self, client):
        """Force refresh when vb_client is None still works."""
        service = Mock()
        service.vb_client = None
        service.board_clients = {}
        service.check_and_send_active_page.return_value = None
        with patch("src.api_server.get_service", return_value=service):
            response = client.post("/force-refresh")
            assert response.status_code == 200

    def test_force_refresh_exception(self, client, mock_service):
        """Exception during refresh → 500."""
        mock_service.check_and_send_active_page.side_effect = RuntimeError("boom")
        response = client.post("/force-refresh")
        assert response.status_code == 500


# ===========================================================================
# Priority 6 – Debug Endpoints (error paths not covered elsewhere)
# ===========================================================================


class TestDebugBlankErrorPaths:
    """Additional error-path tests for POST /debug/blank."""

    def test_blank_ui_only(self, client):
        """When output target is UI only, blank returns success without sending."""
        with (
            patch("src.api_server._get_board_client") as mock_bc,
            patch("src.api_server.get_settings_service") as mock_ss,
        ):
            mock_bc.return_value = Mock()
            ss = Mock()
            ss.should_send_to_board.return_value = False
            mock_ss.return_value = ss
            response = client.post("/debug/blank")
            assert response.status_code == 200
            assert "ui only" in response.json()["message"].lower()

    def test_blank_send_failure(self, client):
        """Board send failure → 500."""
        with (
            patch("src.api_server._get_board_client") as mock_bc,
            patch("src.api_server.get_settings_service") as mock_ss,
        ):
            bc = Mock()
            bc.send_characters.return_value = (False, False)
            bc.render.return_value = (False, False)
            mock_bc.return_value = bc
            ss = Mock()
            ss.should_send_to_board.return_value = True
            mock_ss.return_value = ss
            response = client.post("/debug/blank")
            assert response.status_code == 500

    def test_blank_exception(self, client):
        """Exception during send → 500."""
        with (
            patch("src.api_server._get_board_client") as mock_bc,
            patch("src.api_server.get_settings_service") as mock_ss,
        ):
            bc = Mock()
            bc.send_characters.side_effect = RuntimeError("network error")
            mock_bc.return_value = bc
            ss = Mock()
            ss.should_send_to_board.return_value = True
            mock_ss.return_value = ss
            response = client.post("/debug/blank")
            assert response.status_code == 500


class TestDebugFillErrorPaths:
    """Additional error-path tests for POST /debug/fill."""

    def test_fill_ui_only(self, client):
        """When output target is UI only, fill returns success without sending."""
        with (
            patch("src.api_server._get_board_client") as mock_bc,
            patch("src.api_server.get_settings_service") as mock_ss,
        ):
            mock_bc.return_value = Mock()
            ss = Mock()
            ss.should_send_to_board.return_value = False
            mock_ss.return_value = ss
            response = client.post("/debug/fill", json={"character_code": 10})
            assert response.status_code == 200
            assert "ui only" in response.json()["message"].lower()

    def test_fill_send_failure(self, client):
        """Board send failure → 500."""
        with (
            patch("src.api_server._get_board_client") as mock_bc,
            patch("src.api_server.get_settings_service") as mock_ss,
        ):
            bc = Mock()
            bc.send_characters.return_value = (False, False)
            bc.render.return_value = (False, False)
            mock_bc.return_value = bc
            ss = Mock()
            ss.should_send_to_board.return_value = True
            mock_ss.return_value = ss
            response = client.post("/debug/fill", json={"character_code": 5})
            assert response.status_code == 500

    def test_fill_exception(self, client):
        """Exception during send → 500."""
        with (
            patch("src.api_server._get_board_client") as mock_bc,
            patch("src.api_server.get_settings_service") as mock_ss,
        ):
            bc = Mock()
            bc.send_characters.side_effect = RuntimeError("error")
            mock_bc.return_value = bc
            ss = Mock()
            ss.should_send_to_board.return_value = True
            mock_ss.return_value = ss
            response = client.post("/debug/fill", json={"character_code": 5})
            assert response.status_code == 500


class TestDebugInfoErrorPaths:
    """Additional error-path tests for POST /debug/info."""

    def test_info_ui_only(self, client):
        """UI-only mode returns debug info without sending."""
        with (
            patch("src.api_server._get_board_client") as mock_bc,
            patch("src.api_server.get_settings_service") as mock_ss,
            patch("src.api_server.Config") as mock_config,
            patch("src.api_server._get_server_ip", return_value="10.0.0.1"),
            patch("src.api_server._get_service_uptime", return_value=3600),
            patch("src.api_server._format_uptime", return_value="1h"),
            patch("src.api_server.__version__", "1.0.0"),
            patch("src.time_service.get_time_service") as mock_ts,
        ):
            mock_bc.return_value = Mock()
            ss = Mock()
            ss.should_send_to_board.return_value = False
            mock_ss.return_value = ss
            mock_config.BOARD_HOST = "192.168.1.1"
            mock_config.BOARD_API_MODE = "LOCAL"

            ts = Mock()
            ts.get_current_time.return_value = Mock(strftime=Mock(return_value="12:00"))
            mock_ts.return_value = ts

            response = client.post("/debug/info")
            assert response.status_code == 200
            assert "debug_info" in response.json()

    def test_info_send_failure(self, client):
        """Board send failure → 500."""
        with (
            patch("src.api_server._get_board_client") as mock_bc,
            patch("src.api_server.get_settings_service") as mock_ss,
            patch("src.api_server.Config") as mock_config,
            patch("src.api_server._get_server_ip", return_value="10.0.0.1"),
            patch("src.api_server._get_service_uptime", return_value=3600),
            patch("src.api_server._format_uptime", return_value="1h"),
            patch("src.api_server.__version__", "1.0.0"),
            patch("src.time_service.get_time_service") as mock_ts,
            patch("src.board_api.routes.text_to_board_array") as mock_ttba,
        ):
            bc = Mock()
            bc.send_characters.return_value = (False, False)
            bc.render.return_value = (False, False)
            mock_bc.return_value = bc
            ss = Mock()
            ss.should_send_to_board.return_value = True
            mock_ss.return_value = ss
            mock_config.BOARD_HOST = "192.168.1.1"
            mock_config.BOARD_API_MODE = "LOCAL"
            mock_ttba.return_value = [[0] * 22 for _ in range(6)]

            ts = Mock()
            ts.get_current_time.return_value = Mock(strftime=Mock(return_value="12:00"))
            mock_ts.return_value = ts

            response = client.post("/debug/info")
            assert response.status_code == 500

    def test_info_exception(self, client):
        """Exception during send → 500."""
        with (
            patch("src.api_server._get_board_client") as mock_bc,
            patch("src.api_server.get_settings_service") as mock_ss,
            patch("src.api_server.Config") as mock_config,
            patch("src.api_server._get_server_ip", return_value="10.0.0.1"),
            patch("src.api_server._get_service_uptime", return_value=3600),
            patch("src.api_server._format_uptime", return_value="1h"),
            patch("src.api_server.__version__", "1.0.0"),
            patch("src.time_service.get_time_service") as mock_ts,
            patch("src.board_api.routes.text_to_board_array") as mock_ttba,
        ):
            bc = Mock()
            bc.send_characters.side_effect = Exception("error")
            mock_bc.return_value = bc
            ss = Mock()
            ss.should_send_to_board.return_value = True
            mock_ss.return_value = ss
            mock_config.BOARD_HOST = "192.168.1.1"
            mock_config.BOARD_API_MODE = "LOCAL"
            mock_ttba.return_value = [[0] * 22 for _ in range(6)]

            ts = Mock()
            ts.get_current_time.return_value = Mock(strftime=Mock(return_value="12:00"))
            mock_ts.return_value = ts

            response = client.post("/debug/info")
            assert response.status_code == 500


class TestDebugTestConnectionErrorPaths:
    """Additional tests for POST /debug/test-connection."""

    def test_connection_failed(self, client):
        """An unreachable board is a 503, not a 200 carrying status=error."""
        with patch("src.api_server._get_board_client") as mock_bc:
            bc = Mock()
            bc.test_connection.return_value = False
            mock_bc.return_value = bc
            response = client.post("/debug/test-connection")
            assert response.status_code == 503
            assert response.json()["detail"]

    def test_connection_exception(self, client):
        """Exception during connection test surfaces as a 500."""
        with patch("src.api_server._get_board_client") as mock_bc:
            bc = Mock()
            bc.test_connection.side_effect = RuntimeError("timeout")
            mock_bc.return_value = bc
            response = client.post("/debug/test-connection")
            assert response.status_code == 500
            # Generic detail — exception details are logged, not leaked.
            assert "timeout" not in response.json()["detail"]


class TestDebugClearCacheErrorPaths:
    """Additional tests for POST /debug/clear-cache."""

    def test_clear_cache_exception(self, client):
        """Exception during cache clear → 500."""
        with patch("src.api_server._get_board_client") as mock_bc:
            bc = Mock()
            bc.clear_cache.side_effect = RuntimeError("err")
            mock_bc.return_value = bc
            response = client.post("/debug/clear-cache")
            assert response.status_code == 500


class TestDebugCacheStatusErrorPaths:
    """Additional tests for GET /debug/cache-status."""

    def test_cache_status_exception(self, client):
        """Exception during cache status → 500."""
        with patch("src.api_server._get_board_client") as mock_bc:
            bc = Mock()
            bc.get_cache_status.side_effect = RuntimeError("err")
            mock_bc.return_value = bc
            response = client.get("/debug/cache-status")
            assert response.status_code == 500


# ===========================================================================
# Priority 7 – Plugin System
# ===========================================================================


class TestPluginErrors:
    """Tests for GET /plugins/errors."""

    def test_plugin_errors_system_available(self, client):
        """Plugin errors when system is available."""
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry") as mock_reg,
        ):
            registry = Mock()
            # A list, and a real breaker map: PluginErrorsResponse types both
            # now, so the bare Mock this used to hand back is rejected.
            registry.get_load_errors.return_value = {"bad_plugin": ["ImportError"]}
            registry.get_fetch_breaker_status.return_value = {}
            mock_reg.return_value = registry
            response = client.get("/plugins/errors")
            assert response.status_code == 200
            data = response.json()
            assert data["plugin_system_enabled"] is True
            assert data["errors"] == {"bad_plugin": ["ImportError"]}
            assert data["fetch_breakers"] == {}

    def test_plugin_errors_system_unavailable(self, client):
        """Plugin errors when system is unavailable."""
        with patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", False):
            response = client.get("/plugins/errors")
            assert response.status_code == 200
            data = response.json()
            assert data["plugin_system_enabled"] is False
            assert data["errors"] == {}
            assert data["fetch_breakers"] == {}


class TestPluginRegistry:
    """Tests for GET /plugins/registry."""

    def test_registry_list(self, client):
        """List registry plugins."""
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry") as mock_reg,
        ):
            registry = Mock()
            registry.get_registry_entries.return_value = [{"id": "weather", "name": "Weather", "installed": True}]
            mock_reg.return_value = registry
            response = client.get("/plugins/registry")
            assert response.status_code == 200
            assert len(response.json()["entries"]) == 1

    def test_registry_unavailable(self, client):
        """Plugin system unavailable → 503."""
        with patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", False):
            response = client.get("/plugins/registry")
            assert response.status_code == 503


class TestPluginUpdates:
    """Tests for GET /plugins/updates."""

    def test_get_updates(self, client):
        """Get cached update status."""
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry") as mock_reg,
        ):
            registry = Mock()
            registry.get_update_status.return_value = {"my_plugin": True}
            registry.get_update_blocked_reasons.return_value = {}
            mock_reg.return_value = registry
            response = client.get("/plugins/updates")
            assert response.status_code == 200
            assert response.json()["updates"]["my_plugin"] is True

    def test_get_updates_includes_blocked_reasons(self, client):
        """Held-back updates are reported with the reason they were held back."""
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry") as mock_reg,
        ):
            registry = Mock()
            registry.get_update_status.return_value = {"my_plugin": False}
            registry.get_update_blocked_reasons.return_value = {"my_plugin": "needs FiestaBoard >=99.0.0"}
            mock_reg.return_value = registry
            response = client.get("/plugins/updates")
            assert response.status_code == 200
            assert response.json()["blocked"] == {"my_plugin": "needs FiestaBoard >=99.0.0"}

    def test_get_updates_unavailable(self, client):
        """Plugin system unavailable → 503."""
        with patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", False):
            response = client.get("/plugins/updates")
            assert response.status_code == 503


class TestTriggerPluginUpdateCheck:
    """Tests for POST /plugins/updates/check."""

    def test_trigger_check(self, client):
        """Trigger update check."""
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry") as mock_reg,
        ):
            registry = Mock()
            registry.check_for_updates.return_value = {"plugin_a": True, "plugin_b": False}
            mock_reg.return_value = registry
            response = client.post("/plugins/updates/check")
            assert response.status_code == 200
            data = response.json()
            assert data["checked"] == 2
            assert "plugin_a" in data["updates_available"]
            assert "plugin_b" not in data["updates_available"]

    def test_trigger_check_unavailable(self, client):
        """Plugin system unavailable → 503."""
        with patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", False):
            response = client.post("/plugins/updates/check")
            assert response.status_code == 503


# ===========================================================================
# Priority 8 – External Data APIs
# ===========================================================================


class TestStocksSearch:
    """Tests for GET /stocks/search."""

    @staticmethod
    def _config_manager_with_stocks(plugin_config):
        """Stub the source the handler actually reads the Finnhub key from.

        ``Config.FINNHUB_API_KEY`` does not exist anywhere in ``src/``; these
        tests used to stub it and both of them therefore exercised the same
        ``finnhub_api_key=None`` branch. The key is a **stocks plugin
        setting**, read via ``get_config_manager().get_plugin_config("stocks")``.
        """
        cm = Mock()
        cm.get_plugin_config.return_value = plugin_config
        return cm

    def test_search_passes_the_configured_finnhub_key_through(self, client):
        """A key on the stocks plugin reaches StocksSource.search_symbols."""
        cm = self._config_manager_with_stocks({"finnhub_api_key": "test_finnhub_key"})
        with (
            patch("src.utils.stocks.StocksSource") as MockStocks,
            patch("src.api_server.get_config_manager", return_value=cm),
        ):
            MockStocks.search_symbols.return_value = [{"symbol": "GOOG", "name": "Alphabet Inc."}]
            response = client.get("/stocks/search?query=GOOG")
        assert response.status_code == 200
        data = response.json()
        assert data["count"] == 1
        assert data["symbols"][0]["symbol"] == "GOOG"
        MockStocks.search_symbols.assert_called_once_with(query="GOOG", limit=10, finnhub_api_key="test_finnhub_key")

    def test_search_without_a_finnhub_key_falls_back_to_the_curated_list(self, client):
        """No key on the stocks plugin → the source is called with None."""
        cm = self._config_manager_with_stocks({})
        with (
            patch("src.utils.stocks.StocksSource") as MockStocks,
            patch("src.api_server.get_config_manager", return_value=cm),
        ):
            MockStocks.search_symbols.return_value = []
            response = client.get("/stocks/search?query=XYZ&limit=5")
        assert response.status_code == 200
        assert response.json()["count"] == 0
        MockStocks.search_symbols.assert_called_once_with(query="XYZ", limit=5, finnhub_api_key=None)

    def test_search_exception(self, client):
        """Exception during search → 500."""
        cm = self._config_manager_with_stocks({})
        with (
            patch("src.utils.stocks.StocksSource") as MockStocks,
            patch("src.api_server.get_config_manager", return_value=cm),
        ):
            MockStocks.search_symbols.side_effect = RuntimeError("API down")
            response = client.get("/stocks/search?query=GOOG")
        assert response.status_code == 500


class TestStocksValidate:
    """Tests for POST /stocks/validate."""

    def test_validate_missing_symbol(self, client):
        """Missing symbol → 400."""
        response = client.post("/stocks/validate", json={})
        assert response.status_code == 400

    def test_validate_success(self, client):
        """Valid symbol returns result."""
        with patch("src.utils.stocks.StocksSource") as MockStocks:
            MockStocks.validate_symbol.return_value = {
                "valid": True,
                "symbol": "AAPL",
                "name": "Apple Inc.",
            }
            response = client.post("/stocks/validate", json={"symbol": "AAPL"})
            assert response.status_code == 200
            assert response.json()["valid"] is True

    def test_validate_exception(self, client):
        """Exception during validation → 500."""
        with patch("src.utils.stocks.StocksSource") as MockStocks:
            MockStocks.validate_symbol.side_effect = RuntimeError("err")
            response = client.post("/stocks/validate", json={"symbol": "BAD"})
            assert response.status_code == 500


class TestTransitCacheStatus:
    """Tests for GET /transit/cache/status."""

    def test_cache_status_success(self, client):
        """Get transit cache status successfully."""
        with patch("src.utils.transit_cache.get_transit_cache") as mock_cache:
            cache = Mock()
            cache.get_status.return_value = {
                "last_refresh": 1700000000,
                "last_success": 1700000000,
                "agencies": 5,
                "stops": 100,
                "refresh_count": 10,
                "error_count": 0,
                "is_stale": False,
            }
            mock_cache.return_value = cache
            response = client.get("/transit/cache/status")
            assert response.status_code == 200
            data = response.json()
            assert data["agencies"] == 5
            assert data["last_refresh_iso"] is not None

    def test_cache_status_no_refresh(self, client):
        """Cache never refreshed returns null timestamps."""
        with patch("src.utils.transit_cache.get_transit_cache") as mock_cache:
            cache = Mock()
            cache.get_status.return_value = {
                "last_refresh": 0,
                "last_success": 0,
                "agencies": 0,
                "stops": 0,
                "refresh_count": 0,
                "error_count": 0,
                "is_stale": True,
            }
            mock_cache.return_value = cache
            response = client.get("/transit/cache/status")
            assert response.status_code == 200
            data = response.json()
            assert data["last_refresh_iso"] is None
            assert data["last_success_iso"] is None

    def test_cache_status_exception(self, client):
        """Exception → 500."""
        with patch("src.utils.transit_cache.get_transit_cache") as mock_cache:
            mock_cache.side_effect = RuntimeError("no cache")
            response = client.get("/transit/cache/status")
            assert response.status_code == 500
