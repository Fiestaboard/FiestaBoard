"""Shared shape-box fixtures (canvas stage A2).

The stage resizes shapes with a TypeScript port of ``paint_bounds`` for rect,
circle, ellipse, line and gradient, and since canvas stage B for text, so the
selection and the caret follow typing before the hub answers
(web/src/lib/canvas-stage-shapes.ts). Both
suites read ``tests/fixtures/canvas_shape_boxes.json``: this side proves the
file still says what the raster computes, the web side that the port agrees.
A change to the raster's bounds fails here until the fixtures are regenerated
(``python scripts/gen_canvas_shape_box_fixtures.py``), then fails the web
suite until the port follows.
"""

import importlib.util
import json
from pathlib import Path

import pytest

from src.canvas.evaluate import ResolvedShape
from src.canvas.models import parse_color
from src.canvas.raster import paint_bounds

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "canvas_shape_boxes.json"
CASES = json.loads(FIXTURES.read_text())["cases"]
COLOR_FIELDS = {"fill", "stroke", "from", "to", "color"}


def _resolved(case):
    values = {k: parse_color(v) if k in COLOR_FIELDS and v is not None else v for k, v in case["values"].items()}
    return ResolvedShape(case["type"], values)


def test_the_fixtures_cover_every_kind_a_handle_resizes_and_text():
    assert {case["type"] for case in CASES} == {"rect", "circle", "ellipse", "line", "gradient", "text"}


def _texts(**match):
    return [c for c in CASES if c["type"] == "text" and all(c["values"].get(k) == v for k, v in match.items())]


def test_the_text_fixtures_cover_each_align_with_both_fonts():
    for align in (None, "left", "center", "right"):
        for font in ("5x7", "3x5"):
            assert _texts(align=align, font=font), (align, font)


def test_the_text_fixtures_include_odd_widths_a_blank_line_and_text_off_the_content():
    texts = _texts()
    assert any(len(c["values"]["text"]) % 2 == 1 and c["values"].get("align") == "center" for c in texts)
    assert any("\n\n" in c["values"]["text"] for c in texts)
    assert any(c["values"]["text"] == "" for c in texts)
    assert any(c["box"] and c["box"]["x"] + c["box"]["w"] > c["size"][0] for c in texts)
    assert any(c["box"] and c["box"]["x"] < 0 for c in texts)


def test_the_fixtures_include_shapes_that_paint_nothing_and_shapes_off_the_content():
    assert any(case["box"] is None for case in CASES)
    assert any(case["box"] and (case["box"]["x"] < 0 or case["box"]["y"] < 0) for case in CASES)


@pytest.mark.parametrize("case", CASES, ids=lambda c: f"{c['type']}-{json.dumps(c['values'], sort_keys=True)}")
def test_each_fixture_box_is_what_the_raster_computes(case):
    box = paint_bounds(_resolved(case), *case["size"])
    want = None if case["box"] is None else (case["box"]["x"], case["box"]["y"], case["box"]["w"], case["box"]["h"])
    assert box == want


def test_the_json_is_exactly_what_the_generator_makes():
    """A case dropped from (or added to) the generator fails until the JSON is regenerated."""
    script = Path(__file__).resolve().parents[2] / "scripts" / "gen_canvas_shape_box_fixtures.py"
    spec = importlib.util.spec_from_file_location("gen_canvas_shape_box_fixtures", script)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert json.loads(json.dumps(module.build_cases())) == CASES
