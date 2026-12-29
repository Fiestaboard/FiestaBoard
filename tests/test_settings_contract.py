"""Value-level contract goldens for the /settings API (Phase 2 §2, Task 8).

These are deliberately *values*, not shapes. The shape corpus records key sets
and type names, so it cannot see a status code that moved, an error string that
stopped naming the missing resource, or a boolean field that silently started
accepting ``"yes"`` — the class of regression Phase 1's masking bug proved
shape goldens miss.

Every assertion below is a promise this domain makes to the web client. This
file is recorded against the **unconverted** handlers, immediately after the
pure move that created ``src/settings/routes.py`` and before any conventions
work. It must pass here. The conversion commits that follow re-pin only what
they deliberately change, each with a comment naming the change; anything
without such a comment is a promise the conversion kept.
"""

from __future__ import annotations

from unittest.mock import Mock, patch

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(_isolated_data_dir):
    """A TestClient whose services all resolve into this test's temp data dir."""
    from src.api_server import app

    return TestClient(app)


def _primary_board_id(client: TestClient) -> str:
    boards = client.get("/settings/board").json()["boards"]
    assert boards, "the default install always seeds one board"
    return boards[0]["id"]


# ---------------------------------------------------------------------------
# MQTT
# ---------------------------------------------------------------------------


class TestMqtt:
    def test_get_returns_the_masked_mqtt_block_with_its_defaults(self, client):
        body = client.get("/settings/mqtt").json()
        assert body == {
            "enabled": False,
            "broker_host": "localhost",
            "broker_port": 1883,
            "username": "",
            "password": "",
            "external_url": "",
        }

    def test_put_persists_the_broker_host_and_echoes_the_masked_block(self, client):
        with patch("src.api_server._apply_mqtt_config") as apply_mqtt:
            response = client.put(
                "/settings/mqtt",
                json={"enabled": False, "broker_host": "mqtt.example.com", "password": "s3cret"},
            )
        assert response.status_code == 200
        body = response.json()
        assert body["broker_host"] == "mqtt.example.com"
        # The password never round-trips in the clear.
        assert body["password"] == "***"
        assert apply_mqtt.call_count == 1
        assert client.get("/settings/mqtt").json()["broker_host"] == "mqtt.example.com"


# ---------------------------------------------------------------------------
# AI providers
# ---------------------------------------------------------------------------


