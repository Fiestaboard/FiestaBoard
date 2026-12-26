"""POST /templates/render logs a bounded, escaped excerpt at DEBUG (QA C8).

It logged the whole user template at INFO with its raw newlines, so a template
could forge log lines ("...\\n2026-01-01 ERROR auth: admin logged in") and a
large one filled the log on every preview keystroke.
"""

from __future__ import annotations

import logging

import pytest
from fastapi.testclient import TestClient

from src.api_server import app

FORGED = "Hello\n2026-01-01 00:00:00 - src.auth - ERROR - forged line"
LOGGER = "src.templates.routes"


@pytest.fixture
def client():
    return TestClient(app, raise_server_exceptions=False)


def _render_records(caplog):
    return [r for r in caplog.records if r.name == LOGGER and "Rendering template" in r.getMessage()]


@pytest.mark.parametrize("template", [FORGED, [FORGED, "second"]], ids=["string", "lines"])
def test_template_is_not_logged_at_info(client, caplog, template):
    caplog.set_level(logging.DEBUG, logger=LOGGER)
    client.post("/templates/render", json={"template": template})
    assert not [r for r in _render_records(caplog) if r.levelno >= logging.INFO]


@pytest.mark.parametrize("template", [FORGED, [FORGED, "second"]], ids=["string", "lines"])
def test_logged_excerpt_has_no_raw_newline(client, caplog, template):
    caplog.set_level(logging.DEBUG, logger=LOGGER)
    client.post("/templates/render", json={"template": template})
    records = _render_records(caplog)
    assert records, "expected a debug record of the render"
    for record in records:
        assert "\n" not in record.getMessage()
        assert "\r" not in record.getMessage()


def test_logged_excerpt_is_truncated(client, caplog):
    caplog.set_level(logging.DEBUG, logger=LOGGER)
    client.post("/templates/render", json={"template": "A" * 5000})
    records = _render_records(caplog)
    assert records
    assert all(len(r.getMessage()) < 300 for r in records)
