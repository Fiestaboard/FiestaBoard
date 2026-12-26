"""``OutputPluginBase.http``: the one way an output plugin talks to its device.

Every output plugin instance has an :class:`OutputHttp` as ``self.http``.
It is a thin wrapper over a ``requests`` session that puts core's safety
in front of third-party code (plan D10):

- **The host fence.** :func:`~src.output_allowlist.check_output_url` runs
  before every request: with ``FIESTABOARD_OUTPUTS_ALLOW_HOSTS`` set, a
  request to any other host raises
  :class:`~src.output_allowlist.OutputHostBlocked` (a ``requests``
  ``ConnectionError``) and no socket opens. The dev stack sets the variable
  to its mocks, so a developer's real device stays unreachable while they
  work on something else.
- **Timeouts.** A request that names no ``timeout`` gets
  :data:`DEFAULT_TIMEOUT` ``(connect, read)``: a dead device fails one
  request in seconds instead of holding the write until core's budget.
- **No redirects.** A redirect is a request to a host the fence never saw,
  so none is followed (``allow_redirects=True`` is refused).
- **Cancel.** A request after the run's cancel token fired raises
  :class:`RequestCancelled` without reaching the device. The token is the
  ``cancel=`` passed in, else the one core bound for the write in flight:
  core runs every ``write`` / ``write_cells`` / ``write_sequence`` /
  ``write_transition`` inside :meth:`OutputHttp.cancel_scope`. A request
  already on the wire is not interrupted; its timeout bounds it.
- **Setup requests.** ``setup=True`` marks a request that is not the board
  write itself (a reset, a brightness command). Core's conformance suite
  leaves those out of the write's accounting: a write whose frame landed is
  a success even if a setup request it tolerates losing failed.
- **Health is the device's.** Every request reports to the board's health
  (H12), but only a request to the device: once the driver binds
  :attr:`OutputHttp.device_hosts` (the hosts the board's settings name,
  :func:`device_hosts_in`), an answer or failure from any other host — a
  vendor's cloud lookup — leaves it alone. Settings that name no host (a
  cloud-only output) count every request.
- **Lifetime.** Closing an instance permanently refuses new requests,
  including cleanup with an explicit token. A retired writer must not
  change the device after its replacement has taken over.

Usage, inside a plugin::

    response = self.http.post(f"http://{host}/post", json=payload)
    self.http.post(url, json={"Command": "Channel/SetBrightness"}, setup=True)

Any other keyword (``json``, ``data``, ``headers``, ``params``, ``auth``...)
is passed to ``requests`` unchanged; the return value is the
``requests.Response``. Errors are ``requests`` exceptions, so a plugin
handles a fenced, cancelled or unreachable device with one ``except``.

Tests replace the transport with :meth:`OutputHttp.use_transport`; the
output conformance suite does exactly that, so it exercises the plugin's
real request code against its fake device.

**First-party outputs** (the Vestaboard and FiestaPanel packages core seeds)
get :meth:`OutputHttp.for_first_party`: the same fence, cancel and default
timeout, but each request is the ``requests`` module call those outputs
made before they were plugins — ``requests.post(url, headers=..., json=...,
timeout=...)``, keywords in the caller's order, ``requests``' own redirect
default — so their wire goldens hold byte for byte. Only core chooses it,
when it builds a first-party output's instance; a plugin cannot.
"""

from __future__ import annotations

import ipaddress
import re
import threading
import time
from collections.abc import Callable, Collection, Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any, Protocol
from urllib.parse import urlsplit

import requests

from src.output_allowlist import OutputHostBlocked, check_output_url

__all__ = [
    "DEFAULT_TIMEOUT",
    "HttpRequest",
    "OutputHttp",
    "RequestCancelled",
    "Transport",
    "device_hosts_in",
]

#: ``(connect, read)`` seconds for a request that names no timeout.
DEFAULT_TIMEOUT: tuple[float, float] = (3.05, 10.0)
#: Requests that fail before anything is sent (health's ``invalid_request``).
_INVALID_REQUEST = (
    requests.exceptions.MissingSchema,
    requests.exceptions.InvalidSchema,
    requests.exceptions.InvalidURL,
    requests.exceptions.URLRequired,
    requests.exceptions.InvalidHeader,
    requests.exceptions.InvalidJSONError,
)