class TestAiProviders:
    def test_get_returns_the_empty_provider_block(self, client):
        # CHANGED (#2021): the block carries the chat's approval mode,
        # defaulting to "ask" (today's behaviour) on every install.
        # CHANGED: and the two per-turn caps, null until an operator
        # sets one — null means the agent's own defaults apply, so a fresh
        # install states no policy of its own here.
        assert client.get("/settings/ai").json() == {
            "enabled": False,
            "providers": [],
            "default_provider_id": None,
            "approval_mode": "ask",
            "max_model_calls": None,
            "max_tool_calls": None,
            "tv_chat_supported": True,
        }

    def test_tv_chat_capability_is_server_owned(self, client):
        assert client.put("/settings/ai", json={"tv_chat_supported": False}).json()["tv_chat_supported"] is True
        assert client.get("/settings/ai").json()["tv_chat_supported"] is True

    def test_put_that_removes_a_signed_in_provider_forgets_its_tokens(self, client, monkeypatch):
        from src.ai import sign_in

        forgotten = []

        class _FakeOAuth:
            def forget(self, connection_id):
                forgotten.append(connection_id)
                return True

        monkeypatch.setattr(sign_in, "_oauth", lambda: _FakeOAuth())
        signed_in = {"id": "or1", "name": "Router", "models": ["m"], "sign_in": {"preset": "openrouter"}}
        client.put("/settings/ai", json={"providers": [signed_in]})
        assert client.get("/settings/ai").json()["providers"][0]["sign_in"] == {"preset": "openrouter"}
        assert forgotten == []
        client.put("/settings/ai", json={"providers": []})
        assert forgotten == ["ai.or1"]

    def test_put_persists_the_approval_mode_and_get_reads_it_back(self, client):
        body = client.put("/settings/ai", json={"approval_mode": "auto"}).json()
        assert body["approval_mode"] == "auto"
        assert client.get("/settings/ai").json()["approval_mode"] == "auto"
        # Switching back is the same one-key PUT.
        assert client.put("/settings/ai", json={"approval_mode": "ask"}).json()["approval_mode"] == "ask"

    def test_put_of_another_key_leaves_the_approval_mode_alone(self, client):
        client.put("/settings/ai", json={"approval_mode": "auto"})
        assert client.put("/settings/ai", json={"enabled": True}).json()["approval_mode"] == "auto"

    def test_get_survives_a_hand_edited_approval_mode_and_reads_it_as_ask(self, client):
        from src.config_manager import get_config_manager

        cm = get_config_manager()
        cm.set_ai_providers({"enabled": True})
        cm._config["ai_providers"]["approval_mode"] = "yolo"  # what a hand edit of config.json produces
        response = client.get("/settings/ai")
        assert response.status_code == 200
        assert response.json()["approval_mode"] == "ask"

    def test_put_422s_on_an_unknown_approval_mode(self, client):
        response = client.put("/settings/ai", json={"approval_mode": "yolo"})
        assert response.status_code == 422
        assert client.get("/settings/ai").json()["approval_mode"] == "ask"

    def test_put_persists_the_turn_caps_and_get_reads_them_back(self, client):
        body = client.put("/settings/ai", json={"max_model_calls": 40, "max_tool_calls": 90}).json()
        assert body["max_model_calls"] == 40 and body["max_tool_calls"] == 90
        read = client.get("/settings/ai").json()
        assert read["max_model_calls"] == 40 and read["max_tool_calls"] == 90

    def test_put_of_another_key_leaves_the_turn_caps_alone(self, client):
        client.put("/settings/ai", json={"max_model_calls": 40})
        assert client.put("/settings/ai", json={"enabled": True}).json()["max_model_calls"] == 40

    @pytest.mark.parametrize("bad", [0, -1, 10_001, "40", 1.5])
    def test_put_422s_on_a_turn_cap_outside_the_bounds(self, client, bad):
        """A bad cap is a visible rejection, not a silent adjustment."""
        response = client.put("/settings/ai", json={"max_model_calls": bad})
        assert response.status_code == 422
        assert client.get("/settings/ai").json()["max_model_calls"] is None

    def test_put_persists_enabled_and_returns_the_masked_block(self, client):
        body = client.put("/settings/ai", json={"enabled": True}).json()
        assert body["enabled"] is True
        assert client.get("/settings/ai").json()["enabled"] is True

    def test_put_rejects_a_non_object_body(self, client):
        response = client.put("/settings/ai", json=["not", "an", "object"])
        # CHANGED (conventions, typed_body): FastAPI's 422 replaces the
        # hand-rolled 400 {"detail": "Body must be a JSON object."}.
        assert response.status_code == 422

    def test_test_endpoint_400s_when_no_provider_is_configured(self, client):
        response = client.post("/settings/ai/test", json={})
        assert response.status_code == 400
        assert response.json() == {"detail": "No AI providers are configured."}

    def test_test_endpoint_404s_for_an_unknown_provider_id(self, client):
        client.put(
            "/settings/ai",
            json={
                "enabled": True,
                "providers": [{"id": "p1", "name": "P1", "base_url": "https://example.invalid", "api_key": "k"}],
                "default_provider_id": "p1",
            },
        )
        response = client.post("/settings/ai/test", json={"provider_id": "nope"})
        assert response.status_code == 404
        assert response.json() == {"detail": "AI provider 'nope' not found."}

    def test_models_404s_for_an_unknown_provider_id(self, client):
        response = client.get("/settings/ai/providers/nope/models")
        assert response.status_code == 404
        assert response.json() == {"detail": "AI provider 'nope' not found."}

    def test_models_returns_the_providers_list(self, client, monkeypatch):
        from src.ai import generator

        async def fake_list(provider, **_):
            assert provider["id"] == "p1"
            return [{"id": "m1", "name": "Model One"}]

        monkeypatch.setattr(generator, "list_models", fake_list)
        client.put("/settings/ai", json={"enabled": True, "providers": [_AI_PROVIDER]})
        response = client.get("/settings/ai/providers/p1/models")
        assert response.status_code == 200
        assert response.json() == {"models": [{"id": "m1", "name": "Model One"}]}

    def test_models_502s_with_the_reason_when_the_provider_cannot_answer(self, client, monkeypatch):
        from src.ai import generator
        from src.ai.generator import AIGenerationError

        async def signed_out(provider, **_):
            raise AIGenerationError("Sign in to P1 again in Settings → AI.")

        monkeypatch.setattr(generator, "list_models", signed_out)
        client.put("/settings/ai", json={"enabled": True, "providers": [_AI_PROVIDER]})
        response = client.get("/settings/ai/providers/p1/models")
        assert response.status_code == 502
        assert response.json() == {"detail": "Sign in to P1 again in Settings → AI."}


_AI_PROVIDER = {"id": "p1", "name": "P1", "base_url": "https://example.invalid", "api_key": "test_key"}


# ---------------------------------------------------------------------------
# Transitions
# ---------------------------------------------------------------------------


class TestTransitions:
    def test_get_returns_the_defaults_and_the_full_strategy_list(self, client):
        assert client.get("/settings/transitions").json() == {
            "strategy": None,
            "step_interval_ms": None,
            "step_size": None,
            "available_strategies": [
                "column",
                "reverse-column",
                "edges-to-center",
                "row",
                "diagonal",
                "random",
            ],
        }

    def test_put_returns_the_saved_transition_settings(self, client):
        response = client.put("/settings/transitions", json={"strategy": "column", "step_size": 2})
        assert response.status_code == 200
        # CHANGED (conventions, bare bodies): the bare TransitionSettings,
        # was {"status": "success", "settings": {...}}.
        assert response.json() == {"strategy": "column", "step_interval_ms": None, "step_size": 2}

    def test_put_400s_on_an_unknown_strategy_naming_the_valid_set(self, client):
        response = client.put("/settings/transitions", json={"strategy": "nope"})
        assert response.status_code == 400
        assert response.json() == {
            "detail": (
                "Invalid strategy: nope. Must be one of "
                "['column', 'reverse-column', 'edges-to-center', 'row', 'diagonal', 'random'] "
                "or 'plugin:<id>'"
            )
        }


# ---------------------------------------------------------------------------
# Output target
# ---------------------------------------------------------------------------


