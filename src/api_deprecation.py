"""Deprecation notices on the wire, in one place.

``deprecated=True`` on a route only greys the operation out in Swagger. The
callers a deprecation actually exists for — a script in another repo, a
plugin's SETUP guide, someone's cron job — never open Swagger. RFC 9745
(``Deprecation``) and RFC 8594 (``Sunset``), plus an RFC 8288 ``Link`` naming
the replacement, put the notice where those callers will see it: on every
response.

``src/api_server.py`` grew the first copy of this for the eleven
plugin-specific routes (#1932), and the 26 internal operations ``/v1``
supersedes joined them on the same clock (#1941). Both cohorts reached their
``Sunset`` on 2026-12-01 and now answer ``410 Gone`` — see
``src/api_retired.py``. The users left here are ``POST /send-message`` and
``POST /refresh`` (the two legacy operations the published docs name), the
settings routes with a newer home, and the flat board fields.

Which headers get sent is a deliberate per-caller choice:

``Deprecation``
    Always. It is the whole point.
``Link: rel="successor-version"``
    Whenever a replacement exists. Omitted where one genuinely does not.
``Sunset``
    Only where a removal date has actually been agreed, and then honoured:
    the two cohorts that carried one were retired on that date
    (``src/api_retired.py``). ``/send-message`` and ``/refresh`` have none:
    they are the endpoints the published documentation recommends, and
    stamping a date on them would announce a removal nobody has scheduled.
    An unbacked ``Sunset`` is worse than none — it teaches integrators that
    the header is noise.
"""

from __future__ import annotations

from collections.abc import Callable

from fastapi import Depends, Response


def successor_link(uri: str) -> str:
    """An RFC 8288 ``Link`` value naming *uri* as the replacement.

    *uri* may be a URI Template (RFC 6570) — ``/api/v1/boards/{board}/message``
    — because the successor of a flat legacy route is frequently a
    parameterised one, and a caller can read the template.
    """
    return f'<{uri}>; rel="successor-version"'


def deprecation_notice(
    *,
    successor: str | None = None,
    sunset: str | None = None,
) -> Callable:
    """A FastAPI dependency that stamps the deprecation headers on a response.

    Args:
        successor: URI (or URI Template) of the replacement, sent as
            ``Link: rel="successor-version"``. ``None`` sends no ``Link``.
        sunset: An HTTP-date at which the route is scheduled to be removed,
            sent as ``Sunset``. ``None`` sends no ``Sunset`` — see the module
            docstring for why that is the default rather than an oversight.

    Returns:
        A ``Depends(...)`` to put in a route's ``dependencies=`` list.
    """
    link = successor_link(successor) if successor else None

    def _set_deprecation_headers(response: Response) -> None:
        response.headers["Deprecation"] = "true"
        if sunset is not None:
            response.headers["Sunset"] = sunset
        if link is not None:
            response.headers["Link"] = link

    # Read back by tests so a route's advertised successor can be pinned
    # without calling the successor.
    _set_deprecation_headers.successor_uri = successor  # type: ignore[attr-defined]
    _set_deprecation_headers.sunset = sunset  # type: ignore[attr-defined]
    return Depends(_set_deprecation_headers)


#: The v1 replacement for both legacy write operations. ``POST`` puts content
#: on the board (``/send-message``); ``DELETE`` reverts it to whatever the
#: schedule says and re-drives the board, which is what ``POST /refresh``
#: does — ``src/v1/routes_boards.py`` calls ``refresh_display`` outright. A
#: ``Link`` relation names a resource, not a method, so the two share one.
V1_BOARD_MESSAGE_SUCCESSOR = "/api/v1/boards/{board}/message"


# ---------------------------------------------------------------------------
# Deprecated fields: the flat board connection (settings v4, plan D8)
# ---------------------------------------------------------------------------
#
# Settings v4 moved a Vestaboard's connection into the board's
# ``output_config``. The responses still project the flat fields so nothing
# that read them broke; they stay through v10 and go in v11. Here the
# *operation* is not deprecated, only those fields in its response, so the
# notice carries no ``successor-version`` (the operation is its own
# successor) but a ``Link rel="deprecation"`` (RFC 9745 section 3) to the
# notice that names the fields, and no ``Sunset``: v11 has no date yet.

#: The flat board fields, in the order the notice lists them.
FLAT_BOARD_FIELDS: tuple[str, ...] = (
    "api_mode",
    "host",
    "port",
    "local_api_key",
    "cloud_key",
    "note_array_token",
    "tiles",
)
#: The release that stops serving them.
FLAT_BOARD_FIELDS_REMOVAL = "v11"
#: Where the deprecation is explained (the published API reference).
FLAT_BOARD_FIELDS_DOC = "https://fiestaboard.app/docs/reference/api-endpoints#deprecated-board-fields"
#: One sentence for an OpenAPI ``description``.
FLAT_BOARD_FIELDS_NOTE = (
    f"Deprecated: the flat board connection fields ({', '.join(f'`{f}`' for f in FLAT_BOARD_FIELDS)}) are "
    f"projected from the board's `output_config` for compatibility and removed in {FLAT_BOARD_FIELDS_REMOVAL}. "
    "Read `output` and `output_config` instead."
)


def flat_board_fields_notice() -> Callable:
    """The notice for an operation whose response carries flat board fields:
    ``Deprecation: true`` and ``Link: <notice>; rel="deprecation"``.

    Returns:
        A ``Depends(...)`` for the route's ``dependencies=`` list.
    """

    def _set_flat_field_headers(response: Response) -> None:
        response.headers["Deprecation"] = "true"
        response.headers["Link"] = f'<{FLAT_BOARD_FIELDS_DOC}>; rel="deprecation"'

    # Read back by tests/test_flat_board_fields_deprecation.py.
    _set_flat_field_headers.deprecated_fields = FLAT_BOARD_FIELDS  # type: ignore[attr-defined]
    return Depends(_set_flat_field_headers)
