"""Extended tests for api_server.py to boost coverage on remaining untested endpoints.

Covers: MQTT settings, Bay Wheels stations, Muni stops, traffic geocode/validate,
plugin data/updates/install, collection error paths, generic-data test-fetch,
and deprecated compat endpoints.
"""

from pathlib import Path
from unittest.mock import Mock, patch

import pytest
from fastapi.testclient import TestClient

from src.api_server import app


@pytest.fixture
def client():
    return TestClient(app)


# ---------------------------------------------------------------------------
# MQTT Settings (lines 600-621)
# ---------------------------------------------------------------------------


class TestMQTTSettings:
    def test_get_mqtt_settings(self, client):
        mock_settings = Mock()
        mock_settings.to_dict.return_value = {
            "enabled": False,
            "broker_host": "",
            "broker_port": 1883,
            "username": "",
            "password": "****",
        }
        mock_svc = Mock()
        mock_svc.get_mqtt_settings.return_value = mock_settings
        with patch("src.api_server.get_settings_service", return_value=mock_svc):
            resp = client.get("/settings/mqtt")
        assert resp.status_code == 200
        assert "enabled" in resp.json()

    def test_put_mqtt_settings(self, client):
        mock_settings = Mock()
        # The full MQTTSettings.to_dict payload: PUT /settings/mqtt
        # validates its response against MqttSettingsResponse since the
        # conventions pass, and this stub carried only two of six fields.
        mock_settings.to_dict.return_value = {
            "enabled": True,
            "broker_host": "mqtt.example.com",
            "broker_port": 1883,
            "username": "",
            "password": "",
            "external_url": "",
        }
        mock_svc = Mock()
        mock_svc.set_mqtt_settings.return_value = mock_settings
        with (
            patch("src.settings.service.get_settings_service", return_value=mock_svc),
            patch("src.api_server._apply_mqtt_config") as mock_apply,
        ):
            resp = client.put("/settings/mqtt", json={"enabled": True, "broker_host": "mqtt.example.com"})
        assert resp.status_code == 200
        mock_apply.assert_called_once()


# ---------------------------------------------------------------------------
# _apply_mqtt_config (lines 551-597)
# ---------------------------------------------------------------------------


class TestApplyMQTTConfig:
    def test_apply_disabled(self):
        from src.api_server import _apply_mqtt_config

        cfg = Mock(enabled=False)
        with patch("src.mqtt.get_mqtt_client", return_value=None), patch("src.mqtt.set_mqtt_client_instance"):
            _apply_mqtt_config(cfg)

    def test_apply_stops_old_client(self):
        from src.api_server import _apply_mqtt_config

        cfg = Mock(enabled=False)
        old_client = Mock()
        with patch("src.mqtt.get_mqtt_client", return_value=old_client), patch("src.mqtt.set_mqtt_client_instance"):
            _apply_mqtt_config(cfg)
        old_client.stop.assert_called_once()

    def test_apply_enabled_invalid_config(self):
        from src.api_server import _apply_mqtt_config

        cfg = Mock(
            enabled=True, broker_host="mqtt.example.com", broker_port=1883, username="", password="", external_url=""
        )
        mock_mqtt_config = Mock()
        mock_mqtt_config.validate.return_value = ["host is invalid"]
        with (
            patch("src.mqtt.get_mqtt_client", return_value=None),
            patch("src.mqtt.set_mqtt_client_instance"),
            patch("src.mqtt.config.MQTTConfig", return_value=mock_mqtt_config),
        ):
            _apply_mqtt_config(cfg)

    def test_apply_enabled_valid_config(self):
        from src.api_server import _apply_mqtt_config

        cfg = Mock(
            enabled=True,
            broker_host="mqtt.example.com",
            broker_port=1883,
            username=None,
            password=None,
            external_url=None,
        )
        mock_mqtt_config = Mock()
        mock_mqtt_config.validate.return_value = []
        mock_client = Mock()
        with (
            patch("src.mqtt.get_mqtt_client", return_value=None),
            patch("src.mqtt.set_mqtt_client_instance") as mock_set,
            patch("src.mqtt.config.MQTTConfig", return_value=mock_mqtt_config),
            patch("src.mqtt.MQTTClient", return_value=mock_client),
            patch("src.mqtt.state.StatePublisher", return_value=Mock()),
            patch("src.mqtt.commands.CommandHandler", return_value=Mock()),
        ):
            _apply_mqtt_config(cfg)
        mock_client.start.assert_called_once()
        mock_set.assert_called()