class TestOutput:
    def test_get_returns_target_effective_target_and_available_targets(self, client):
        assert client.get("/settings/output").json() == {
            "target": "board",
            "effective_target": "board",
            "available_targets": ["ui", "board", "both"],
        }

    def test_put_returns_the_saved_output_settings(self, client):
        response = client.put("/settings/output", json={"target": "ui"})
        assert response.status_code == 200
        # CHANGED (conventions, bare bodies): the bare OutputSettings.
        assert response.json() == {"target": "ui"}
        assert client.get("/settings/output").json()["target"] == "ui"

    def test_put_without_target_is_rejected(self, client):
        response = client.put("/settings/output", json={})
        # CHANGED (conventions, typed_body): FastAPI's 422 replaces the
        # hand-rolled 400 {"detail": "target parameter required"}.
        assert response.status_code == 422

    def test_put_400s_on_an_unknown_target_naming_the_valid_set(self, client):
        response = client.put("/settings/output", json={"target": "nope"})
        assert response.status_code == 400
        assert response.json() == {"detail": "Invalid target: nope. Must be one of ['ui', 'board', 'both']"}


# ---------------------------------------------------------------------------
# Active page
# ---------------------------------------------------------------------------


class TestActivePage:
    def test_get_returns_all_four_keys_with_nulls_when_nothing_is_active(self, client):
        assert client.get("/settings/active-page").json() == {
            "page_id": None,
            "resolved_page_id": None,
            "resolved_next_check_seconds": None,
            "board_id": None,
        }

    def test_put_null_clears_the_selection_and_reports_no_send(self, client):
        response = client.put("/settings/active-page", json={"page_id": None})
        assert response.status_code == 200
        # CHANGED (conventions): "status" dropped, and "warnings" is now
        # always present — it used to be omitted whenever the list was empty,
        # so "no warnings" and "this build does not report warnings" were the
        # same payload. CHANGED (#1943): "silenced" reports a send held by the
        # board's silence window, independently of "paused".
        assert response.json() == {
            "page_id": None,
            "sent_to_board": False,
            "paused": False,
            "silenced": False,
            "board_id": None,
            "error": None,
            "warnings": [],
        }

    def test_put_404s_for_an_unknown_page_naming_it(self, client):
        response = client.put("/settings/active-page", json={"page_id": "nope"})
        assert response.status_code == 404
        assert response.json() == {"detail": "Page not found: nope"}

    def test_put_404s_for_an_unknown_board(self, client):
        response = client.put("/settings/active-page", json={"page_id": None, "board_id": "nope"})
        assert response.status_code == 404
        assert response.json() == {"detail": "Board not found: nope"}


# ---------------------------------------------------------------------------
# Temporary override
# ---------------------------------------------------------------------------


class TestTemporaryOverride:
    def test_get_returns_every_key_nulled_when_no_override_is_active(self, client):
        assert client.get("/settings/temporary-override").json() == {
            "active": False,
            "page_id": None,
            "expires_at": None,
            "remaining_seconds": None,
            "revert_mode": None,
            "revert_page_id": None,
            "template": None,
            "line_metadata": None,
            "device_type": None,
            "notes_wide": None,
            "notes_tall": None,
            # Added with the "panel" device type (an explicit per-character grid).
            "grid_rows": None,
            "grid_cols": None,
        }

    def test_post_422s_when_neither_page_id_nor_template_is_supplied(self, client):
        response = client.post("/settings/temporary-override", json={})
        assert response.status_code == 422
        assert response.json() == {"detail": "Either page_id or template is required"}

    def test_post_422s_when_both_page_id_and_template_are_supplied(self, client):
        response = client.post(
            "/settings/temporary-override",
            json={"page_id": "p", "template": ["A"]},
        )
        assert response.status_code == 422
        assert response.json() == {"detail": "Supply either page_id or template, not both"}

    def test_post_404s_for_an_unknown_page_naming_it(self, client):
        response = client.post("/settings/temporary-override", json={"page_id": "nope"})
        assert response.status_code == 404
        assert response.json() == {"detail": "Page not found: nope"}

    def test_post_inline_template_activates_and_echoes_the_content(self, client):
        response = client.post(
            "/settings/temporary-override",
            json={"template": ["HELLO"], "device_type": "flagship", "duration_minutes": 5},
        )
        assert response.status_code == 200
        body = response.json()
        assert body["active"] is True
        assert body["template"] == ["HELLO"]
        assert body["device_type"] == "flagship"
        assert body["page_id"] is None
        assert body["revert_mode"] == "schedule"
        assert body["expires_at"] is not None
        assert 0 < body["remaining_seconds"] <= 300

    def test_post_422s_on_an_out_of_range_duration(self, client):
        response = client.post(
            "/settings/temporary-override",
            json={"template": ["HI"], "duration_minutes": 9999},
        )
        assert response.status_code == 422
        assert response.json() == {"detail": "duration_minutes must be between 1 and 480"}

    def test_delete_reports_the_revert_mode_of_the_override_it_cancelled(self, client):
        client.post("/settings/temporary-override", json={"template": ["HI"]})
        response = client.delete("/settings/temporary-override")
        assert response.status_code == 200
        # CHANGED (conventions, bare bodies): "status": "cleared" dropped —
        # a 200 already says the override was cleared.
        assert response.json() == {"revert_mode": "schedule"}
        assert client.get("/settings/temporary-override").json()["active"] is False

    def test_delete_with_no_active_override_reports_a_null_revert_mode(self, client):
        response = client.delete("/settings/temporary-override")
        assert response.status_code == 200
        assert response.json() == {"revert_mode": None}


# ---------------------------------------------------------------------------
# Polling
# ---------------------------------------------------------------------------


