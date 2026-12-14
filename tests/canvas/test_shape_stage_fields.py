"""Canvas stage A0: the optional shape fields ``name``, ``hidden`` and text ``align``.

Spec: program/status/editor-ux/CANVAS-STAGE-SPEC.md, "Model and backend". Each
field is optional and left out of the stored JSON at its default, so a page
that never uses them stores exactly what it always did.
"""

import pytest
from pydantic import ValidationError

from src.canvas.evaluate import resolve_canvas
from src.canvas.models import Canvas
from src.canvas.raster import rasterize
from src.led.fonts import LED_FONTS
from src.pages.models import Page

W = (255, 255, 255, 255)


def _canvas(*shapes, **content):
    return Canvas.model_validate(
        {
            "id": "c",
            "area": {"row": 1, "col": 1, "rows": 1, "cols": 1},
            "content": {"shapes": list(shapes), **content},
        }
    )


def _rect(**fields):
    return {"type": "rect", "x": 0, "y": 0, "w": 1, "h": 1, "fill": "red", **fields}


def _shape_errors(*shapes):
    with pytest.raises(ValidationError) as exc:
        _canvas(*shapes)
    return exc.value.errors()


def _dumped_shapes(canvas: Canvas) -> list[dict]:
    return canvas.model_dump(by_alias=True, exclude_unset=True)["content"]["shapes"]


# --- name ---------------------------------------------------------------------------------------------


def test_a_shape_name_is_kept_trimmed():
    (shape,) = _dumped_shapes(_canvas(_rect(name="  Progress bar  ")))
    assert shape["name"] == "Progress bar"


def test_a_shape_name_longer_than_40_characters_is_refused_on_its_field():
    (error,) = _shape_errors(_rect(name="x" * 41))
    assert error["type"] == "canvas_field"
    assert error["ctx"] == {"field": "name", "label": "Name"}
    assert error["msg"] == "Name must be 40 characters or fewer"


def test_a_shape_name_of_exactly_40_characters_is_kept():
    (shape,) = _dumped_shapes(_canvas(_rect(name="x" * 40)))
    assert shape["name"] == "x" * 40


def test_a_shape_name_cannot_hold_an_expression():
    (error,) = _shape_errors(_rect(name="{{weather.temp}}"))
    assert error["type"] == "canvas_field"
    assert error["msg"] == "Name is a label and cannot hold a {{…}} value"


def test_a_shape_name_cannot_span_lines():
    (error,) = _shape_errors(_rect(name="Top\nbar"))
    assert error["type"] == "canvas_field"
    assert error["msg"] == "Name must be one line"


@pytest.mark.parametrize(
    "inside",
    ["\r", "\u2028", "\u2029", "\x85", "\x0b", "\x0c", "\x1e"],
    ids=["CR", "LS", "PS", "NEL", "VT", "FF", "RS"],
)
def test_a_shape_name_cannot_hold_any_line_break(inside):
    (error,) = _shape_errors(_rect(name=f"Top{inside}bar"))
    assert error["msg"] == "Name must be one line"


@pytest.mark.parametrize("inside", ["\x00", "\x1b", "\t", "\x7f", "\x9b"], ids=["NUL", "ESC", "TAB", "DEL", "CSI"])
def test_a_shape_name_cannot_hold_a_control_character(inside):
    (error,) = _shape_errors(_rect(name=f"Top{inside}bar"))
    assert error["type"] == "canvas_field"
    assert error["msg"] == "Name cannot hold control characters"


def test_a_shape_name_is_measured_after_trimming():
    (shape,) = _dumped_shapes(_canvas(_rect(name="  " + "x" * 40 + "\n ")))
    assert shape["name"] == "x" * 40


def test_a_blank_shape_name_is_no_name():
    (shape,) = _dumped_shapes(_canvas(_rect(name="   ")))
    assert "name" not in shape


# --- hidden -------------------------------------------------------------------------------------------


def test_hidden_must_be_true_or_false():
    (error,) = _shape_errors(_rect(hidden="yes"))
    assert error["loc"][-1] == "hidden"


def test_hidden_null_is_not_hidden_and_is_left_out():
    (shape,) = _dumped_shapes(_canvas(_rect(hidden=None)))
    assert "hidden" not in shape


def test_hidden_true_is_stored():
    (shape,) = _dumped_shapes(_canvas(_rect(hidden=True)))
    assert shape["hidden"] is True


def test_hidden_false_is_left_out_of_the_stored_shape():
    (shape,) = _dumped_shapes(_canvas(_rect(hidden=False)))
    assert "hidden" not in shape


def test_a_hidden_shape_is_not_drawn():
    resolved, issues = resolve_canvas(_canvas(_rect(hidden=True), _rect(x=1, fill="blue")), {})
    assert issues == []
    assert [s.values["x"] for s in resolved.shapes] == [1.0]