# ---------------------------------------------------------------------------
# Plugin Data (lines 4653-4696)
# ---------------------------------------------------------------------------


class TestPluginData:
    """GET /v1/plugins/{id}/data — the successor of the retired GET /plugins/{id}/data (#1941)."""

    @staticmethod
    def _registry(result):
        registry = Mock()
        registry.get_plugin.return_value = Mock()
        registry.fetch_plugin_data.return_value = result
        return registry

    def test_get_plugin_data_success(self, client):
        mock_result = Mock(
            available=True,
            data={"key": "val"},
            formatted_lines=["line1", "line2"],
            error=None,
        )
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=self._registry(mock_result)),
        ):
            resp = client.get("/v1/plugins/test_plugin/data")
        assert resp.status_code == 200
        body = resp.json()
        assert body["available"] is True
        assert body["data"] == {"key": "val"}
        assert body["lines"] == ["line1", "line2"]
        assert body["text"] == "line1\nline2"

    def test_get_plugin_data_not_available_is_reported_not_refused(self, client):
        mock_result = Mock(available=False, data=None, formatted_lines=[], error="auth failed")
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=self._registry(mock_result)),
        ):
            resp = client.get("/v1/plugins/test_plugin/data")
        assert resp.status_code == 200
        body = resp.json()
        assert body["available"] is False
        assert body["error"] == "auth failed"

    def test_get_plugin_data_not_found(self, client):
        mock_registry = Mock()
        mock_registry.get_plugin.return_value = None
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=mock_registry),
        ):
            resp = client.get("/v1/plugins/nonexistent/data")
        assert resp.status_code == 404

    def test_get_plugin_data_system_unavailable(self, client):
        with patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", False):
            resp = client.get("/v1/plugins/test_plugin/data")
        assert resp.status_code == 503


# ---------------------------------------------------------------------------
# Plugin Updates/Install (lines 4823-4949)
# ---------------------------------------------------------------------------


