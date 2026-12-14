"""Canvas stage A0: resolved geometry for the editor's stage.

Spec: program/status/editor-ux/CANVAS-STAGE-SPEC.md, "Model and backend" and
"Rendering contract". The stage hit-tests and outlines shapes whose fields are
bound to variables (or repeat with ``foreach``, or hide with ``if``); only the
hub can resolve those, so the editor preview can ask for each drawn
instance's box, in content pixels, plus how content pixels land on the panel.
"""

from __future__ import annotations

import random

import pytest

from src.canvas.evaluate import MAX_EXPANDED_SHAPES, resolve_canvas
from src.canvas.geometry import canvas_placement
from src.canvas.layer import render_canvases_on_grid
from src.canvas.models import Canvas
from src.canvas.raster import POLYGON_SCAN_BUDGET, fit_nearest, rasterize
from src.canvas.stage import shape_box
from src.led.matrix import grid_layout

# 64 x 32 in 5x7: a 4 x 10 grid starting at panel (2, 0), cells 6 x 8 pixels.
GRID = grid_layout(64, 32, "5x7")
AREA = {"row": 1, "col": 1, "rows": 2, "cols": 3}  # panel x 2..18, y 0..14: 17 x 15 canvas pixels

CONTEXT = {
    "weather": {"temp": 30},
    "scores": {"items": [{"v": 3}, {"v": 0}, {"v": 7}]},
    "art": {"canvas": {"size": [4, 4], "shapes": [{"type": "rect", "x": 0, "y": 0, "w": 2, "h": 2, "fill": "red"}]}},
}


def _canvas(content=None, **fields) -> Canvas:
    data = {"id": "c", "area": AREA, **fields}
    if content is not None:
        data["content"] = content
    return Canvas.model_validate(data)


def _geometry(*canvases: Canvas, context=None) -> list[dict]:
    out: list[dict] = []
    render_canvases_on_grid(list(canvases), GRID, CONTEXT if context is None else context, geometry=out)
    return out


def _box(shape: dict, size=(17, 15)) -> dict | None:
    resolved, issues = resolve_canvas(_canvas({"shapes": [shape]}), CONTEXT)
    assert issues == []
    (one,) = resolved.shapes
    box = shape_box(one, size)
    return None if box is None else {"x": box.x, "y": box.y, "w": box.w, "h": box.h}


# --- One box per shape: the bounds of the pixels the raster draws (R7), before clipping. ------------------