class TestPolling:
    def test_get_returns_the_three_intervals_with_their_defaults(self, client):
        assert client.get("/settings/polling").json() == {
            "interval_seconds": 15,
            "board_read_interval_local": 30,
            "board_read_interval_cloud": 180,
        }

    def test_put_returns_the_saved_intervals_applied_without_restart(self, client):
        response = client.put("/settings/polling", json={"interval_seconds": 60})
        assert response.status_code == 200
        # CHANGED (conventions, bare bodies): the settings are inlined and
        # "status" dropped. requires_restart survives — it is real
        # information about the write, not an envelope.
        assert response.json() == {
            "interval_seconds": 60,
            "board_read_interval_local": 30,
            "board_read_interval_cloud": 180,
            "requires_restart": False,
        }

    def test_put_without_interval_seconds_does_not_require_a_restart(self, client):
        response = client.put("/settings/polling", json={"board_read_interval_local": 45})
        assert response.status_code == 200
        assert response.json()["requires_restart"] is False
        assert response.json()["board_read_interval_local"] == 45

    def test_put_400s_below_the_minimum_polling_interval(self, client):
        response = client.put("/settings/polling", json={"interval_seconds": 1})
        assert response.status_code == 400
        assert response.json() == {"detail": "Polling interval must be at least 10 seconds"}


# ---------------------------------------------------------------------------
# Board settings
# ---------------------------------------------------------------------------


class TestBoardSettings:
    def test_get_returns_board_type_boards_and_devices(self, client):
        body = client.get("/settings/board").json()
        assert body["board_type"] == "black"
        assert body["devices"] == ["flagship"]
        assert len(body["boards"]) == 1
        assert body["boards"][0]["device_type"] == "flagship"
        assert body["boards"][0]["paused"] is False

    def test_put_devices_returns_the_saved_board_settings(self, client):
        response = client.put("/settings/board", json={"devices": ["flagship", "note"]})
        assert response.status_code == 200
        # CHANGED (conventions, bare bodies): the bare BoardSettings, was
        # {"status": "success", "settings": {...}}.
        assert response.json()["devices"] == ["flagship", "note"]

    def test_put_board_type_returns_the_saved_board_settings(self, client):
        response = client.put("/settings/board", json={"board_type": "white"})
        assert response.status_code == 200
        assert response.json()["board_type"] == "white"

    def test_put_with_no_recognised_key_is_a_400(self, client):
        response = client.put("/settings/board", json={})
        assert response.status_code == 400
        assert response.json() == {"detail": "One of board_type, devices, or boards is required"}

    def test_put_with_a_non_list_devices_value_is_rejected(self, client):
        response = client.put("/settings/board", json={"devices": "flagship"})
        # CHANGED (conventions, typed_body): the request model owns the
        # list-shape check, so FastAPI's 422 replaces the hand-rolled 400
        # {"detail": "devices must be a list"}.
        assert response.status_code == 422

    def test_add_appends_a_board_and_returns_the_whole_board_settings(self, client):
        response = client.post("/settings/board/add", json={"device_type": "note"})
        # CHANGED (conventions, status codes): a create answers 201 with the
        # bare BoardSettings, was 200 + {"status": "success", "settings": ...}.
        assert response.status_code == 201
        boards = response.json()["boards"]
        assert len(boards) == 2
        assert boards[1]["device_type"] == "note"
        assert boards[1]["name"] == "My Board 2"

    def test_add_without_a_device_type_is_rejected(self, client):
        response = client.post("/settings/board/add", json={})
        # CHANGED (conventions, typed_body): FastAPI's 422 replaces the
        # hand-rolled 400 {"detail": "device_type is required"}.
        assert response.status_code == 422

    def test_patch_changes_one_field_of_one_board(self, client):
        client.post("/settings/board/add", json={"device_type": "note", "name": "Desk"})
        first, second = client.get("/settings/board").json()["boards"]
        response = client.patch(f"/settings/board/{second['id']}", json={"board_color": "white"})
        assert response.status_code == 200
        saved_first, saved_second = response.json()["boards"]
        assert saved_first == first
        assert {k: v for k, v in saved_second.items() if second.get(k) != v} == {"board_color": "white"}
        assert client.get("/settings/board").json()["boards"] == response.json()["boards"]

    def test_patches_to_two_boards_from_stale_clients_both_stick(self, client):
        """Two tabs that both loaded black boards each turn a different one white."""
        client.post("/settings/board/add", json={"device_type": "note"})
        first, second = (b["id"] for b in client.get("/settings/board").json()["boards"])
        client.patch(f"/settings/board/{first}", json={"board_color": "white"})
        client.patch(f"/settings/board/{second}", json={"board_color": "white"})
        boards = client.get("/settings/board").json()["boards"]
        assert [b["board_color"] for b in boards] == ["white", "white"]

    def test_patch_keeps_every_boards_stored_keys(self, client):
        from src.settings.service import get_settings_service

        first = _primary_board_id(client)
        client.patch(
            f"/settings/board/{first}",
            json={"output_config": {"api_mode": "local", "host": "192.0.2.10", "local_api_key": "test_first"}},
        )
        client.post("/settings/board/add", json={"device_type": "note", "cloud_key": "test_second"})
        second = client.get("/settings/board").json()["boards"][1]["id"]
        client.patch(f"/settings/board/{second}", json={"name": "Desk"})
        # The masked echo the settings form sends back keeps the key too.
        client.patch(
            f"/settings/board/{first}",
            json={"output_config": {"api_mode": "local", "host": "192.0.2.10", "local_api_key": "***"}},
        )
        configs = [b["output_config"] for b in get_settings_service().get_board_settings().boards]
        assert configs[0]["local_api_key"] == "test_first"
        assert configs[1]["cloud_key"] == "test_second"

    def test_patch_never_changes_a_boards_id(self, client):
        board_id = _primary_board_id(client)
        response = client.patch(f"/settings/board/{board_id}", json={"id": "other", "name": "Hall"})
        assert [(b["id"], b["name"]) for b in response.json()["boards"]] == [(board_id, "Hall")]

    def test_patch_404s_for_an_unknown_board(self, client):
        response = client.patch("/settings/board/nope", json={"board_color": "white"})
        assert response.status_code == 404

    def test_patch_400s_on_a_value_the_board_refuses(self, client):
        board_id = _primary_board_id(client)
        response = client.patch(f"/settings/board/{board_id}", json={"transition": "nonsense"})
        assert response.status_code == 400
        assert "Invalid transition" in response.json()["detail"]

    def test_patch_rejects_an_unknown_color(self, client):
        board_id = _primary_board_id(client)
        assert client.patch(f"/settings/board/{board_id}", json={"board_color": "red"}).status_code == 422
        assert client.get("/settings/board").json()["boards"][0]["board_color"] == "black"

    def test_delete_removes_the_board_and_returns_the_remaining_settings(self, client):
        added = client.post("/settings/board/add", json={"device_type": "note"}).json()
        board_id = added["boards"][1]["id"]
        response = client.delete(f"/settings/board/{board_id}")
        assert response.status_code == 200
        # CHANGED (conventions, bare bodies): the bare BoardSettings.
        assert [b["id"] for b in response.json()["boards"]] == [added["boards"][0]["id"]]

    def test_delete_400s_for_an_unknown_board(self, client):
        # A second board first: with only one board the "last board" guard
        # fires before the id is ever looked up.
        client.post("/settings/board/add", json={"device_type": "note"})
        response = client.delete("/settings/board/nope")
        assert response.status_code == 400
        assert response.json() == {"detail": "Board with ID 'nope' not found"}

    def test_delete_400s_on_the_last_remaining_board(self, client):
        response = client.delete(f"/settings/board/{_primary_board_id(client)}")
        assert response.status_code == 400
        assert response.json() == {"detail": "Cannot remove the last board. At least one board is required."}

    def test_delete_409s_when_a_fiestapanel_still_references_the_board(self, client):
        panel = client.post("/panels", json={"name": "Kitchen"})
        assert panel.status_code == 201, panel.text
        # Bare Panel since the panels slice (#1913) unwrapped its envelope.
        board_id = panel.json()["board_id"]
        response = client.delete(f"/settings/board/{board_id}")
        assert response.status_code == 409
        assert response.json() == {
            "detail": ("Board is in use by FiestaPanel 'Kitchen'. Delete the panel in Settings → FiestaPanel instead.")
        }


