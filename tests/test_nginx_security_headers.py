"""Every response nginx serves must carry the security headers (QA C4, C10).

nginx's `add_header` is inherited from the enclosing level only when the
current level declares no `add_header` of its own. The SPA, /assets/, /sw.js,
/manifest.json and image locations each set a Cache-Control header, which
silently dropped every server-level security header from exactly the
responses a clickjacking attack frames: the UI's HTML.

These tests run the shipped nginx.conf / nginx-dev.conf in a real nginx (the
same harness shape as test_hub_tls_handshake.py) with the frame-header
snippet rendered by the real entrypoint.sh function, and check the headers on
the wire. Only the API / Vite upstream is a loopback stand-in.
"""

from __future__ import annotations

import contextlib
import http.client
import re
import shutil
import socket
import ssl
import subprocess
import threading
import time
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
CONFIGS = ("nginx.conf", "nginx-dev.conf")

SECURITY_HEADERS = {
    "x-content-type-options": "nosniff",
    "x-frame-options": "SAMEORIGIN",
    "content-security-policy": "frame-ancestors 'self'",
    "referrer-policy": "strict-origin-when-cross-origin",
}

# Paths per config, with the Cache-Control each location must still send.
# None means "nginx adds none" (the upstream owns caching).
PROD_PATHS = {
    "/": "no-cache, must-revalidate",
    "/pages/example": "no-cache, must-revalidate",
    "/assets/app.js": "public, immutable",
    "/sw.js": "no-cache, no-store, must-revalidate",
    "/registerSW.js": "no-cache, no-store, must-revalidate",
    "/manifest.json": "public, max-age=3600",
    "/favicon.ico": "public, immutable",
    "/icons/icon-192.png": "public, immutable",
    "/api/probe": None,
    "/api/mcp/probe": None,
}
DEV_PATHS = {
    "/": "no-store",
    "/pages/example": "no-store",
    "/sw.js": "no-cache, no-store, must-revalidate",
    "/api/probe": None,
    "/api/mcp/probe": None,
}


def _get(port: int, path: str, *, tls: bool = False) -> tuple[int, http.client.HTTPMessage, bytes]:
    if tls:
        # Certificate validation is test_hub_tls_handshake's job; this only
        # needs the headers the TLS listener sends.
        context = ssl.create_default_context()
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
        connection = http.client.HTTPSConnection("127.0.0.1", port, timeout=3, context=context)
    else:
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
    try:
        connection.request("GET", path, headers={"Host": f"localhost:{port}"})
        response = connection.getresponse()
        return response.status, response.msg, response.read()
    finally:
        connection.close()


class _Backend(BaseHTTPRequestHandler):
    """Stands in for both the API (8000) and the dev Vite server (3001)."""

    def do_GET(self):
        body = b'{"ok":true}' if "probe" in self.path else b"<!doctype html><title>vite</title>"
        self.send_response(200)
        self.send_header("Content-Type", "application/json" if "probe" in self.path else "text/html")
        if self.path.endswith("/oauth-probe"):
            # Mirrors src/oauth/routes.py, which sends no-referrer on purpose.
            self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def _render_frame_headers(snippets: Path, env: dict[str, str]) -> str:
    """Run the real entrypoint.sh::configure_frame_headers against a temp dir."""
    entrypoint = (REPO_ROOT / "entrypoint.sh").read_text()
    body = entrypoint.split("configure_frame_headers() {", 1)[1].split("\n}\n", 1)[0]
    body = body.replace("/etc/nginx/fiestaboard", str(snippets))
    script = f"configure_frame_headers() {{{body}\n}}\nconfigure_frame_headers\n"
    subprocess.run(["sh", "-c", script], env=env, check=True, capture_output=True, text=True, timeout=10)
    return (snippets / "frame-headers.conf").read_text()


@pytest.mark.parametrize(
    ("env", "expected"),
    [
        (
            {},
            [
                'add_header X-Frame-Options "SAMEORIGIN" always;',
                "add_header Content-Security-Policy \"frame-ancestors 'self'\" always;",
            ],
        ),
        (
            {"FIESTABOARD_X_FRAME_OPTIONS": "DENY"},
            [
                'add_header X-Frame-Options "DENY" always;',
                "add_header Content-Security-Policy \"frame-ancestors 'none'\" always;",
            ],
        ),
        # Values are case-insensitive: mixed case still gets the matching CSP.
        (
            {"FIESTABOARD_X_FRAME_OPTIONS": "SameOrigin"},
            [
                'add_header X-Frame-Options "SAMEORIGIN" always;',
                "add_header Content-Security-Policy \"frame-ancestors 'self'\" always;",
            ],
        ),
        (
            {"FIESTABOARD_X_FRAME_OPTIONS": "deny"},
            [
                'add_header X-Frame-Options "DENY" always;',
                "add_header Content-Security-Policy \"frame-ancestors 'none'\" always;",
            ],
        ),
        # The opt-out the HA ingress CI job uses: no framing restriction at all.
        ({"FIESTABOARD_X_FRAME_OPTIONS": "OFF"}, []),
        ({"FIESTABOARD_X_FRAME_OPTIONS": "off"}, []),
        (
            {"FIESTABOARD_X_FRAME_OPTIONS": "OFF", "FIESTABOARD_FRAME_ANCESTORS": "'self' https://ha.example.com"},
            ["add_header Content-Security-Policy \"frame-ancestors 'self' https://ha.example.com\" always;"],
        ),
        (
            {"FIESTABOARD_FRAME_ANCESTORS": "https://ha.example.com"},
            [
                'add_header X-Frame-Options "SAMEORIGIN" always;',
                'add_header Content-Security-Policy "frame-ancestors https://ha.example.com" always;',
            ],
        ),
    ],
    ids=[
        "default",
        "deny",
        "mixed-case-sameorigin",
        "lowercase-deny",
        "off",
        "lowercase-off",
        "off-with-ancestors",
        "explicit-ancestors",
    ],
)
def test_frame_header_snippet_defaults_to_frame_ancestors_matching_x_frame_options(tmp_path, env, expected):
    """Modern browsers honour frame-ancestors; the default mirrors SAMEORIGIN."""
    assert _render_frame_headers(tmp_path, env).splitlines() == expected