_SCHEME = re.compile(r"^[a-z][a-z0-9+.-]*://", re.IGNORECASE)
_HOSTNAME = re.compile(
    r"^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$"
)


def _host_of(value: str) -> str | None:
    """The host *value* names — an address, ``host:port`` or URL — or ``None``."""
    text = value.strip()
    if not text or any(c.isspace() for c in text):
        return None
    try:
        host = urlsplit(text if _SCHEME.match(text) else f"//{text}").hostname
    except ValueError:
        return None
    if not host:
        return None
    try:
        return str(ipaddress.ip_address(host))
    except ValueError:
        pass
    return host if host == "localhost" or _HOSTNAME.match(host) else None


def device_hosts_in(config: Mapping[str, Any] | None) -> frozenset[str]:
    """The hosts a board's settings name (lowercase): every top-level string
    that is an IP address, a dotted hostname or ``localhost``, alone, with a
    port, or as a URL. Labels (``5x7``), MACs and tokens name none."""
    if not isinstance(config, Mapping):
        return frozenset()
    return frozenset(h for v in config.values() if isinstance(v, str) and (h := _host_of(v)) is not None)


class _Cancellable(Protocol):
    @property
    def cancelled(self) -> bool: ...


class RequestCancelled(requests.exceptions.RequestException):
    """The run was cancelled (a newer frame preempted it) before this request."""

    def __init__(self, url: str) -> None:
        super().__init__(f"request to {url} not sent: the write was cancelled")
        self.url = url


@dataclass(frozen=True)
class HttpRequest:
    """One request, as a transport receives it (after the fence passed it)."""

    method: str
    url: str
    #: Everything else for ``requests`` (``json``, ``data``, ``headers``...),
    #: ``allow_redirects=False`` included.
    kwargs: dict[str, Any] = field(default_factory=dict)
    timeout: Any = DEFAULT_TIMEOUT
    #: Not the board write itself (a reset, a brightness command).
    setup: bool = False

    @property
    def json(self) -> Any:
        return self.kwargs.get("json")

    @property
    def data(self) -> Any:
        return self.kwargs.get("data")


Transport = Callable[[HttpRequest], requests.Response]