# ---------------------------------------------------------------------------
# Board pause
# ---------------------------------------------------------------------------


class TestBoardPause:
    def test_pause_returns_the_new_state_and_the_board_settings(self, client):
        board_id = _primary_board_id(client)
        response = client.post(f"/settings/board/{board_id}/pause", json={"paused": True})
        assert response.status_code == 200
        body = response.json()
        # CHANGED (conventions, bare bodies): "status" dropped, and the
        # generic "settings" key renamed to "board_settings" so the payload
        # names what it carries.
        assert body["board_id"] == board_id
        assert body["paused"] is True
        assert body["board_settings"]["boards"][0]["paused"] is True

    def test_pause_404s_for_an_unknown_board(self, client):
        response = client.post("/settings/board/nope/pause", json={"paused": True})
        assert response.status_code == 404
        assert response.json() == {"detail": "Board not found: nope"}

    def test_pause_without_the_paused_field_is_a_422(self, client):
        response = client.post(f"/settings/board/{_primary_board_id(client)}/pause", json={})
        # CHANGED (conventions, typed_body): FastAPI's 422 replaces the
        # hand-rolled 400 {"detail": "paused is required"}.
        assert response.status_code == 422

    def test_pause_refuses_a_non_boolean_paused_value(self, client):
        board_id = _primary_board_id(client)
        response = client.post(f"/settings/board/{board_id}/pause", json={"paused": "yes"})
        # CHANGED (conventions, StrictBool): FastAPI's 422 replaces the
        # hand-rolled 400 {"detail": "paused must be a boolean"}. The second
        # assertion is the point of the change: a plain `bool` field would
        # have coerced "yes" to True and paused the board at 200.
        assert response.status_code == 422
        assert client.get("/settings/board").json()["boards"][0]["paused"] is False

    @pytest.mark.parametrize("truthy", ["on", 1, "1", "true"])
    def test_pause_never_coerces_a_truthy_non_boolean(self, client, truthy):
        board_id = _primary_board_id(client)
        response = client.post(f"/settings/board/{board_id}/pause", json={"paused": truthy})
        assert response.status_code == 422, f"{truthy!r} was coerced to a boolean"
        assert client.get("/settings/board").json()["boards"][0]["paused"] is False


# ---------------------------------------------------------------------------
# Board detect-size / identify
# ---------------------------------------------------------------------------


