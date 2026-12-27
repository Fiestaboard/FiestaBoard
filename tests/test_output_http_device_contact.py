"""Only the device's own answers are device contact.

QA finding on the Pixoo: a board saved at an unreachable address, with a MAC,
showed a green "Connected" badge and a fresh "Last connected" time while the
banner called it offline. The plugin's poll re-finds a silent Pixoo through
Divoom's cloud lookup, which answers 200, and core recorded that answer as
the device's contact. An output's request to any host its settings do not
name (a vendor's cloud lookup) now leaves the board's health alone.
"""

from __future__ import annotations

import contextlib

import requests

from src.outputs.http import device_hosts_in
from tests.test_board_health import _driver, _health, _response
from tests.test_output_breaker_timeout import Sign

DEVICE = "http://192.0.2.30/post"
CLOUD = "https://app.divoom-gz.com/Device/ReturnSameLANDevice"


class Pixooish(Sign):
    """A plugin that asks its device, then a vendor cloud, like the Pixoo's refind."""

    def __init__(self, config, answers):
        super().__init__(config=config)
        self.answers = answers

        def transport(request):
            answer = next(a for prefix, a in self.answers.items() if request.url.startswith(prefix))
            if isinstance(answer, BaseException):
                raise answer
            return _response(answer)

        self.http.use_transport(transport)

    def poll(self, *urls):
        for url in urls:
            with contextlib.suppress(requests.RequestException):
                self.http.post(url, json={})


def test_a_cloud_lookup_that_answers_is_not_contact_with_an_unreachable_device():
    plugin = Pixooish(
        {"host": "192.0.2.30", "mac": "a1b2c3d4e5f6"},
        {"http://192.0.2.30": requests.ConnectionError("no route to host"), "https://app.divoom-gz.com": 200},
    )
    _, runtime = _driver(plugin)
    plugin.poll(DEVICE, CLOUD)
    health = _health(runtime)
    assert health["last_connected_at"] is None
    assert (health["last_error"], health["reachable"]) == ("unreachable", False)


def test_a_cloud_lookup_that_fails_is_not_a_device_error():
    plugin = Pixooish({"host": "192.0.2.30"}, {"http://192.0.2.30": 200, "https://app.divoom-gz.com": 503})
    _, runtime = _driver(plugin)
    plugin.poll(DEVICE, CLOUD)
    health = _health(runtime)
    assert health["last_connected_at"] is not None
    assert (health["last_error"], health["reachable"]) == (None, True)


def test_an_answer_from_the_devices_own_address_is_contact_whatever_its_port_and_path():
    plugin = Pixooish({"host": "http://192.0.2.30:9000/divoom_api"}, {"http://192.0.2.30:9000": 200})
    _, runtime = _driver(plugin)
    plugin.poll("http://192.0.2.30:9000/divoom_api")
    assert _health(runtime)["last_connected_at"] is not None


def test_an_address_the_plugin_moves_to_counts_from_then_on():
    # The Pixoo's refind saves the address it found the device at.
    plugin = Pixooish({"host": "192.0.2.30"}, {"http://192.0.2.31": 200})
    _, runtime = _driver(plugin)
    plugin.config["host"] = "192.0.2.31"
    plugin.poll("http://192.0.2.31/post")
    assert _health(runtime)["last_connected_at"] is not None


def test_an_output_whose_settings_name_no_address_counts_every_answer():
    # A cloud-only output: its service is its device.
    plugin = Pixooish({"token": "example_token"}, {"https://api.example.com": 200})
    _, runtime = _driver(plugin)
    plugin.poll("https://api.example.com/v1/frame")
    assert _health(runtime)["last_connected_at"] is not None


def test_the_device_addresses_are_the_hosts_the_settings_name():
    config = {
        "host": "http://192.168.1.50:9000/divoom_api",
        "backup": "Pixoo.Local",
        "font": "5x7",
        "tile_gap": "gap",
        "brightness": 40,
        "mac": "a1b2c3d4e5f6",
    }
    assert device_hosts_in(config) == frozenset({"192.168.1.50", "pixoo.local"})
