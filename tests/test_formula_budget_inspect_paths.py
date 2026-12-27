"""The formula work budget (S2, #2461) holds on v11's own evaluation paths.

The budget tests (``test_formula_eval_budget.py``) drive the evaluator and a
plain render. v11 added two more ways one request evaluates every formula on
a board: Inspect (H7: ``RenderDebug`` evaluates each formula once, with a
trace recorder on the selected one, and builds a source map) and
``validate_template``'s per-formula evaluation (H5). Each must draw on one
render budget, so a board of formulas that are each affordable alone still
stops, rather than costing a fresh budget per formula.
"""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

import src.plugins.registry as registry_module
from src.plugins.registry import PluginRegistry
from src.templates import expressions
from src.templates.debug import RenderDebug
from src.templates.engine import TemplateEngine

# 32 K items filtered one by one: about 262 K steps, half a formula's budget,
# so it is allowed alone but 96 of them (25 M) pass the 6 M render budget.
HEAVY = '{{= COUNT(FILTER(SPLIT(REPT(REPT("a,",1024),32), ","), LEN(item) = 1 AND item = "a")) }}'
LINES = 96


@pytest.fixture
def engine():
    loader = MagicMock()
    loader.load_all_plugins.return_value = {}
    loader.get_manifest.return_value = None
    with patch("src.plugins.registry.PluginLoader", return_value=loader):
        registry = PluginRegistry(plugins_dir=Path("/fake/plugins"))
    engine = TemplateEngine.__new__(TemplateEngine)
    engine._display_service = None
    config = MagicMock()
    config.get_effective_color_rules.return_value = []
    engine._config_manager = config
    engine._plugin_registry = registry
    yield engine
    registry_module.shutdown_plugin_fetch_executor()


@pytest.fixture(autouse=True)
def _steps_not_clock(monkeypatch):
    # The step budget is under test, not the wall-clock deadline, which a
    # slow or loaded runner could reach first.
    monkeypatch.setattr(expressions, "_eval_clock", lambda: 0.0)


def test_the_heavy_formula_alone_is_within_one_formula_budget():
    """The premise: one HEAVY is affordable, so the render budget is what
    stops a board of them."""
    steps = expressions.count_steps(HEAVY[4:-3])

    assert steps < expressions.MAX_FORMULA_STEPS
    assert LINES * steps > expressions.MAX_RENDER_STEPS


def test_inspect_draws_every_formula_on_one_render_budget(engine):
    debug = RenderDebug(trace=SimpleNamespace(line=LINES, start=0), source_map=True)

    rendered = engine.render_lines(
        [HEAVY] * LINES, {}, device_type="panel", grid_rows=LINES, grid_cols=128, debug=debug
    )

    rows = [row.strip() for row in rendered.split("\n")]
    assert rows[0] == "32768"
    assert rows[-1] == "#VALUE"
    # The traced (last) formula reports why it stopped.
    assert debug.trace["error"] == "#VALUE"
    assert "too much work" in debug.trace["message"]


def test_validation_draws_every_formula_on_one_render_budget(engine):
    errors = engine.validate_template("\n".join([HEAVY] * LINES), cols=128)

    budget_errors = [e for e in errors if "too much work" in (e.message or "")]
    assert budget_errors, [e.message for e in errors]
    assert min(e.line for e in budget_errors) > 1