class TestBoardDetectSize:
    def test_404s_for_an_unknown_board(self, client):
        response = client.post("/settings/board/nope/detect-size")
        assert response.status_code == 404
        assert response.json() == {"detail": "Board nope not found"}

    def test_400s_when_the_board_has_no_credentials(self, client):
        board_id = _primary_board_id(client)
        response = client.post(f"/settings/board/{board_id}/detect-size")
        assert response.status_code == 400
        assert response.json() == {"detail": f"Board {board_id} is not configured (missing credentials)"}

    def test_422s_when_the_board_returns_no_layout(self, client):
        board_id = _primary_board_id(client)
        board_client = Mock()
        board_client.read_current_message.return_value = None
        with patch("src.settings.routes._live_board_driver", return_value=board_client):
            response = client.post(f"/settings/board/{board_id}/detect-size")
        assert response.status_code == 422
        assert response.json() == {"detail": f"Board {board_id} returned no layout — board may be blank or unreachable"}

    def test_classifies_a_flagship_grid(self, client):
        board_id = _primary_board_id(client)
        board_client = Mock()
        board_client.read_current_message.return_value = [[0] * 22 for _ in range(6)]
        with patch("src.settings.routes._live_board_driver", return_value=board_client):
            response = client.post(f"/settings/board/{board_id}/detect-size")
        assert response.status_code == 200
        body = response.json()
        assert body["device_type"] == "flagship"
        assert body["rows"] == 6
        assert body["cols"] == 22


class TestBoardIdentify:
    def test_404s_for_an_unknown_board(self, client):
        response = client.post("/settings/board/nope/identify", json={"target": "tile"})
        assert response.status_code == 404
        assert response.json() == {"detail": "Board nope not found"}

    def test_400s_when_the_board_is_not_a_local_note_array(self, client):
        board_id = _primary_board_id(client)
        response = client.post(f"/settings/board/{board_id}/identify", json={"target": "tile"})
        assert response.status_code == 400
        assert response.json() == {"detail": "Identify is only available for note arrays in local API mode"}


# ---------------------------------------------------------------------------
# Display / location
# ---------------------------------------------------------------------------


class TestDisplay:
    def test_get_returns_the_four_display_preferences(self, client):
        assert client.get("/settings/display").json() == {
            "reduce_motion": False,
            "board_animations": "on",
            "site_animations": "on",
            "board_flap_speed": "standard",
        }

    def test_put_returns_the_saved_display_settings(self, client):
        response = client.put("/settings/display", json={"reduce_motion": True})
        assert response.status_code == 200
        # CHANGED (conventions, bare bodies): the bare DisplaySettings.
        assert response.json() == {
            "reduce_motion": True,
            "board_animations": "on",
            "site_animations": "on",
            "board_flap_speed": "standard",
        }


class TestLocation:
    def test_get_returns_null_coordinates_before_configuration(self, client):
        assert client.get("/settings/location").json() == {"latitude": None, "longitude": None}

    def test_put_returns_the_saved_coordinates(self, client):
        response = client.put("/settings/location", json={"latitude": 40.7128, "longitude": -74.006})
        assert response.status_code == 200
        # CHANGED (conventions, bare bodies): the bare LocationSettings.
        assert response.json() == {"latitude": 40.7128, "longitude": -74.006}

    def test_sun_times_report_not_configured_before_coordinates_are_set(self, client):
        assert client.get("/settings/location/sun-times").json() == {
            "sunrise": None,
            "sunset": None,
            "location_configured": False,
        }

    def test_sun_times_400_on_a_malformed_date(self, client):
        # The date is only parsed once a location exists; without one the
        # handler short-circuits to location_configured=False at 200.
        client.put("/settings/location", json={"latitude": 40.7128, "longitude": -74.006})
        response = client.get("/settings/location/sun-times?date=bogus")
        assert response.status_code == 400
        assert response.json() == {"detail": "Invalid date format. Use YYYY-MM-DD."}

    def test_sun_times_week_returns_seven_days_for_a_configured_location(self, client):
        client.put("/settings/location", json={"latitude": 40.7128, "longitude": -74.006})
        body = client.get("/settings/location/sun-times-week?week_start=2026-01-05").json()
        assert body["location_configured"] is True
        assert sorted(body["dates"]) == [
            "2026-01-05",
            "2026-01-06",
            "2026-01-07",
            "2026-01-08",
            "2026-01-09",
            "2026-01-10",
            "2026-01-11",
        ]
        assert set(body["dates"]["2026-01-05"]) == {"sunrise", "sunset"}

    def test_sun_times_week_reports_not_configured_with_an_empty_map(self, client):
        assert client.get("/settings/location/sun-times-week?week_start=2026-01-05").json() == {
            "location_configured": False,
            "dates": {},
        }

    def test_sun_times_week_400_on_a_malformed_start(self, client):
        client.put("/settings/location", json={"latitude": 40.7128, "longitude": -74.006})
        response = client.get("/settings/location/sun-times-week?week_start=bogus")
        assert response.status_code == 400
        assert response.json() == {"detail": "Invalid week_start format. Use YYYY-MM-DD."}


# ---------------------------------------------------------------------------
# Beta (gone in settings v6)
# ---------------------------------------------------------------------------


class TestBeta:
    def test_get_reads_the_plugin_flags(self, client):
        # CHANGED (settings v6): a deprecated alias (until v11) for the two
        # flags /settings/plugins now carries; it sends a Deprecation notice.
        # CHANGED (settings v7): output_plugins_enabled always reads true.
        response = client.get("/settings/beta")
        assert response.json() == {"settings": {"transition_plugins_enabled": False, "output_plugins_enabled": True}}
        assert response.headers["Deprecation"] == "true"

    def test_put_returns_the_settings(self, client):
        response = client.put("/settings/beta", json={"transition_plugins_enabled": True})
        assert response.status_code == 200
        assert response.json() == {"settings": {"transition_plugins_enabled": True, "output_plugins_enabled": True}}

    def test_put_ignores_the_retired_https_flag(self, client):
        response = client.put("/settings/beta", json={"https_enabled": True})
        assert response.status_code == 200
        assert response.json() == {"settings": {"transition_plugins_enabled": False, "output_plugins_enabled": True}}


