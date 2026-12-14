"""Shared canvas placement fixtures (canvas stage A1, spec R4).

The page editor places canvases on the board with a TypeScript port of
``area_rect`` / ``canvas_placement`` (web/src/lib/canvas-editing.ts). Both
suites read ``tests/fixtures/canvas_placement.json``; this side proves the
file still says what core computes, the web side that the port agrees. A
change to the geometry fails here until the fixtures are regenerated
(``python scripts/gen_canvas_placement_fixtures.py``), and then fails the
web suite until the port follows.
"""

import json
from pathlib import Path

import pytest

from src.canvas.geometry import area_rect, canvas_placement
from src.canvas.models import Canvas
from src.led.matrix import grid_layout

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "canvas_placement.json"
CASES = json.loads(FIXTURES.read_text())["cases"]


def _id(case):
    board, canvas = case["board"], case["canvas"]
    area = canvas["area"]
    return (
        f"{board['width']}x{board['height']}-{board['font']}"
        f"-r{area['row']}c{area['col']}-{area['rows']}x{area['cols']}"
        f"-{'+'.join(canvas['bleed']) or 'nobleed'}-s{canvas['scale']}"
    )


def test_the_fixtures_cover_bleed_scale_fonts_and_the_119_by_55_case():
    fonts = {case["board"]["font"] for case in CASES}
    scales = {case["canvas"]["scale"] for case in CASES}
    bleeds = {tuple(case["canvas"]["bleed"]) for case in CASES}
    assert fonts == {"5x7", "3x5"}
    assert {1, 3} <= scales
    assert ("all",) in bleeds and ("top",) in bleeds
    twenty_by_seven = [
        case
        for case in CASES
        if case["board"] == {"width": 192, "height": 104, "font": "5x7"}
        and case["canvas"] == {"area": {"row": 1, "col": 1, "rows": 7, "cols": 20}, "bleed": [], "scale": 1}
    ]
    assert twenty_by_seven[0]["placement"]["width"] == 119
    assert twenty_by_seven[0]["placement"]["height"] == 55


@pytest.mark.parametrize("case", CASES, ids=[_id(case) for case in CASES])
def test_core_places_each_fixture_as_recorded(case):
    board = case["board"]
    grid = grid_layout(board["width"], board["height"], board["font"])
    assert {
        "rows": grid.rows,
        "cols": grid.cols,
        "origin_x": grid.origin_x,
        "origin_y": grid.origin_y,
    } == case["grid"]
    canvas = Canvas.model_validate({"id": "c", **case["canvas"], "content": {}})
    rect = area_rect(canvas.area, canvas.bleed, grid)
    placed = canvas_placement(canvas, grid)
    assert (None if rect is None else {"x": rect.x, "y": rect.y, "w": rect.w, "h": rect.h}) == case["rect"]
    assert (
        None
        if placed is None
        else {"x": placed.x, "y": placed.y, "width": placed.width, "height": placed.height, "scale": placed.scale}
    ) == case["placement"]