class OutputHttp:
    """One plugin instance's device HTTP client (see the module docstring)."""

    def __init__(self, *, module_requests: bool = False) -> None:
        self._transport: Transport | None = None
        self._session: requests.Session | None = None
        self._session_lock = threading.Lock()
        self._local = threading.local()
        self._module_requests = module_requests
        self._closed = False
        #: The board's health (H12), set by the driver that owns this plugin.
        #: Every request reports here: an answer is contact, a failure is
        #: classified. ``None`` (a plugin outside a driver) records nothing.
        self.health: Any = None
        #: The device's own hosts, asked at each request (the plugin may move
        #: to a new address); the driver binds it. Only a request to one of
        #: them reports to :attr:`health`. ``None``, or an empty answer,
        #: counts every request.
        self.device_hosts: Callable[[], Collection[str]] | None = None

    @classmethod
    def for_first_party(cls) -> OutputHttp:
        """The first-party outputs' client (see the module docstring)."""
        return cls(module_requests=True)

    # --- seams -------------------------------------------------------------------------

    def use_transport(self, transport: Transport | None) -> None:
        """Send every request through *transport* instead of the network
        (tests; the conformance suite's fake device). ``None`` restores it."""
        self._transport = transport

    @contextmanager
    def cancel_scope(self, cancel: _Cancellable | None) -> Iterator[None]:
        """Bind *cancel* as this thread's token for the requests inside.

        Core wraps each write in one, so a plugin that does not pass
        ``cancel=`` still stops at its next request once preempted.
        """
        outer = getattr(self._local, "cancel", None)
        self._local.cancel = cancel
        try:
            yield
        finally:
            self._local.cancel = outer

    @property
    def current_cancel(self) -> _Cancellable | None:
        """The token core bound for the write on this thread, if any."""
        return getattr(self._local, "cancel", None)

    # --- requests ----------------------------------------------------------------------

    def request(
        self,
        method: str,
        url: str,
        *,
        setup: bool = False,
        cancel: _Cancellable | None = None,
        **kwargs: Any,
    ) -> requests.Response:
        """Send one request to the device, under core's fence and defaults.

        ``timeout`` (``(connect, read)`` seconds) defaults to
        :data:`DEFAULT_TIMEOUT`; every other keyword goes to ``requests``.

        Raises:
            RequestCancelled: the run's token fired before the request.
            OutputHostBlocked: the host is outside FIESTABOARD_OUTPUTS_ALLOW_HOSTS.
            ValueError: ``allow_redirects=True`` (redirects are never followed).
            requests.RequestException: whatever the request itself raised.
        """
        if kwargs.pop("allow_redirects", False):
            raise ValueError("Output requests never follow a redirect: it would reach a host the fence never saw.")
        token = cancel if cancel is not None else self.current_cancel
        if self._closed or (token is not None and token.cancelled):
            raise RequestCancelled(url)
        try:
            check_output_url(url)
        except OutputHostBlocked:
            self._note_failure("blocked", url)
            raise
        # The caller's keywords in the caller's order, the timeout where it
        # gave one (or last): a first-party request is the call it always was.
        ordered = dict(kwargs)
        if ordered.get("timeout") is None:
            ordered["timeout"] = DEFAULT_TIMEOUT
        timeout = ordered["timeout"]
        body = {key: value for key, value in ordered.items() if key != "timeout"}
        request = HttpRequest(
            method.upper(),
            url,
            body if self._module_requests else {**body, "allow_redirects": False},
            timeout,
            setup,
        )
        started = time.monotonic()
        try:
            response = self._send(request, method, url, ordered)
        except RequestCancelled:
            raise
        except requests.exceptions.ConnectTimeout:
            self._note_failure("unreachable", url)
            raise
        except requests.exceptions.Timeout:
            self._note_failure("timeout", url)
            raise
        except _INVALID_REQUEST:
            # Never sent: the address, a header or the body is malformed,
            # usually the board's settings. Not the board being unreachable.
            self._note_failure("invalid_request", url)
            raise
        except requests.exceptions.RequestException:
            self._note_failure("unreachable", url)
            raise
        self._note_answer(getattr(response, "status_code", None), time.monotonic() - started, url)
        return response

    def _send(self, request: HttpRequest, method: str, url: str, ordered: dict[str, Any]) -> requests.Response:
        transport = self._transport
        if transport is not None:
            return transport(request)
        if self._module_requests:
            send = getattr(requests, method.lower(), None)
            if send is None:
                return requests.request(request.method, url, **ordered)
            return send(url, **ordered)
        return self._session_for().request(request.method, request.url, timeout=request.timeout, **request.kwargs)

    # --- health (H12) ------------------------------------------------------------------

    def _is_device(self, url: str) -> bool:
        """Whether *url* is a request to the device (see :attr:`device_hosts`)."""
        hosts = self.device_hosts() if self.device_hosts is not None else None
        if not hosts:
            return True
        return _host_of(url) in hosts

    def _note_failure(self, code: str, url: str) -> None:
        if self.health is not None and self._is_device(url):
            self.health.record_error(code)

    def _note_answer(self, status: int | None, seconds: float, url: str) -> None:
        """The device answered: contact, unless the answer itself is a failure.

        A 429 the device sends is contact (it is there, asking to slow down);
        401/403 is a refused credential; 5xx a server error; any other 4xx a
        status the output does not expect.
        """
        if self.health is None or not isinstance(status, int) or not self._is_device(url):
            return
        if status in (401, 403):
            self._note_failure("auth", url)
        elif status >= 500:
            self._note_failure("server_error", url)
        elif status >= 400 and status != 429:
            self._note_failure("unexpected_status", url)
        else:
            self.health.record_contact(seconds)

    def get(self, url: str, **kwargs: Any) -> requests.Response:
        return self.request("GET", url, **kwargs)

    def post(self, url: str, **kwargs: Any) -> requests.Response:
        return self.request("POST", url, **kwargs)

    def put(self, url: str, **kwargs: Any) -> requests.Response:
        return self.request("PUT", url, **kwargs)

    def delete(self, url: str, **kwargs: Any) -> requests.Response:
        return self.request("DELETE", url, **kwargs)

    # --- lifetime ----------------------------------------------------------------------

    def _session_for(self) -> requests.Session:
        with self._session_lock:
            if self._session is None:
                self._session = requests.Session()
            return self._session

    def close(self) -> None:
        """Retire this instance's HTTP client and release pooled connections."""
        with self._session_lock:
            self._closed = True
            session, self._session = self._session, None
        if session is not None:
            session.close()