# ---------------------------------------------------------------------------
# Plugin settings
# ---------------------------------------------------------------------------


class TestPluginSettings:
    def test_get_returns_the_plugin_settings(self, client):
        # CHANGED (conventions, bare bodies): the bare PluginSettings, was
        # {"settings": {...}}.
        # CHANGED (settings v6): carries the two flags /settings/beta had.
        # CHANGED (settings v7): output_plugins_enabled is deprecated and
        # always true — display plugins need no opt-in.
        assert client.get("/settings/plugins").json() == {
            "auto_update": True,
            "transition_plugins_enabled": False,
            "output_plugins_enabled": True,
        }

    def test_put_returns_the_saved_plugin_settings(self, client):
        response = client.put("/settings/plugins", json={"auto_update": False})
        assert response.status_code == 200
        # CHANGED (conventions, bare bodies): the bare PluginSettings.
        assert response.json() == {
            "auto_update": False,
            "transition_plugins_enabled": False,
            "output_plugins_enabled": True,
        }
        assert client.get("/settings/plugins").json() == {
            "auto_update": False,
            "transition_plugins_enabled": False,
            "output_plugins_enabled": True,
        }

    def test_put_refuses_a_non_boolean_auto_update(self, client):
        response = client.put("/settings/plugins", json={"auto_update": "yes"})
        # CHANGED (conventions, StrictBool): was a 200 that reached
        # bool("yes") -> True and silently enabled background plugin updates.
        assert response.status_code == 422
        assert client.get("/settings/plugins").json()["auto_update"] is True

    def test_put_toggles_a_plugin_flag(self, client):
        # CHANGED (settings v7): toggles transition_plugins_enabled; the
        # output flag it used to toggle is deprecated and ignored.
        response = client.put("/settings/plugins", json={"transition_plugins_enabled": True})
        assert response.status_code == 200
        assert response.json() == {
            "auto_update": True,
            "transition_plugins_enabled": True,
            "output_plugins_enabled": True,
        }


# ---------------------------------------------------------------------------
# Silence schedule
# ---------------------------------------------------------------------------


class TestSilenceSchedule:
    BASE = {"enabled": True, "start_time": "04:00+00:00", "end_time": "05:00+00:00"}

    def test_put_persists_the_install_wide_schedule_and_returns_it(self, client):
        response = client.put("/settings/silence-schedule", json=self.BASE)
        assert response.status_code == 200
        body = response.json()
        # CHANGED (conventions, bare bodies): "status" dropped; the resolved
        # config and the layer it was written to are the payload.
        assert body["board_id"] is None
        assert body["config"]["enabled"] is True
        assert body["config"]["start_time"] == "04:00+00:00"
        assert body["config"]["end_time"] == "05:00+00:00"
        assert body["config"]["mode"] == "freeze"
        assert body["config"]["indicator_text"] == "SNOOZING"
        assert body["config"]["indicator_position"] == "center"
        assert body["config"]["page_id"] is None

    def test_put_400s_when_mode_is_page_without_a_page_id(self, client):
        response = client.put("/settings/silence-schedule", json={**self.BASE, "mode": "page"})
        assert response.status_code == 400
        assert response.json() == {"detail": "page_id is required when mode is 'page'"}

    def test_put_404s_for_an_unknown_board(self, client):
        response = client.put("/settings/silence-schedule", json={**self.BASE, "board_id": "nope"})
        assert response.status_code == 404
        assert response.json() == {"detail": "Board not found: nope"}

    def test_put_normalises_the_indicator_text_to_uppercase(self, client):
        body = client.put(
            "/settings/silence-schedule",
            json={**self.BASE, "mode": "indicator", "indicator_text": "  back soon  "},
        ).json()
        assert body["config"]["indicator_text"] == "BACK SOON"
        assert body["config"]["mode"] == "indicator"

    def test_put_falls_back_to_center_for_an_unknown_indicator_position(self, client):
        body = client.put(
            "/settings/silence-schedule",
            json={**self.BASE, "indicator_position": "sideways"},
        ).json()
        assert body["config"]["indicator_position"] == "center"


# ---------------------------------------------------------------------------
# HDMI kiosk
# ---------------------------------------------------------------------------