def _lit_bounds(shape: dict, size=(40, 30)) -> dict | None:
    """Rasterise *shape* alone and return the half-open bounds of the pixels it lit."""
    resolved, issues = resolve_canvas(_canvas({"shapes": [shape]}), CONTEXT)
    assert issues == []
    width, height = size
    rgba = rasterize(resolved, width, height)
    lit = [(i // 4 % width, i // 4 // width) for i in range(3, len(rgba), 4) if rgba[i] > 0]
    if not lit:
        return None
    xs, ys = [p[0] for p in lit], [p[1] for p in lit]
    return {"x": min(xs), "y": min(ys), "w": max(xs) + 1 - min(xs), "h": max(ys) + 1 - min(ys)}


DRAWN = {
    "rect": {"type": "rect", "x": 3, "y": 2, "w": 5, "h": 4, "fill": "red"},
    "rect rounding half up": {"type": "rect", "x": 4.5, "y": 2.5, "w": 3.49, "h": 2.5, "fill": "red"},
    "rect negative size": {"type": "rect", "x": 9.5, "y": 8, "w": -4, "h": -3, "fill": "red"},
    "rect outline only": {"type": "rect", "x": 3, "y": 3, "w": 6, "h": 5, "stroke": "red"},
    "circle": {"type": "circle", "cx": 10, "cy": 10, "r": 4, "fill": "red"},
    "circle off centre": {"type": "circle", "cx": 10.3, "cy": 9.7, "r": 3.6, "fill": "red"},
    "circle ring": {"type": "circle", "cx": 12, "cy": 12, "r": 5, "stroke": "red"},
    "ellipse": {"type": "ellipse", "cx": 15, "cy": 8, "rx": 7, "ry": 3, "fill": "red"},
    "thin ellipse": {"type": "ellipse", "cx": 8, "cy": 5, "rx": 4, "ry": 1, "fill": "red"},
    "line": {"type": "line", "x1": 2, "y1": 3, "x2": 16, "y2": 9, "stroke": "red"},
    "line backwards": {"type": "line", "x1": 16.7, "y1": 9.2, "x2": 2.1, "y2": 3.9, "stroke": "red"},
    "wide line": {"type": "line", "x1": 4, "y1": 5, "x2": 14, "y2": 5, "stroke": "red", "width": 4},
    "polygon": {"type": "polygon", "points": [[2, 2], [18, 4], [7, 15]], "fill": "red"},
    "polygon outline": {"type": "polygon", "points": [[2.5, 2.5], [18.2, 4], [7, 15.9]], "stroke": "red"},
    "concave polygon": {"type": "polygon", "points": [[2, 2], [12, 2], [7, 7], [12, 12], [2, 12]], "fill": "red"},
    "text": {"type": "text", "x": 3, "y": 2, "text": "Hi!", "color": "#fff", "font": "5x7"},
    "text right": {"type": "text", "x": 30, "y": 2, "text": "AB\nA", "color": "#fff", "font": "3x5", "align": "right"},
    "text centre": {
        "type": "text",
        "x": 20,
        "y": 9,
        "text": "W\nide",
        "color": "#fff",
        "font": "5x7",
        "align": "center",
    },
    "text with spaces": {"type": "text", "x": 2, "y": 2, "text": "  i  ", "color": "#fff", "font": "3x5"},
    "gradient rect": {"type": "gradient", "x": 2, "y": 3, "w": 10, "h": 6, "from": "red", "to": "blue"},
}


@pytest.mark.parametrize("shape", DRAWN.values(), ids=DRAWN.keys())
def test_the_box_is_the_bounds_of_the_pixels_the_raster_draws(shape):
    assert _box(shape, size=(40, 30)) == _lit_bounds(shape)


_COORDS = {"x", "x1", "x2", "cx"}, {"y", "y1", "y2", "cy"}


def _shifted(shape: dict, dx: float, dy: float) -> dict:
    """*shape* moved by (dx, dy): every position field and polygon point."""
    xs, ys = _COORDS
    out = {k: (v + dx if k in xs else v + dy if k in ys else v) for k, v in shape.items()}
    if "points" in shape:
        out["points"] = [[px + dx, py + dy] for px, py in shape["points"]]
    return out


@pytest.mark.parametrize("shape", DRAWN.values(), ids=DRAWN.keys())
def test_the_box_keeps_the_part_off_the_top_left_of_the_content(shape):
    # Moved so it starts 3 pixels left of and 2 above the content, the box is the on-canvas lit
    # bounds moved by the same amount: nothing is cut at x = 0 or y = 0 (R7, "before clipping").
    lit = _lit_bounds(shape)
    dx, dy = -(lit["x"] + 3), -(lit["y"] + 2)
    moved = _box(_shifted(shape, dx, dy), size=(40, 30))
    assert moved == {**lit, "x": -3, "y": -2}


def test_a_gradient_with_a_negative_size_reports_its_flipped_rect():
    shape = {"type": "gradient", "x": 12, "y": 9, "w": -10, "h": -6, "from": "red", "to": "blue"}
    assert _box(shape, size=(40, 30)) == {"x": 2, "y": 3, "w": 10, "h": 6} == _lit_bounds(shape)


def test_a_gradient_with_no_colour_at_either_end_has_no_box():
    assert _box({"type": "gradient", "from": "none", "to": "none"}, size=(12, 6)) is None


def test_a_gradient_without_a_rect_covers_the_content():
    shape = {"type": "gradient", "from": "red", "to": "blue"}
    assert _box(shape, size=(12, 6)) == {"x": 0, "y": 0, "w": 12, "h": 6} == _lit_bounds(shape, size=(12, 6))


def test_a_shape_that_paints_nothing_has_no_box():
    assert _box({"type": "rect", "x": 1, "y": 1, "w": 0.2, "h": 3, "fill": "red"}) is None
    assert _box({"type": "rect", "x": 1, "y": 1, "w": 3, "h": 3}) is None
    assert _box({"type": "circle", "cx": 5, "cy": 5, "r": 2}) is None
    assert _box({"type": "text", "x": 1, "y": 1, "text": "Hi", "color": "none"}) is None


# Text that lights no pixel still has a box to select (its lines' nominal extent), pinned here.


def test_blank_text_gets_the_nominal_extent_of_its_lines():
    # 3x5: "   " is 3 glyphs of 3 with 2 gutters = 11 wide, 5 tall; right-aligned it ends just before x.
    shape = {"type": "text", "x": 14, "y": 2, "text": "   ", "color": "#fff", "font": "3x5", "align": "right"}
    assert _box(shape) == {"x": 3, "y": 2, "w": 11, "h": 5}


def test_empty_text_gets_one_glyph_cell_placed_by_its_align():
    left = {"type": "text", "x": 4, "y": 2, "text": "", "color": "#fff", "font": "5x7"}
    assert _box(left) == {"x": 4, "y": 2, "w": 5, "h": 7}
    assert _box({**left, "align": "right"}) == {"x": -1, "y": 2, "w": 5, "h": 7}
    assert _box({**left, "align": "center"}) == {"x": 2, "y": 2, "w": 5, "h": 7}


def test_text_that_lights_keeps_its_lit_box_not_its_nominal_one():
    # "." lights one column of a 5-wide glyph: the box is the lit pixel, not the cell.
    shape = {"type": "text", "x": 4, "y": 2, "text": ".", "color": "#fff", "font": "5x7"}
    assert _box(shape) == _lit_bounds(shape)
    assert _box(shape)["w"] < 5


# --- Every type against the raster, at random (R7: the box is the pixels the raster paints). -----------


def _random_shape(rng: random.Random) -> dict:
    coord = lambda: round(rng.uniform(10, 90), rng.choice([0, 1, 2]))  # noqa: E731
    size = lambda: round(rng.uniform(-25, 25), rng.choice([0, 1]))  # noqa: E731
    paint = lambda: rng.choice(["red", "none", None])  # noqa: E731
    kind = rng.choice(["rect", "circle", "ellipse", "line", "polygon", "text", "gradient"])
    if kind == "rect":
        shape = {
            "type": "rect",
            "x": coord(),
            "y": coord(),
            "w": size(),
            "h": size(),
            "fill": paint(),
            "stroke": paint(),
        }
    elif kind == "circle":
        shape = {
            "type": "circle",
            "cx": coord(),
            "cy": coord(),
            "r": rng.uniform(0, 20),
            "fill": paint(),
            "stroke": paint(),
        }
    elif kind == "ellipse":
        shape = {
            "type": "ellipse",
            "cx": coord(),
            "cy": coord(),
            "rx": rng.uniform(-20, 20),
            "ry": rng.uniform(-20, 20),
            "fill": paint(),
            "stroke": paint(),
        }
    elif kind == "line":
        shape = {
            "type": "line",
            "x1": coord(),
            "y1": coord(),
            "x2": coord(),
            "y2": coord(),
            "stroke": "red",
            "width": rng.randint(1, 16),
        }
    elif kind == "polygon":
        points = [[coord(), coord()] for _ in range(rng.randint(3, 9))]
        shape = {"type": "polygon", "points": points, "fill": paint(), "stroke": paint()}
    elif kind == "text":
        text = rng.choice(["A", "Hi!", "AB\nA", " .\n", "W\nide", "x  y", "", "   ", "\n.", "°C"])
        shape = {
            "type": "text",
            "x": coord(),
            "y": coord(),
            "text": text,
            "color": "#fff",
            "font": rng.choice(["3x5", "5x7"]),
            "align": rng.choice(["left", "center", "right"]),
        }
    else:
        shape = {"type": "gradient", "x": coord(), "y": coord(), "w": size(), "h": size(), "from": "red", "to": "blue"}
    return {k: v for k, v in shape.items() if v is not None}


def test_random_shapes_box_matches_the_raster():
    # Each shape (coordinates 10..90, sizes ±25, some partly below 0) is boxed where it is, and drawn
    # 40 pixels right and down on a 200 x 200 surface so every pixel it lights is on the surface.
    rng = random.Random(2705)
    mismatches = []
    for _ in range(800):
        shape = _random_shape(rng)
        resolved, issues = resolve_canvas(_canvas({"shapes": [shape], "size": [128, 128]}), CONTEXT)
        if issues or not resolved.shapes:
            continue
        lit = _lit_bounds(_shifted(shape, 40, 40), size=(200, 200))
        box = _box(shape, size=(128, 128))
        if shape["type"] == "text" and lit is None:
            continue  # blank text: its nominal extent, pinned by the tests above
        if shape["type"] == "gradient":
            continue  # its rect is boxed from _gradient's own arithmetic; pinned by the gradient tests
        expected = None if lit is None else {**lit, "x": lit["x"] - 40, "y": lit["y"] - 40}
        if box != expected:
            mismatches.append((shape, box, expected))
    assert mismatches == []


def test_a_huge_filled_polygon_gets_its_vertex_bounds():
    # Rows × edges past the budget: the box is the floored vertex hull, a superset of what lights.
    points = [[-1000 + 8 * i, -1000 if i % 2 else 1000] for i in range(250)]
    assert 2001 * len(points) > POLYGON_SCAN_BUDGET
    box = _box({"type": "polygon", "points": points, "fill": "red"})
    assert box == {"x": -1000, "y": -1000, "w": 8 * 249 + 1, "h": 2001}


def test_a_shape_far_off_the_content_is_boxed_without_drawing_it():
    # A radius-1000 circle and a corner-to-corner wide line: exact closed-form boxes.
    assert _box({"type": "circle", "cx": 0, "cy": 0, "r": 1000, "fill": "red"}) == {
        "x": -1000,
        "y": -1000,
        "w": 2000,
        "h": 2000,
    }
    assert _box({"type": "line", "x1": -1024, "y1": -1024, "x2": 1024, "y2": 1024, "stroke": "red", "width": 16}) == {
        "x": -1031,
        "y": -1031,
        "w": 2064,
        "h": 2064,
    }


def test_the_box_is_not_cut_to_the_canvas():
    # The stage draws the part that is off the canvas, so the box keeps it.
    assert _box({"type": "rect", "x": -3, "y": 12, "w": 6, "h": 8, "fill": "red"}) == {"x": -3, "y": 12, "w": 6, "h": 8}
    assert _box({"type": "circle", "cx": 0, "cy": 0, "r": 2, "fill": "red"}) == {"x": -2, "y": -2, "w": 4, "h": 4}


# --- Per canvas: placement, content space and how content pixels land on the panel. ------------------


def test_each_canvas_reports_its_placement_on_the_panel():
    canvas = _canvas({"shapes": []})
    (entry,) = _geometry(canvas)
    placement = canvas_placement(canvas, GRID)
    assert entry["canvas_id"] == "c"
    assert entry["placement"] == {
        "x": placement.x,
        "y": placement.y,
        "width": placement.width,
        "height": placement.height,
        "scale": placement.scale,
    }
    assert (entry["placement"]["width"], entry["placement"]["height"]) == (17, 15)


def test_content_the_canvas_size_fits_one_to_one():
    (entry,) = _geometry(_canvas({"shapes": []}))
    assert entry["content_size"] == [17, 15]
    assert entry["fit"] == {"x": 0, "y": 0, "width": 17, "height": 15}
    assert entry["factor"] == {"x": 1.0, "y": 1.0}


def test_a_smaller_content_size_reports_the_letterbox_fit_the_raster_uses():
    (entry,) = _geometry(_canvas({"size": [4, 2], "shapes": []}))
    assert entry["content_size"] == [4, 2]
    assert entry["fit"] == {"x": 0, "y": 3, "width": 17, "height": 8}
    assert entry["factor"] == {"x": 17 / 4, "y": 8 / 2}
    # The fit is the one fit_nearest draws with: the first lit row of a full-content fill is y = 3.
    resolved, _ = resolve_canvas(_canvas({"size": [4, 2], "background": "#fff"}), {})
    rgba = fit_nearest(rasterize(resolved, 4, 2), 4, 2, 17, 15)
    lit_rows = sorted({i // (17 * 4) for i in range(3, len(rgba), 4) if rgba[i] > 0})
    assert (lit_rows[0], lit_rows[-1] + 1) == (3, 3 + 8)


def test_the_canvas_scale_and_bleed_are_reported():
    (entry,) = _geometry(_canvas({"shapes": []}, scale=2, bleed=["top", "left"]))
    assert entry["placement"]["scale"] == 2
    assert entry["bleed"] == ["top", "left"]
    assert entry["placement"]["x"] == 0  # bled to the panel's left edge


def test_a_canvas_off_the_grid_has_no_placement_and_no_shapes():
    canvas = Canvas.model_validate(
        {"id": "far", "area": {"row": 9, "col": 1, "rows": 1, "cols": 1}, "content": {"shapes": []}}
    )
    (entry,) = _geometry(canvas)
    assert entry["placement"] is None
    assert entry["shapes"] == []


def test_stored_content_says_so():
    (entry,) = _geometry(_canvas({"shapes": []}))
    assert entry["content_from"] == "content"


def test_source_content_reports_its_mapping_but_no_shapes():
    # The source's shapes are not the stored shapes: their indices would point at nothing (R7).
    (entry,) = _geometry(_canvas(source="{{art.canvas}}"))
    assert entry["content_from"] == "source"
    assert entry["content_size"] == [4, 4]
    assert entry["fit"] == {"x": 1, "y": 0, "width": 15, "height": 15}
    assert entry["shapes"] == []


def test_a_failed_source_falls_back_to_the_stored_content():
    (entry,) = _geometry(_canvas({"shapes": []}, source="{{nope.canvas}}"))
    assert entry["content_from"] == "content"


# --- Per drawn instance: index, instance, type, resolved values, box, clipped, skipped. ---------------


def _shapes(*shapes, context=None) -> list[dict]:
    (entry,) = _geometry(_canvas({"shapes": list(shapes)}), context=context)
    return entry["shapes"]


def test_a_bound_field_reports_its_resolved_value_and_box():
    (shape,) = _shapes({"type": "rect", "x": 0, "y": 0, "w": "{{= weather.temp / 10 }}", "h": 2, "fill": "red"})
    assert shape["index"] == 0
    assert shape["instance"] is None
    assert shape["type"] == "rect"
    assert shape["values"]["w"] == 3
    assert shape["values"]["fill"] == "#eb4034"
    assert shape["box"] == {"x": 0, "y": 0, "w": 3, "h": 2}
    assert shape["clipped"] is False
    assert shape["skipped"] is None


@pytest.mark.parametrize(
    ("shape", "filled", "stroked"),
    [
        ({"type": "rect", "x": 0, "y": 0, "w": 2, "h": 2, "fill": "red"}, True, False),
        ({"type": "rect", "x": 0, "y": 0, "w": 2, "h": 2, "stroke": "red"}, False, True),
        ({"type": "rect", "x": 0, "y": 0, "w": 2, "h": 2, "fill": "none", "stroke": "red"}, False, True),
        (
            {"type": "rect", "x": 0, "y": 0, "w": 2, "h": 2, "fill": '{{= IF(weather.temp > 50, "red", "none") }}'},
            False,
            False,
        ),
        ({"type": "circle", "cx": 3, "cy": 3, "r": 2, "fill": "red", "stroke": "blue"}, True, True),
        ({"type": "line", "x1": 0, "y1": 0, "x2": 3, "y2": 0, "stroke": "red"}, False, True),
        ({"type": "text", "x": 0, "y": 0, "text": "A", "color": "red"}, True, False),
        ({"type": "gradient", "from": "red", "to": "none"}, True, False),
        ({"type": "gradient", "from": "none", "to": "blue"}, True, False),
        ({"type": "ellipse", "cx": 4, "cy": 3, "rx": 3, "ry": 2, "fill": "red"}, True, False),
        ({"type": "polygon", "points": [[0, 0], [4, 0], [2, 3]], "fill": "red"}, True, False),
        ({"type": "polygon", "points": [[0, 0], [4, 0], [2, 3]], "stroke": "red"}, False, True),
    ],
    ids=[
        "fill",
        "outline",
        "transparent fill",
        "expression to transparent",
        "both",
        "line",
        "text",
        "gradient",
        "gradient from none",
        "ellipse fill",
        "polygon fill",
        "polygon outline",
    ],
)
def test_each_instance_says_whether_it_fills_and_whether_it_strokes(shape, filled, stroked):
    (entry,) = _shapes(shape)
    assert (entry["filled"], entry["stroked"]) == (filled, stroked)


def test_a_literal_shape_reports_its_geometry_too():
    (entry,) = _shapes({"type": "line", "x1": 1, "y1": 1, "x2": 4, "y2": 1, "stroke": "red", "width": 2})
    assert entry["values"]["width"] == 2
    assert entry["box"] == {"x": 1, "y": 1, "w": 5, "h": 2}


def test_polygon_points_are_resolved():
    (entry,) = _shapes({"type": "polygon", "points": [[0, 0], ["{{weather.temp}}", 1], [2, 5]], "fill": "red"})
    assert entry["values"]["points"] == [[0, 0], [30, 1], [2, 5]]


def test_foreach_reports_one_numbered_instance_per_item():
    shapes = _shapes(
        {"type": "rect", "foreach": "{{scores.items}}", "as": "p", "x": "{{p.index}}", "y": 0, "w": 1, "h": "{{p.v}}"},
        {"type": "rect", "x": 9, "y": 9, "w": 1, "h": 1, "fill": "red"},
    )
    assert [(s["index"], s["instance"]) for s in shapes] == [(0, 0), (0, 1), (0, 2), (1, None)]
    assert [s["values"]["h"] for s in shapes[:3]] == [3, 0, 7]


def test_a_shape_whose_if_is_false_is_reported_skipped():
    (shape,) = _shapes({"type": "rect", "x": 0, "y": 0, "w": 1, "h": 1, "fill": "red", "if": False})
    assert shape["skipped"] == {"reason": "if", "field": None, "message": None}
    assert shape["box"] is None and shape["values"] is None


def test_a_hidden_shape_is_reported_skipped_as_hidden():
    (shape,) = _shapes({"type": "rect", "x": 0, "y": 0, "w": 1, "h": 1, "fill": "red", "hidden": True})
    assert shape["skipped"] == {"reason": "hidden", "field": None, "message": None}
    assert shape["instance"] is None


def test_a_field_that_fails_is_reported_skipped_with_its_field_and_message():
    (shape,) = _shapes({"type": "rect", "x": 0, "y": 0, "w": "{{nope.value}}", "h": 1, "fill": "red"})
    assert shape["skipped"]["reason"] == "error"
    assert shape["skipped"]["field"] == "w"
    assert "#REF" in shape["skipped"]["message"]


def test_a_foreach_that_fails_is_reported_once_for_the_shape():
    (shape,) = _shapes({"type": "rect", "foreach": "{{nope.items}}", "x": 0, "y": 0, "w": 1, "h": 1, "fill": "red"})
    assert (shape["index"], shape["instance"], shape["skipped"]["reason"]) == (0, None, "error")
    assert shape["skipped"]["field"] == "foreach"


def test_a_shape_past_the_content_edge_is_clipped():
    inside, across, outside = _shapes(
        {"type": "rect", "x": 0, "y": 0, "w": 17, "h": 15, "fill": "red"},
        {"type": "rect", "x": 15, "y": 0, "w": 4, "h": 1, "fill": "red"},
        {"type": "rect", "x": -5, "y": 0, "w": 2, "h": 1, "fill": "red"},
    )
    assert (inside["clipped"], across["clipped"], outside["clipped"]) == (False, True, True)
    # The box is not cut to the canvas: the stage draws the part that is off it.
    assert across["box"] == {"x": 15, "y": 0, "w": 4, "h": 1}


def test_clipped_starts_one_pixel_past_each_edge():
    # Content is 17 x 15: a box may end exactly at the edge and still be whole.
    flush, right, bottom, left, top = _shapes(
        {"type": "rect", "x": 15, "y": 13, "w": 2, "h": 2, "fill": "red"},
        {"type": "rect", "x": 15, "y": 0, "w": 3, "h": 1, "fill": "red"},
        {"type": "rect", "x": 0, "y": 13, "w": 1, "h": 3, "fill": "red"},
        {"type": "rect", "x": -1, "y": 5, "w": 2, "h": 1, "fill": "red"},
        {"type": "rect", "x": 5, "y": -1, "w": 1, "h": 2, "fill": "red"},
    )
    assert flush["clipped"] is False
    assert (right["clipped"], bottom["clipped"], left["clipped"], top["clipped"]) == (True, True, True, True)


def test_a_foreach_over_an_empty_list_reports_one_empty_entry():
    empty, plain = _shapes(
        {"type": "rect", "foreach": "{{scores.none}}", "x": 0, "y": 0, "w": 1, "h": 1, "fill": "red"},
        {"type": "rect", "x": 9, "y": 9, "w": 1, "h": 1, "fill": "red"},
        context={**CONTEXT, "scores": {"none": []}},
    )
    assert (empty["index"], empty["instance"]) == (0, None)
    assert empty["skipped"] == {"reason": "empty", "field": None, "message": None}
    assert plain["index"] == 1


def test_a_foreach_that_yields_no_list_is_reported_as_an_error():
    (shape,) = _shapes({"type": "rect", "foreach": "{{weather.temp}}", "x": 0, "y": 0, "w": 1, "h": 1, "fill": "red"})
    assert (shape["instance"], shape["skipped"]["reason"], shape["skipped"]["field"]) == (None, "error", "foreach")
    assert "list" in shape["skipped"]["message"]


def test_a_hidden_shape_past_the_expansion_limit_still_says_hidden():
    many = {"items": list(range(MAX_EXPANDED_SHAPES + 1))}
    shapes = _shapes(
        {"type": "rect", "foreach": "{{many.items}}", "x": 0, "y": 0, "w": 1, "h": 1, "fill": "red"},
        {"type": "rect", "x": 1, "y": 1, "w": 1, "h": 1, "fill": "red", "hidden": True},
        context={"many": many},
    )
    assert shapes[-1]["index"] == 1 and shapes[-1]["skipped"]["reason"] == "hidden"


def test_name_and_hidden_are_not_resolved_values():
    (shape,) = _shapes({"type": "rect", "x": 0, "y": 0, "w": 1, "h": 1, "fill": "red", "name": "Bar"})
    assert "name" not in shape["values"] and "hidden" not in shape["values"]


def test_shapes_past_the_expansion_limit_are_reported_as_limited():
    many = {"items": list(range(MAX_EXPANDED_SHAPES + 5))}
    shapes = _shapes(
        {"type": "rect", "foreach": "{{many.items}}", "x": 0, "y": 0, "w": 1, "h": 1, "fill": "red"},
        {"type": "rect", "x": 1, "y": 1, "w": 1, "h": 1, "fill": "red"},
        context={"many": many},
    )
    drawn = [s for s in shapes if s["skipped"] is None]
    limited = [s for s in shapes if s["skipped"] and s["skipped"]["reason"] == "limit"]
    assert len(drawn) == MAX_EXPANDED_SHAPES
    assert [(s["index"], s["instance"]) for s in limited] == [(0, MAX_EXPANDED_SHAPES), (1, None)]


def test_text_values_carry_the_resolved_text_font_and_align():
    (shape,) = _shapes(
        {
            "type": "text",
            "x": 1,
            "y": 1,
            "text": "T {{weather.temp}}",
            "color": "white",
            "font": "3x5",
            "align": "center",
        }
    )
    assert (shape["values"]["text"], shape["values"]["font"], shape["values"]["align"]) == ("T 30", "3x5", "center")


def test_asking_for_no_geometry_changes_nothing():
    canvas = _canvas({"shapes": [{"type": "rect", "x": 0, "y": 0, "w": 2, "h": 2, "fill": "red"}]})
    with_geometry, _ = render_canvases_on_grid([canvas], GRID, CONTEXT, geometry=[])
    without, _ = render_canvases_on_grid([canvas], GRID, CONTEXT)
    assert with_geometry == without


# --- The editor preview: POST /templates/render ------------------------------------------------------


@pytest.fixture
def api(tmp_path):
    from tests.canvas.test_canvas_api import HALL, PIXOO

    yield from _api(tmp_path, HALL, PIXOO)


def _api(tmp_path, hall, pixoo):
    import json
    import shutil
    from pathlib import Path

    from fastapi.testclient import TestClient

    from src.api_server import app
    from src.plugins.loader import PluginLoader
    from src.settings.service import get_settings_service

    fixture = Path(__file__).parents[1] / "fixtures" / "plugins" / "recording_output"
    root = tmp_path / "plugins"
    shutil.copytree(fixture, root / "recording_output", ignore=shutil.ignore_patterns("__pycache__"))
    manifest_path = root / "recording_output" / "manifest.json"
    manifest = json.loads(manifest_path.read_text("utf-8"))
    manifest["output"].pop("character_set")
    manifest_path.write_text(json.dumps(manifest), "utf-8")
    loader = PluginLoader(plugins_dir=root, external_dirs=[])
    assert loader.load_plugin("recording_output") is not None, loader.load_errors
    get_settings_service().set_boards([hall, pixoo])
    try:
        yield TestClient(app)
    finally:
        loader.unload_plugin("recording_output")


SUN = {
    "id": "sun",
    "area": {"row": 1, "col": 1, "rows": 1, "cols": 2},
    "content": {"shapes": [{"type": "rect", "x": 0, "y": 0, "w": 2, "h": 2, "fill": "red"}]},
}


def _render(client, **body):
    request = {"template": ["HELLO"], "device_type": "panel", "grid_rows": 10, "grid_cols": 16, **body}
    return client.post("/templates/render", json=request)


def test_the_editor_preview_answers_geometry_when_asked(api):
    response = _render(api, board_id="pixoo-1", canvases=[SUN], include_geometry=True)
    assert response.status_code == 200, response.text
    (entry,) = response.json()["canvas_geometry"]
    assert entry["canvas_id"] == "sun"
    assert [s["box"] for s in entry["shapes"]] == [{"x": 0, "y": 0, "w": 2, "h": 2}]


def test_the_editor_preview_leaves_geometry_out_unless_asked(api):
    body = _render(api, board_id="pixoo-1", canvases=[SUN]).json()
    assert "canvas_geometry" not in body


def test_a_split_flap_board_gets_no_geometry(api):
    body = api.post(
        "/templates/render",
        json={"template": ["HELLO"], "board_id": "hall-1", "canvases": [SUN], "include_geometry": True},
    ).json()
    assert "canvas_geometry" not in body


def test_the_preview_echoes_the_request_seq_with_canvases(api):
    body = _render(api, board_id="pixoo-1", canvases=[SUN], include_geometry=True, request_seq=41).json()
    assert body["request_seq"] == 41


def test_the_preview_echoes_the_request_seq_without_canvases(api):
    body = _render(api, request_seq=7).json()
    assert body["request_seq"] == 7


def test_the_preview_echoes_the_request_seq_of_a_blank_template(api):
    body = _render(api, template=[""], request_seq=3).json()
    assert body["request_seq"] == 3


def test_the_preview_leaves_request_seq_out_unless_sent(api):
    assert "request_seq" not in _render(api).json()


@pytest.mark.parametrize("value", [True, "5", 5.0, -1, 2**53], ids=["bool", "string", "float", "negative", "2^53"])
def test_a_request_seq_that_is_not_a_whole_number_in_range_is_refused(api, value):
    assert _render(api, request_seq=value).status_code == 422


def test_the_largest_request_seq_comes_back_unchanged(api):
    assert _render(api, request_seq=2**53 - 1).json()["request_seq"] == 2**53 - 1


def test_the_preview_never_answers_a_page_revision(api):
    # R6: page saves use `revision`; the preview's echo is named apart so nothing reads it as one.
    body = _render(api, board_id="pixoo-1", canvases=[SUN], include_geometry=True, request_seq=5).json()
    assert "revision" not in body


def test_the_live_render_refuses_geometry(api):
    response = api.post(
        "/templates/render/live",
        json={"template": ["HELLO"], "board_id": "pixoo-1", "canvases": [SUN], "include_geometry": True},
    )
    assert response.status_code == 422
    assert "geometry" in response.text.lower()