class TestPluginManagement:
    def test_trigger_update_check(self, client):
        mock_registry = Mock()
        mock_registry.check_for_updates.return_value = {"plugin_a": True, "plugin_b": False}
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=mock_registry),
        ):
            resp = client.post("/plugins/updates/check")
        assert resp.status_code == 200
        assert resp.json()["checked"] == 2
        assert "plugin_a" in resp.json()["updates_available"]

    def test_trigger_update_check_unavailable(self, client):
        with patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", False):
            resp = client.post("/plugins/updates/check")
        assert resp.status_code == 503

    def test_update_plugin_success(self, client):
        mock_source = Mock(
            source_type="external", local_path="/fake/path", repository_url="https://example.com/repo.git"
        )
        mock_registry = Mock()
        mock_registry.get_plugin_source.return_value = mock_source
        mock_registry.reload_plugin.return_value = Mock()
        mock_registry._update_status = {"test_plugin": True}

        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=mock_registry),
            patch("pathlib.Path.is_dir", return_value=True),
            patch("src.plugins.sources.get_external_plugins_dir", return_value=Path("/fake")),
            patch("src.plugins.sources.clone_or_update_repo", return_value=(True, None)),
        ):
            resp = client.post("/plugins/test_plugin/update")
        assert resp.status_code == 200

    def test_update_plugin_not_found(self, client):
        mock_registry = Mock()
        mock_registry.get_plugin_source.return_value = None
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=mock_registry),
        ):
            resp = client.post("/plugins/nonexistent/update")
        assert resp.status_code == 404

    def test_update_builtin_plugin(self, client):
        mock_source = Mock(source_type="builtin")
        mock_registry = Mock()
        mock_registry.get_plugin_source.return_value = mock_source
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=mock_registry),
        ):
            resp = client.post("/plugins/weather/update")
        assert resp.status_code == 400

    def test_update_plugin_no_url_required(self, client):
        """Endpoint passes empty URL to clone_or_update_repo (URL not needed for update path)."""
        # source has no repository_url (as happens for disk-loaded external plugins)
        mock_source = Mock(source_type="external", local_path="/fake/path", repository_url="")
        mock_registry = Mock()
        mock_registry.get_plugin_source.return_value = mock_source
        mock_registry.reload_plugin.return_value = Mock()
        mock_registry._update_status = {}

        captured_url = []

        def capture_clone(url, *args, **kwargs):
            captured_url.append(url)
            return (True, "")

        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=mock_registry),
            patch("pathlib.Path.is_dir", return_value=True),
            patch("src.plugins.sources.get_external_plugins_dir", return_value=Path("/fake")),
            patch("src.plugins.sources.clone_or_update_repo", side_effect=capture_clone),
        ):
            resp = client.post("/plugins/test_plugin/update")
        assert resp.status_code == 200
        # The endpoint must pass "" not source.repository_url
        assert captured_url == [""]

    def test_apply_all_updates_success(self, client):
        """Bulk update applies all pending updates and returns results."""
        mock_source = Mock(source_type="external", local_path="/fake/path")
        mock_registry = Mock()
        mock_registry.get_update_status.return_value = {"plugin_a": True, "plugin_b": False}
        mock_registry.get_plugin_source.return_value = mock_source
        mock_registry.reload_plugin.return_value = Mock()
        mock_registry._update_status = {"plugin_a": True}

        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=mock_registry),
            patch("pathlib.Path.is_dir", return_value=True),
            patch("src.plugins.sources.get_external_plugins_dir", return_value=Path("/fake")),
            patch("src.plugins.sources.clone_or_update_repo", return_value=(True, "")),
        ):
            resp = client.post("/plugins/updates/apply")
        assert resp.status_code == 200
        data = resp.json()
        assert "plugin_a" in data["updated"]
        assert data["failed"] == {}

    def test_apply_all_updates_no_updates(self, client):
        """Returns 200 with empty lists when nothing needs updating."""
        mock_registry = Mock()
        mock_registry.get_update_status.return_value = {}
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=mock_registry),
        ):
            resp = client.post("/plugins/updates/apply")
        assert resp.status_code == 200
        assert resp.json()["updated"] == []
        assert resp.json()["failed"] == {}

    def test_apply_all_updates_partial_failure(self, client):
        """Partial failures are reported in 'failed' dict while successes are in 'updated'."""
        mock_source_ok = Mock(source_type="external", local_path="/fake/ok")
        mock_source_fail = Mock(source_type="external", local_path="/fake/fail")

        def get_source(pid):
            return mock_source_ok if pid == "good_plugin" else mock_source_fail

        mock_registry = Mock()
        mock_registry.get_update_status.return_value = {"good_plugin": True, "bad_plugin": True}
        mock_registry.get_plugin_source.side_effect = get_source
        mock_registry.reload_plugin.return_value = Mock()
        mock_registry._update_status = {"good_plugin": True, "bad_plugin": True}

        def fake_clone(url, plugin_id, *args, **kwargs):
            if plugin_id == "bad_plugin":
                return (False, "git fetch error")
            return (True, "")

        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=mock_registry),
            patch("pathlib.Path.is_dir", return_value=True),
            patch("src.plugins.sources.get_external_plugins_dir", return_value=Path("/fake")),
            patch("src.plugins.sources.clone_or_update_repo", side_effect=fake_clone),
        ):
            resp = client.post("/plugins/updates/apply")
        assert resp.status_code == 200
        data = resp.json()
        assert "good_plugin" in data["updated"]
        assert "bad_plugin" in data["failed"]

    def test_apply_all_updates_unavailable(self, client):
        with patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", False):
            resp = client.post("/plugins/updates/apply")
        assert resp.status_code == 503

    def test_install_plugin_success(self, client):
        mock_registry = Mock()
        mock_registry.install_from_git.return_value = []
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=mock_registry),
            patch("src.plugins.sources.repo_name_from_url", return_value="fiestaboard-plugin-test"),
            patch("src.plugins.sources.plugin_id_from_repo_name", return_value="test"),
        ):
            resp = client.post(
                "/plugins/install", json={"repository": "https://github.com/example/fiestaboard-plugin-test"}
            )
        assert resp.status_code == 201

    def test_install_plugin_errors(self, client):
        mock_registry = Mock()
        mock_registry.install_from_git.return_value = ["Clone failed"]
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=mock_registry),
        ):
            resp = client.post("/plugins/install", json={"repository": "https://github.com/example/repo"})
        assert resp.status_code == 400

    def test_install_plugin_unavailable(self, client):
        with patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", False):
            resp = client.post("/plugins/install", json={"repository": "https://github.com/example/repo"})
        assert resp.status_code == 503

    def test_install_plugin_arbitrary_branch_accepted(self, client):
        mock_registry = Mock()
        mock_registry.install_from_git.return_value = []
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=mock_registry),
            patch("src.plugins.sources.repo_name_from_url", return_value="repo"),
            patch("src.plugins.sources.plugin_id_from_repo_name", return_value="repo"),
        ):
            resp = client.post(
                "/plugins/install",
                json={
                    "repository": "https://github.com/example/repo",
                    "branch": "release/2.0",
                },
            )
        assert resp.status_code == 201

    def test_install_plugin_invalid_branch_rejected(self, client):
        with patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True):
            resp = client.post(
                "/plugins/install",
                json={
                    "repository": "https://github.com/example/repo",
                    "branch": "-bad-branch",
                },
            )
        assert resp.status_code == 400

    def test_install_plugin_error_detail_in_response(self, client):
        mock_registry = Mock()
        mock_registry.install_from_git.return_value = ["fatal: repository not found"]
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=mock_registry),
        ):
            resp = client.post("/plugins/install", json={"repository": "https://github.com/example/repo"})
        assert resp.status_code == 400
        assert "repository not found" in resp.json()["detail"]

    def test_uninstall_deletes_base_plugin_config(self, client):
        """Regression for #937: uninstalling a base plugin must purge its persisted
        config so the v2→v3 auto-migration does not treat it as orphaned on the
        next boot and silently re-install it."""
        mock_registry = Mock()
        mock_registry.list_plugins.return_value = [
            {"id": "muni", "base_plugin_id": "muni", "instance_label": None},
        ]
        mock_registry.uninstall_external_plugin.return_value = []
        mock_cm = Mock()
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=mock_registry),
            patch("src.plugins.routes.get_config_manager", return_value=mock_cm),
        ):
            resp = client.delete("/plugins/muni/uninstall")
        assert resp.status_code == 200
        mock_cm.delete_plugin_config.assert_any_call("muni")

    def test_uninstall_deletes_base_and_instance_configs(self, client):
        """When the uninstalled plugin has named instances, the endpoint must
        delete each instance's persisted config AND the base plugin's persisted
        config (the missing base-id delete is the root cause of #937)."""
        mock_registry = Mock()
        mock_registry.list_plugins.return_value = [
            {"id": "weather:sf", "base_plugin_id": "weather", "instance_label": "sf"},
            {"id": "weather:nyc", "base_plugin_id": "weather", "instance_label": "nyc"},
            {"id": "weather", "base_plugin_id": "weather", "instance_label": None},
        ]
        mock_registry.uninstall_external_plugin.return_value = []
        mock_cm = Mock()
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=mock_registry),
            patch("src.plugins.routes.get_config_manager", return_value=mock_cm),
        ):
            resp = client.delete("/plugins/weather/uninstall")
        assert resp.status_code == 200
        called_keys = {call.args[0] for call in mock_cm.delete_plugin_config.call_args_list}
        assert called_keys == {"weather:sf", "weather:nyc", "weather"}

    def test_uninstall_failure_preserves_config(self, client):
        """If the registry refuses the uninstall, the persisted config must NOT
        be deleted — otherwise we could lose user settings on a transient
        failure.

        The refusal used to be spelled "Plugin not found: muni", which is the
        one case that is no longer a 400 (review finding 6). A built-in refusal
        is the honest 400 here: the plugin exists, removing it is against a
        rule.
        """
        mock_registry = Mock()
        mock_registry.list_plugins.return_value = [
            {"id": "muni", "base_plugin_id": "muni", "instance_label": None},
        ]
        mock_registry.uninstall_external_plugin.return_value = ["Cannot uninstall a built-in plugin"]
        mock_cm = Mock()
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=mock_registry),
            patch("src.plugins.routes.get_config_manager", return_value=mock_cm),
        ):
            resp = client.delete("/plugins/muni/uninstall")
        assert resp.status_code == 400
        mock_cm.delete_plugin_config.assert_not_called()

    def test_uninstalling_a_plugin_with_no_source_is_404_and_preserves_config(self, client):
        """DELIBERATE CONTRACT CHANGE (review finding 6): the missing case was
        a 400 with the literal text "Plugin not found"; the route's declared
        404 was unreachable."""
        mock_registry = Mock()
        mock_registry.get_plugin_source.return_value = None
        mock_cm = Mock()
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_plugin_registry", return_value=mock_registry),
            patch("src.plugins.routes.get_config_manager", return_value=mock_cm),
        ):
            resp = client.delete("/plugins/ghost/uninstall")
        assert resp.status_code == 404
        assert resp.json()["detail"] == "Plugin not found: ghost"
        mock_registry.uninstall_external_plugin.assert_not_called()
        mock_cm.delete_plugin_config.assert_not_called()