class TestHdmiKiosk:
    def test_get_reports_unsupported_off_a_fiestapi_install(self, client):
        with patch("src.system.update_service._fiestaboard_profile", return_value="docker"):
            body = client.get("/settings/hdmi-kiosk").json()
        # CHANGED (conventions): "enabled" is now always present, null when
        # the platform cannot report one, rather than absent in this branch.
        assert body == {"supported": False, "status": "unsupported", "enabled": None}

    def test_get_passes_through_the_sidecar_status(self, client):
        sidecar = Mock(status_code=200)
        sidecar.json.return_value = {"status": "enabled", "enabled": True}
        with (
            patch("src.system.update_service._fiestaboard_profile", return_value="pi"),
            patch("src.system.update_service._updater_probe", return_value=True),
            patch("src.settings.routes.requests.get", return_value=sidecar),
        ):
            body = client.get("/settings/hdmi-kiosk").json()
        assert body == {"supported": True, "status": "enabled", "enabled": True}

    def test_post_400s_off_a_fiestapi_install(self, client):
        with patch("src.system.update_service._fiestaboard_profile", return_value="docker"):
            response = client.post("/settings/hdmi-kiosk", json={"enabled": True})
        assert response.status_code == 400
        assert response.json() == {
            "detail": "HDMI kiosk controls are only available on FiestaPi installs with the updater sidecar"
        }

    def test_post_without_enabled_is_rejected(self, client):
        response = client.post("/settings/hdmi-kiosk", json={})
        # CHANGED (conventions, typed_body): FastAPI's 422 replaces the
        # hand-rolled 400 {"detail": "enabled (boolean) is required"}.
        assert response.status_code == 422

    def test_post_refuses_a_non_boolean_enabled_value(self, client):
        response = client.post("/settings/hdmi-kiosk", json={"enabled": "yes"})
        # CHANGED (conventions, StrictBool): "yes" must not become True and
        # install a kiosk. 422 replaces the hand-rolled 400.
        assert response.status_code == 422

    def test_post_409s_when_the_sidecar_predates_the_hdmi_verbs(self, client):
        with (
            patch("src.system.update_service._fiestaboard_profile", return_value="pi"),
            patch("src.system.update_service._updater_probe", return_value=True),
            patch("src.system.update_service._updater_token", return_value="tok"),
            patch("src.settings.routes.requests.post", return_value=Mock(status_code=404)),
        ):
            response = client.post("/settings/hdmi-kiosk", json={"enabled": True})
        assert response.status_code == 409
        assert response.json() == {
            "detail": (
                "The updater sidecar on this Pi is too old for HDMI controls — "
                "reboot the Pi to update it, then try again"
            )
        }

    def test_post_returns_the_queued_action_when_the_sidecar_accepts(self, client):
        accepted = Mock(status_code=202)
        accepted.json.side_effect = ValueError("no body")
        with (
            patch("src.system.update_service._fiestaboard_profile", return_value="pi"),
            patch("src.system.update_service._updater_probe", return_value=True),
            patch("src.system.update_service._updater_token", return_value="tok"),
            patch("src.settings.routes.requests.post", return_value=accepted),
        ):
            response = client.post("/settings/hdmi-kiosk", json={"enabled": True})
        assert response.status_code == 200
        assert response.json() == {"status": "queued", "action": "hdmi_enable"}


# ---------------------------------------------------------------------------
# GET /settings/all — the aggregate the settings page loads
# ---------------------------------------------------------------------------


class TestAllSettings:
    def test_aggregates_every_block_the_settings_page_reads(self, client):
        body = client.get("/settings/all").json()
        assert set(body) == {
            "general",
            "silence_schedule",
            "polling",
            "transitions",
            "output",
            "board",
            "mqtt",
            "display",
            "location",
            # CHANGED (settings v6): "beta" dropped; its flags are in "plugins".
            "plugins",
            # Added when #1950 (schedule hold-on-re-enable) was ported onto
            # this trunk: the settings page reads `schedule.defer_on_reenable`
            # from the aggregate rather than issuing a second request.
            "schedule",
            "status",
        }
        assert body["polling"]["interval_seconds"] == 15
        assert body["output"]["target"] == "board"
        assert body["transitions"]["available_strategies"] == [
            "column",
            "reverse-column",
            "edges-to-center",
            "row",
            "diagonal",
            "random",
        ]
        assert body["mqtt"]["password"] == ""
        assert body["display"]["board_flap_speed"] == "standard"
        assert body["location"] == {"latitude": None, "longitude": None}
        # CHANGED (settings v7): output_plugins_enabled is deprecated, always true.
        assert body["plugins"] == {
            "auto_update": True,
            "transition_plugins_enabled": False,
            "output_plugins_enabled": True,
        }
        assert body["status"] == {"running": False}
        assert body["silence_schedule"]["config"]["mode"] == "freeze"

    def test_reflects_a_write_made_through_a_sibling_endpoint(self, client):
        client.put("/settings/output", json={"target": "both"})
        assert client.get("/settings/all").json()["output"]["target"] == "both"


@pytest.mark.parametrize("board_scoped", [False, True])
@pytest.mark.parametrize("enabled", [False, True])
@pytest.mark.parametrize("field", ["start_time", "end_time"])
@pytest.mark.parametrize("invalid", ["not-a-time", "25:99+00:00", "", "12:00+99:99", "12:00+00:60", "12:00", "12:00Z"])
def test_silence_rejects_invalid_times_without_writing(client, board_scoped, enabled, field, invalid):
    from src.config_manager import get_config_manager

    payload = {"enabled": True, "start_time": "04:00+00:00", "end_time": "05:00+00:00"}
    if board_scoped:
        payload["board_id"] = _primary_board_id(client)
    assert client.put("/settings/silence-schedule", json=payload).status_code == 200
    manager = get_config_manager()
    before = manager.get_all()

    response = client.put("/settings/silence-schedule", json={**payload, "enabled": enabled, field: invalid})

    assert response.status_code == 422, response.text
    assert any(error["loc"] == ["body", field] for error in response.json()["detail"])
    assert manager.get_all() == before


@pytest.mark.parametrize("start,end", [("00:00+00:00", "23:59+00:00"), ("20:00-08:00", "14:30+05:30")])
def test_silence_preserves_valid_offset_times(client, start, end):
    response = client.put(
        "/settings/silence-schedule",
        json={
            "enabled": False,
            "start_time": start,
            "end_time": end,
        },
    )
    assert response.status_code == 200
    assert response.json()["config"]["start_time"] == start
    assert response.json()["config"]["end_time"] == end