@pytest.mark.parametrize("config_name", CONFIGS)
def test_no_location_declares_its_own_add_header(config_name):
    """A location-level add_header discards every server-level header there.

    Location-specific values (Cache-Control) are set with `set` and emitted by
    one server-level add_header, so this guard keeps the trap from returning.
    """
    text = (REPO_ROOT / config_name).read_text()
    offenders = []
    for match in re.finditer(r"^\s*location\b[^{]*\{", text, flags=re.MULTILINE):
        depth, index = 1, match.end()
        while depth:
            depth += {"{": 1, "}": -1}.get(text[index], 0)
            index += 1
        block = text[match.end() : index]
        if re.search(r"^\s*add_header\b", block, flags=re.MULTILINE):
            offenders.append(match.group(0).strip())
    assert offenders == [], f"{config_name}: add_header inside {offenders}"


@dataclass
class _Nginx:
    port: int
    tls_port: int
    config_name: str


def _free_ports(count: int) -> list[int]:
    sockets = [socket.socket() for _ in range(count)]
    try:
        for sock in sockets:
            sock.bind(("127.0.0.1", 0))
        return [sock.getsockname()[1] for sock in sockets]
    finally:
        for sock in sockets:
            sock.close()


@contextlib.contextmanager
def _serve(config_name: str, root: Path, *, api_up: bool = True):
    """Run a shipped nginx config, with its real TLS listener, under `root`.

    With api_up=False the API upstream (127.0.0.1:8000) points at a closed
    port, reproducing the boot race that serves the "starting up" fallback.
    """
    from src.system.tls import configure_tls

    # Fail rather than skip, as test_hub_tls_handshake does: CI installs nginx.
    binary = shutil.which("nginx")
    assert binary, "The nginx header tests require nginx in the test image / CI runner."

    snippets = root / "etc/nginx/fiestaboard"
    (snippets / "location-root").mkdir(parents=True)
    _render_frame_headers(snippets, {})
    client = root / "app/web/build/client"
    (client / "assets").mkdir(parents=True)
    (client / "icons").mkdir()
    (client / "index.html").write_text("<!doctype html><title>FiestaBoard</title>")
    (client / "assets/app.js").write_text("console.log(1)")
    (client / "sw.js").write_text("self.addEventListener('install',()=>{})")
    (client / "registerSW.js").write_text("")
    (client / "manifest.json").write_text("{}")
    (client / "favicon.ico").write_bytes(b"\0")
    (client / "icons/icon-192.png").write_bytes(b"\0")
    (root / "app/static").mkdir(parents=True)
    (root / "app/static/starting.html").write_text("<!doctype html><title>Starting</title>")
    (root / "var/lib/nginx").mkdir(parents=True)
    (root / "var/log/nginx").mkdir(parents=True)
    (root / "etc/nginx/mime.types").write_text(
        "types { text/html html; application/javascript js; application/json json; image/png png; }\n"
    )

    port, tls_port, dead_port = _free_ports(3)
    # The generated TLS listener snippet lives in the same server block.
    configure_tls(
        {"FIESTABOARD_TLS_MODE": "self-signed", "FIESTABOARD_TLS_HOSTS": "localhost,127.0.0.1"},
        data_dir=root / "data",
        snippet_dir=snippets,
    )
    tls_snippet = snippets / "tls.conf"
    generated = tls_snippet.read_text()
    generated = generated.replace("listen 3443 ssl;", f"listen 127.0.0.1:{tls_port} ssl;")
    generated = generated.replace("listen [::]:3443 ssl;", "")
    tls_snippet.write_text(generated)

    backend = ThreadingHTTPServer(("127.0.0.1", 0), _Backend)
    thread = threading.Thread(target=backend.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
    thread.start()

    config = (REPO_ROOT / config_name).read_text()
    for prefix in ("/etc/nginx", "/var/lib/nginx", "/var/log/nginx", "/app"):
        config = config.replace(prefix, str(root / prefix.lstrip("/")))
    config = config.replace("listen 3000;", f"listen 127.0.0.1:{port};")
    config = config.replace("listen [::]:3000;", "")
    config = config.replace("127.0.0.1:8000", f"127.0.0.1:{backend.server_port if api_up else dead_port}")
    config = config.replace("127.0.0.1:3001", f"127.0.0.1:{backend.server_port}")
    version = subprocess.run([binary, "-v"], capture_output=True, text=True, check=True, timeout=5)
    found = re.search(r"nginx/(\d+)\.(\d+)\.(\d+)", version.stderr)
    assert found, version.stderr
    if tuple(map(int, found.groups())) < (1, 25, 1):
        config = re.sub(r"^\s*http2 on;\s*$", "", config, flags=re.MULTILINE)
    config_file = root / "nginx.conf"
    config_file.write_text(config)
    command = [binary, "-p", str(root), "-c", str(config_file), "-g", "daemon off; master_process off;"]
    checked = subprocess.run([*command, "-t"], capture_output=True, text=True, timeout=5)
    assert checked.returncode == 0, checked.stderr

    process = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        deadline = time.monotonic() + 5
        while True:
            assert process.poll() is None, (root / "var/log/nginx/error.log").read_text()
            try:
                _get(port, "/sw.js")
                break
            except OSError:
                if time.monotonic() >= deadline:
                    pytest.fail((root / "var/log/nginx/error.log").read_text())
                time.sleep(0.02)
        yield _Nginx(port, tls_port, config_name)
    finally:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)
        backend.shutdown()
        backend.server_close()
        thread.join(timeout=5)