# ---------------------------------------------------------------------------
# Generic Data Test Fetch (lines 4985-5055)
# ---------------------------------------------------------------------------


class TestGenericDataTestFetch:
    # Public IP returned by the mocked DNS resolver (93.184.216.34 = example.com)
    _PUBLIC_ADDR_INFO = [(None, None, None, None, ("93.184.216.34", 443))]

    def test_fetch_json_success(self, client):
        mock_resp = Mock()
        mock_resp.raise_for_status.return_value = None
        mock_resp.content = b'{"key": "value"}'
        mock_resp.json.return_value = {"key": "value"}
        mock_cm = Mock()
        mock_cm.get_general.return_value = {"timezone": "UTC"}
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_config_manager", return_value=mock_cm),
            patch("src.plugin_support.routes._get_generic_data_allowed_hosts", return_value=["example.com"]),
            patch("socket.getaddrinfo", return_value=self._PUBLIC_ADDR_INFO),
            patch("requests.request", return_value=mock_resp),
        ):
            resp = client.post(
                "/generic-data/test-fetch", json={"url": "https://api.example.com/data", "format": "json"}
            )
        assert resp.status_code == 200
        assert resp.json()["ok"] is True

    def test_fetch_no_url(self, client):
        mock_cm = Mock()
        mock_cm.get_general.return_value = {}
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_config_manager", return_value=mock_cm),
        ):
            resp = client.post("/generic-data/test-fetch", json={"url": ""})
        assert resp.status_code == 400

    def test_fetch_invalid_url(self, client):
        mock_cm = Mock()
        mock_cm.get_general.return_value = {}
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_config_manager", return_value=mock_cm),
        ):
            resp = client.post("/generic-data/test-fetch", json={"url": "ftp://bad"})
        assert resp.status_code == 400

    def test_fetch_timeout(self, client):
        import requests as req

        mock_cm = Mock()
        mock_cm.get_general.return_value = {}
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_config_manager", return_value=mock_cm),
            patch("src.plugin_support.routes._get_generic_data_allowed_hosts", return_value=["example.com"]),
            patch("socket.getaddrinfo", return_value=self._PUBLIC_ADDR_INFO),
            patch("requests.request", side_effect=req.exceptions.Timeout("timeout")),
        ):
            resp = client.post("/generic-data/test-fetch", json={"url": "https://api.example.com/slow"})
        assert resp.status_code == 504

    def test_fetch_connection_error(self, client):
        import requests as req

        mock_cm = Mock()
        mock_cm.get_general.return_value = {}
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_config_manager", return_value=mock_cm),
            patch("src.plugin_support.routes._get_generic_data_allowed_hosts", return_value=["example.com"]),
            patch("socket.getaddrinfo", return_value=self._PUBLIC_ADDR_INFO),
            patch("requests.request", side_effect=req.exceptions.ConnectionError("conn")),
        ):
            resp = client.post("/generic-data/test-fetch", json={"url": "https://api.example.com/bad"})
        assert resp.status_code == 502

    def test_fetch_too_large(self, client):
        mock_resp = Mock()
        mock_resp.raise_for_status.return_value = None
        mock_resp.content = b"x" * (1_048_577)
        mock_cm = Mock()
        mock_cm.get_general.return_value = {}
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_config_manager", return_value=mock_cm),
            patch("socket.getaddrinfo", return_value=self._PUBLIC_ADDR_INFO),
            patch("requests.request", return_value=mock_resp),
        ):
            resp = client.post("/generic-data/test-fetch", json={"url": "https://api.example.com/big"})
        assert resp.status_code == 400

    def test_fetch_with_headers_and_post(self, client):
        mock_resp = Mock()
        mock_resp.raise_for_status.return_value = None
        mock_resp.content = b'{"ok": true}'
        mock_resp.json.return_value = {"ok": True}
        mock_cm = Mock()
        mock_cm.get_general.return_value = {}
        with (
            patch("src.plugins.routes.PLUGIN_SYSTEM_AVAILABLE", True),
            patch("src.plugins.routes.get_config_manager", return_value=mock_cm),
            patch("src.plugin_support.routes._get_generic_data_allowed_hosts", return_value=["example.com"]),
            patch("socket.getaddrinfo", return_value=self._PUBLIC_ADDR_INFO),
            patch("requests.request", return_value=mock_resp),
        ):
            resp = client.post(
                "/generic-data/test-fetch",
                json={
                    "url": "https://api.example.com/data",
                    "method": "POST",
                    "body": '{"q": "test"}',
                    "headers": [{"name": "Authorization", "value": "Bearer test_token"}],
                },
            )
        assert resp.status_code == 200