def test_hidden_wins_over_a_true_if():
    resolved, _ = resolve_canvas(_canvas(_rect(hidden=True, **{"if": True})), {})
    assert resolved.shapes == ()


def test_hidden_is_checked_before_foreach_so_a_broken_list_reports_nothing():
    resolved, issues = resolve_canvas(_canvas(_rect(hidden=True, foreach="{{nope.items}}")), {})
    assert resolved.shapes == ()
    assert issues == []


def test_hidden_leaves_the_pixels_under_it_as_they_were():
    resolved, _ = resolve_canvas(_canvas(_rect(w=2, h=2, fill="#fff", hidden=True), background="#000"), {})
    rgba = rasterize(resolved, 2, 2)
    assert rgba == bytes((0, 0, 0, 255)) * 4


# --- align --------------------------------------------------------------------------------------------


def _text(**fields):
    return {"type": "text", "x": 8, "y": 0, "text": "AB\nA", "color": "#fff", "font": "3x5", **fields}


def _lit_columns(shape: dict, width: int = 16, height: int = 11) -> list[list[int]]:
    """Per text line, the columns it lights (its first glyph row through its last)."""
    resolved, issues = resolve_canvas(_canvas(shape), {})
    assert issues == []
    rgba = rasterize(resolved, width, height)
    face = LED_FONTS["3x5"]
    lines = []
    for top in (0, face.glyph_height + face.spacing_y):
        cols = {
            x for y in range(top, top + face.glyph_height) for x in range(width) if rgba[(y * width + x) * 4 + 3] > 0
        }
        lines.append(sorted(cols))
    return lines


def _span(cols: list[int]) -> tuple[int, int]:
    return cols[0], cols[-1]


# R8 (FABLE-CANVAS-STAGE-DESIGN re-review), per line:
#   width  = characters x (glyph width + spacing) - spacing
#   left   = round(x)                 (align left, the default)
#   left   = round(x) - width         (align right: the line ends just before x)
#   left   = round(x) - floor(width/2) (align center)
# 3x5 "A" and "B" light their whole 3-column glyph box with a 1-column gutter,
# so "AB" is 7 columns wide and "A" 3. x = 8.


def test_left_aligned_text_starts_each_line_at_x():
    first, second = _lit_columns(_text())
    assert (_span(first), _span(second)) == ((8, 14), (8, 10))


def test_right_aligned_text_ends_each_line_just_before_x():
    first, second = _lit_columns(_text(align="right"))
    assert (_span(first), _span(second)) == ((1, 7), (5, 7))


def test_centre_aligned_text_starts_each_line_half_its_width_before_x():
    first, second = _lit_columns(_text(align="center"))
    assert (_span(first), _span(second)) == ((5, 11), (7, 9))


def test_align_rounds_x_half_up_before_it_aligns():
    first, _ = _lit_columns(_text(x=7.5, align="right"))
    assert _span(first) == (1, 7)


def test_left_align_is_left_out_of_the_stored_text():
    (shape,) = _dumped_shapes(_canvas(_text(align="left")))
    assert "align" not in shape


def test_align_null_is_left_and_is_left_out():
    (shape,) = _dumped_shapes(_canvas(_text(align=None)))
    assert "align" not in shape


def test_right_align_is_stored():
    (shape,) = _dumped_shapes(_canvas(_text(align="right")))
    assert shape["align"] == "right"


def test_align_must_be_left_center_or_right():
    (error,) = _shape_errors(_text(align="justify"))
    assert error["loc"][-1] == "align"


def test_only_text_has_align():
    errors = _shape_errors(_rect(align="center"))
    assert any(e["loc"][-1] == "align" and e["type"] == "extra_forbidden" for e in errors)


# --- stored pages -------------------------------------------------------------------------------------


def _page(shapes):
    return Page(
        name="Stage",
        type="template",
        template=["HELLO"],
        device_type="panel",
        grid_rows=10,
        grid_cols=16,
        canvases=[{"id": "c", "area": {"row": 1, "col": 1, "rows": 1, "cols": 1}, "content": {"shapes": shapes}}],
    )


def test_a_page_without_the_new_fields_stores_exactly_what_it_did():
    shape = _rect()
    stored = _page([shape]).model_dump(mode="json")["canvases"][0]["content"]["shapes"]
    assert stored == [shape]


def test_a_page_keeps_name_hidden_and_align_through_a_round_trip():
    shapes = [_rect(name="Bar", hidden=True), _text(align="right", name="Temp")]
    stored = _page(shapes).model_dump(mode="json")["canvases"][0]["content"]["shapes"]
    assert stored == shapes
    again = Page.model_validate(_page(shapes).model_dump(mode="json"))
    assert again.model_dump(mode="json")["canvases"][0]["content"]["shapes"] == shapes
