"""A scan's last-resort network hint: the address already in the device picker.

#2339: the Pixoo's Device address held its LAN address, yet "Find my Pixoo"
searched only FiestaBoard's container network (``172.18.0.0/24``): the page
was opened at a hostname (no browser hint) and core could not use the client
address either (a browser on the Docker host itself arrives as the bridge
gateway). The address typed into the picker that the scan fills names the
device's network better than nothing does, so core hands it on — after the
browser's hint and the client's address, and only when it is a private IPv4
address, like every other hint.
"""

from __future__ import annotations

import ipaddress
import json
import shutil
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import pytest
from fastapi.testclient import TestClient

from src.outputs import client_hint
from src.outputs.actions import _checked_input, device_address_hint
from src.outputs.hooks import HINT_HOST, OutputActionSpec
from src.plugins.loader import PluginLoader

_FIND = OutputActionSpec(
    id="find_pixoo",
    label="Find my Pixoo",
    input_schema={"type": "object", "properties": {"subnet": {"type": "string"}, HINT_HOST: {"type": "string"}}},
)
_DISCOVER = OutputActionSpec(id="discover", label="Scan")

_PICKER_SCHEMA = {
    "type": "object",
    "properties": {
        "host": {
            "type": "string",
            "ui:widget": "device-picker",
            "ui:options": {"action": "find_pixoo", "value_key": "host"},
        },
        "other": {"type": "string"},
    },
}


def _definition(schema=_PICKER_SCHEMA):
    return SimpleNamespace(settings_schema=schema)


def _board(**config):
    return {"output": "divoom_pixoo", "output_config": config}


# --- which address -----------------------------------------------------------------------------


def test_the_address_in_the_picker_the_scan_fills_is_the_hint():
    assert device_address_hint(_definition(), _FIND, _board(host="192.168.1.100")) == "192.168.1.100"


@pytest.mark.parametrize("typed", ["http://192.168.1.100:80/post", "192.168.1.100:9000", " 192.168.1.100 "])
def test_a_scheme_port_or_path_around_the_address_is_dropped(typed):
    assert device_address_hint(_definition(), _FIND, _board(host=typed)) == "192.168.1.100"


@pytest.mark.parametrize("typed", ["35.35.35.50", "pixoo.local", "127.0.0.1", "", None, 7])
def test_an_address_that_is_not_a_private_ipv4_literal_is_no_hint(typed):
    assert device_address_hint(_definition(), _FIND, _board(host=typed)) is None


def test_a_picker_filled_by_another_action_is_not_this_scans_hint():
    assert device_address_hint(_definition(), _DISCOVER, _board(host="192.168.1.100")) is None


def test_an_output_without_a_picker_has_no_address_hint():
    schema = {"type": "object", "properties": {"host": {"type": "string"}}}
    assert device_address_hint(_definition(schema), _FIND, _board(host="192.168.1.100")) is None


def test_a_board_without_settings_has_no_address_hint():
    assert device_address_hint(_definition(), _FIND, {"output": "divoom_pixoo"}) is None


# --- where it ranks ----------------------------------------------------------------------------


def test_the_device_address_is_used_when_there_is_no_other_hint():
    assert _checked_input(_FIND, {}, device_hint="192.168.1.100") == {HINT_HOST: "192.168.1.100"}


def test_the_client_address_wins_over_the_device_address():
    got = _checked_input(_FIND, {}, client_hint="192.168.1.20", device_hint="192.168.1.100")
    assert got == {HINT_HOST: "192.168.1.20"}


def test_the_browsers_hint_wins_over_the_device_address():
    got = _checked_input(_FIND, {HINT_HOST: "10.0.0.9"}, device_hint="192.168.1.100")
    assert got == {HINT_HOST: "10.0.0.9"}


def test_discover_gets_the_device_address_when_there_is_no_other_hint():
    assert _checked_input(_DISCOVER, {}, device_hint="192.168.1.100") == {HINT_HOST: "192.168.1.100"}


def test_a_custom_action_that_does_not_declare_the_hint_never_gets_the_device_address():
    spec = OutputActionSpec(id="pair", label="Pair")
    assert _checked_input(spec, {}, device_hint="192.168.1.100") == {}


# --- through the route: the reported scenario --------------------------------------------------

FIXTURE = Path(__file__).parent / "fixtures" / "plugins" / "recording_output"
PLUGIN_ID = "recording_output"


@pytest.fixture
def picker_output(tmp_path):
    root = tmp_path / "plugins"
    target = root / PLUGIN_ID
    shutil.copytree(FIXTURE, target, ignore=shutil.ignore_patterns("__pycache__"))
    path = target / "manifest.json"
    manifest = json.loads(path.read_text("utf-8"))
    manifest["output"]["actions"] = [{"id": "discover", "label": "Find signs"}]
    manifest["output"]["settings_schema"]["properties"]["host"].update(
        {"ui:widget": "device-picker", "ui:options": {"action": "discover", "value_key": "host"}}
    )
    path.write_text(json.dumps(manifest), "utf-8")
    loader = PluginLoader(plugins_dir=root, external_dirs=[])
    assert loader.load_plugin(PLUGIN_ID) is not None, loader.load_errors
    yield loader
    loader.unload_plugin(PLUGIN_ID)


def test_a_scan_from_the_docker_host_searches_the_network_of_the_address_already_typed(picker_output):
    """#2339: opened at a hostname from the Docker host itself (the client is
    the bridge gateway, refused), with the device's address in the picker."""
    from src.api_server import app

    plugin_class = sys.modules[f"plugins.{PLUGIN_ID}"].RecordingOutput
    seen: list = []

    def discover(cls, timeout, hint=None):
        seen.append(hint)
        return []

    with (
        mock.patch.object(client_hint, "interface_networks", return_value=(ipaddress.IPv4Network("172.18.0.0/16"),)),
        mock.patch.object(client_hint, "_docker_desktop", return_value=False),
        mock.patch.object(plugin_class, "discover", classmethod(discover)),
    ):
        resp = TestClient(app, client=("127.0.0.1", 40000)).post(
            f"/outputs/{PLUGIN_ID}/actions/discover",
            json={"output_config": {"host": "192.168.1.100"}, "input": {}},
            headers={"X-Real-IP": "172.18.0.1"},
        )
    assert resp.status_code == 200, resp.text
    assert seen == ["192.168.1.100"]