# ---------------------------------------------------------------------------
# Collection error paths (lines 3906-3940)
# ---------------------------------------------------------------------------


class TestCollectionErrors:
    """Patch targets live on ``src.collections.routes`` (Phase 2 slice 1).

    The collections router used to re-import its collaborators from
    ``src.api_server`` at call time purely so these patches kept working. That
    seam is gone: the router binds ``get_collection_service`` /
    ``get_page_service`` at import time from their canonical modules, so a stub
    goes where the router looks the name up.
    """

    def test_create_collection_value_error(self, client):
        mock_cs = Mock()
        mock_cs.create_collection.side_effect = ValueError("Duplicate name")
        mock_ps = Mock()
        mock_ps.get_page.return_value = Mock()
        with (
            patch("src.collections.routes.get_collection_service", return_value=mock_cs),
            patch("src.collections.routes.get_page_service", return_value=mock_ps),
        ):
            resp = client.post("/v1/collections", json={"name": "Test", "page_ids": ["p1"]})
        assert resp.status_code == 400
        assert "Duplicate" in resp.json()["detail"]

    def test_update_collection_value_error(self, client):
        mock_cs = Mock()
        mock_cs.update_collection.side_effect = ValueError("Invalid")
        mock_ps = Mock()
        mock_ps.get_page.return_value = Mock()
        with (
            patch("src.collections.routes.get_collection_service", return_value=mock_cs),
            patch("src.collections.routes.get_page_service", return_value=mock_ps),
        ):
            resp = client.put("/v1/collections/c1", json={"name": "Updated", "page_ids": ["p1"]})
        assert resp.status_code == 400