@pytest.fixture(scope="module", params=CONFIGS)
def nginx(request, tmp_path_factory):
    with _serve(request.param, tmp_path_factory.mktemp("nginx-headers")) as running:
        yield running


def _paths(nginx: _Nginx) -> dict[str, str | None]:
    return PROD_PATHS if nginx.config_name == "nginx.conf" else DEV_PATHS


def _assert_security_headers(path: str, headers: http.client.HTTPMessage) -> None:
    for name, value in SECURITY_HEADERS.items():
        assert headers.get_all(name) == [value], f"{path}: {name} = {headers.get_all(name)}"
    policy = headers.get_all("permissions-policy")
    assert policy and len(policy) == 1, f"{path}: Permissions-Policy = {policy}"
    for denied in ("camera=()", "microphone=()", "payment=()", "usb=()"):
        assert denied in policy[0], f"{path}: Permissions-Policy lacks {denied}"
    # The app uses these itself; a conservative policy must not take them away.
    for kept in ("geolocation=(self)", "fullscreen=(self)", "screen-wake-lock=(self)"):
        assert kept in policy[0], f"{path}: Permissions-Policy lacks {kept}"
    assert headers.get("x-xss-protection") is None, f"{path}: deprecated X-XSS-Protection still sent"
    assert headers.get("server") == "nginx", f"{path}: Server header leaks a version: {headers.get('server')}"


def test_every_location_sends_the_security_headers(nginx):
    for path in _paths(nginx):
        status, headers, _ = _get(nginx.port, path)
        assert status == 200, f"{path}: {status}"
        _assert_security_headers(path, headers)


def test_locations_keep_their_cache_control(nginx):
    for path, cache_control in _paths(nginx).items():
        _, headers, _ = _get(nginx.port, path)
        sent = [value for value in headers.get_all("cache-control") or [] if not value.startswith("max-age=")]
        assert sent == ([cache_control] if cache_control else []), f"{path}: Cache-Control {sent}"


def test_error_responses_send_the_security_headers(nginx):
    if nginx.config_name != "nginx.conf":
        pytest.skip("the dev config proxies every non-API path to Vite")
    for path in ("/assets/app.js.map", "/assets/missing.js"):
        status, headers, _ = _get(nginx.port, path)
        assert status == 404, f"{path}: {status}"
        _assert_security_headers(path, headers)
        # A missing hashed bundle must never be cached as immutable.
        assert "immutable" not in ", ".join(headers.get_all("cache-control") or []), path


def test_upstream_referrer_policy_is_not_overridden(nginx):
    """The OAuth callback sends no-referrer; nginx must not append a weaker one."""
    _, headers, _ = _get(nginx.port, "/api/oauth-probe")
    assert headers.get_all("referrer-policy") == ["no-referrer"]


def test_tls_listener_sends_the_security_headers(nginx):
    """The opt-in HTTPS listener shares the server block, so the same headers."""
    for path in _paths(nginx):
        status, headers, _ = _get(nginx.tls_port, path, tls=True)
        assert status == 200, f"https {path}: {status}"
        _assert_security_headers(f"https {path}", headers)


@pytest.mark.parametrize("config_name", CONFIGS)
def test_api_starting_responses_send_the_security_headers(config_name, tmp_path):
    """While the API is still booting, the 503 fallback carries the headers too."""
    with _serve(config_name, tmp_path, api_up=False) as running:
        status, headers, body = _get(running.port, "/api/probe")
        assert status == 503, status
        assert b"Service is starting up" in body
        _assert_security_headers("/api/probe (API down)", headers)