# ---------------------------------------------------------------------------
# Home Assistant entities (lines 4243-4280)
# ---------------------------------------------------------------------------


class TestHomeAssistant:
    def test_get_entities_success(self, client):
        mock_ha = Mock()
        mock_ha.base_url = "http://ha.local:8123"
        mock_ha.headers = {"Authorization": "Bearer test"}
        mock_ha.timeout = 10
        mock_resp = Mock()
        mock_resp.raise_for_status.return_value = None
        mock_resp.json.return_value = [
            {"entity_id": "sensor.temp", "state": "72", "attributes": {"friendly_name": "Temperature"}},
        ]
        with (
            patch("src.utils.home_assistant.get_home_assistant_source", return_value=mock_ha),
            patch("requests.get", return_value=mock_resp),
        ):
            resp = client.get("/home-assistant/entities")
        assert resp.status_code == 200
        assert len(resp.json()["entities"]) == 1

    def test_get_entities_not_configured(self, client):
        with patch("src.utils.home_assistant.get_home_assistant_source", return_value=None):
            resp = client.get("/home-assistant/entities")
        assert resp.status_code == 503

    def test_get_entities_error(self, client):
        mock_ha = Mock()
        mock_ha.base_url = "http://ha.local:8123"
        mock_ha.headers = {}
        mock_ha.timeout = 10
        with (
            patch("src.utils.home_assistant.get_home_assistant_source", return_value=mock_ha),
            patch("requests.get", side_effect=Exception("Connection refused")),
        ):
            resp = client.get("/home-assistant/entities")
        assert resp.status_code == 503
