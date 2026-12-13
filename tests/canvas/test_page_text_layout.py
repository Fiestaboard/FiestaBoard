"""Text around canvases (design §3 step 1): ``flow`` spans and ``hide`` blanking, on every board."""

from __future__ import annotations

import pytest

from src.markup import parse_line
from src.pages.models import LineMetadata, Page
from src.pages.service import PageService
from src.pages.storage import PageStorage

PIXELS = {"size": [1, 1], "palette": {"r": "#f00"}, "pixels": ["r"]}
PANGRAM = "THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG"


@pytest.fixture
def service(tmp_path):
    return PageService(storage=PageStorage(storage_file=str(tmp_path / "pages.json")))


def _canvas(row, col, rows, cols, text="flow", cid="c"):
    return {"id": cid, "area": {"row": row, "col": col, "rows": rows, "cols": cols}, "text": text, "content": PIXELS}


def _render(service, template, canvases, meta=None, **kw) -> list[str]:
    page = Page(
        name="P",
        type="template",
        template=template,
        line_metadata=[LineMetadata(**m) for m in meta] if meta else None,
        canvases=canvases,
        **kw,
    )
    result = service.render_page(page, context={})
    assert result.available, result.error
    return result.formatted.split("\n")


def _wrap(n=6, first=None):
    meta = [{"alignment": "left", "wrap": False} for _ in range(n)]
    meta[0] = first or {"alignment": "left", "wrap": True}
    return meta


def test_wrapped_text_flows_left_of_a_canvas_on_the_right(service):
    rows = _render(service, [PANGRAM], [_canvas(1, 15, 3, 8)], _wrap())
    assert rows[0] == "THE QUICK".ljust(14) + " " * 8
    assert rows[1] == "BROWN FOX".ljust(14) + " " * 8
    assert rows[2] == "JUMPS OVER THE" + " " * 8
    assert rows[3] == "LAZY DOG".ljust(22)
    assert all(len(r) == 22 for r in rows)


def test_text_flows_right_of_a_canvas_on_the_left_and_aligns_within_the_span(service):
    rows = _render(service, ["HELLO WORLD"], [_canvas(1, 1, 2, 6)], [{"alignment": "center", "wrap": False}])
    assert rows[0] == " " * 6 + "  HELLO WORLD   "


def test_right_alignment_is_within_the_span(service):
    rows = _render(service, ["HI"], [_canvas(1, 1, 1, 6)], [{"alignment": "right", "wrap": False}])
    assert rows[0] == " " * 20 + "HI"
    rows = _render(service, ["HI"], [_canvas(1, 17, 1, 6)], [{"alignment": "right", "wrap": False}])
    assert rows[0] == " " * 14 + "HI" + " " * 6


def test_wrapped_text_fills_the_left_span_then_the_right_span_then_the_next_row(service):
    rows = _render(service, ["ONE TWO THREE FOUR FIVE"], [_canvas(1, 9, 2, 6)], _wrap())
    assert rows[0] == "ONE TWO ".ljust(8) + " " * 6 + "THREE".ljust(8)
    assert rows[1] == "FOUR".ljust(8) + " " * 6 + "FIVE".ljust(8)


def test_words_are_never_split_a_word_too_wide_for_a_span_moves_on(service):
    # The left span is 3 wide: "ALPHABET" cannot fit it and goes to the 13-wide right span.
    rows = _render(service, ["ALPHABET SOUP TODAY"], [_canvas(1, 4, 1, 6)], _wrap())
    assert rows[0] == " " * 3 + " " * 6 + "ALPHABET SOUP"
    assert rows[1] == "TODAY".ljust(22)


def test_a_line_without_wrap_continues_past_the_canvas_in_the_same_row(service):
    # Was "clips at the span end" (ABCDEFGH, then nothing): Flow showed less
    # than Hide. 07c §4 (498:81611): text skips the canvas cells and goes on.
    rows = _render(service, ["ABCDEFGHIJKLMNOP"], [_canvas(1, 9, 1, 6)], [{"alignment": "left", "wrap": False}])
    assert rows[0] == "ABCDEFGH" + " " * 6 + "IJKLMNOP"


# --- 07c §4 "Hide vs Flow around" (Figma 498:81611): one fixture, both modes ----

LED_A = {"device_type": "panel", "grid_rows": 13, "grid_cols": 32}
ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
LOWER = "abcdefghijklmnopqrstuvwxyz0123"
DIGITS = "0123456789012345678901234567"
FIXTURE = [ALPHA, LOWER, DIGITS]
LEFT = [{"alignment": "left", "wrap": False}] * 3


def _logo(text):
    return [_canvas(1, 8, 2, 6, text=text, cid="logo")]


def test_flow_line_1_fills_columns_1_to_7_then_14_to_32(service):
    rows = _render(service, FIXTURE, _logo("flow"), LEFT, **LED_A)
    assert rows[0] == "ABCDEFG" + " " * 6 + "HIJKLMNOPQRSTUVWXYZ"


def test_flow_line_2_is_cut_only_at_the_board_edge(service):
    rows = _render(service, FIXTURE, _logo("flow"), LEFT, **LED_A)
    assert rows[1] == "abcdefg" + " " * 6 + "hijklmnopqrstuvwxyz"  # "0123" cut at column 32


def test_hide_keeps_every_character_in_its_column(service):
    rows = _render(service, FIXTURE, _logo("hide"), LEFT, **LED_A)
    assert rows[0] == "ABCDEFG" + " " * 6 + "NOPQRSTUVWXYZ".ljust(19)
    assert rows[1] == "abcdefg" + " " * 6 + "nopqrstuvwxyz0123".ljust(19)


def test_a_row_the_canvas_does_not_touch_is_identical_in_both_modes(service):
    flow = _render(service, FIXTURE, _logo("flow"), LEFT, **LED_A)
    hide = _render(service, FIXTURE, _logo("hide"), LEFT, **LED_A)
    assert flow[2] == hide[2] == DIGITS.ljust(32)


def test_flow_never_shows_fewer_characters_than_hide(service):
    flow = _render(service, FIXTURE, _logo("flow"), LEFT, **LED_A)
    hide = _render(service, FIXTURE, _logo("hide"), LEFT, **LED_A)
    for f, h in zip(flow, hide, strict=True):
        assert len(f.replace(" ", "")) >= len(h.replace(" ", ""))


def _flow_report():
    from src.canvas import Canvas, free_spans
    from src.templates.diagnostics import RenderReport
    from src.templates.engine import TemplateEngine

    report = RenderReport()
    TemplateEngine().render_lines(
        FIXTURE,
        context={},
        line_metadata=LEFT,
        device_type="panel",
        grid_rows=13,
        grid_cols=32,
        free_spans=free_spans([Canvas.model_validate(c) for c in _logo("flow")], 13, 32),
        report=report,
    )
    return report.lines


def test_flow_report_measures_line_2_at_36_of_32_columns():
    line_2 = _flow_report()[1]
    assert (line_2.widest, line_2.cut, line_2.rows_shown) == (36, True, 1)


def test_flow_report_counts_the_canvas_cells_a_line_skips():
    line_1 = _flow_report()[0]  # 26 letters + 6 canvas cells: ends exactly at column 32
    assert (line_1.widest, line_1.cut) == (32, False)


def test_several_canvases_shape_each_row(service):
    canvases = [_canvas(1, 1, 1, 4, cid="a"), _canvas(2, 19, 1, 4, cid="b")]
    rows = _render(service, [PANGRAM], canvases, _wrap())
    assert rows[0] == " " * 4 + "THE QUICK BROWN".ljust(18)
    assert rows[1] == "FOX JUMPS OVER THE" + " " * 4
    assert rows[2] == "LAZY DOG".ljust(22)


def test_rows_without_canvases_render_as_before(service):
    template = ["FIRST", "SECOND"]
    plain = _render(service, template, None)
    with_canvas = _render(service, template, [_canvas(6, 1, 1, 22)])
    assert with_canvas[:5] == plain[:5]
    assert with_canvas[5] == " " * 22


# --- hide ----------------------------------------------------------------------


def test_hide_renders_text_as_usual_then_blanks_the_covered_cells_on_split_flap(service):
    rows = _render(service, ["HELLO WORLD", "{63}{63}{63}{63}"], [_canvas(1, 1, 2, 5, text="hide")])
    assert rows[0] == " " * 5 + " WORLD" + " " * 11
    assert rows[1] == " " * 22  # the four tiles were under the canvas


def test_hide_blanks_cells_of_colour_spans_on_an_extended_markup_board(service):
    page = Page(
        name="P",
        type="template",
        template=["{{red:HELLO}} WORLD"],
        canvases=[_canvas(1, 1, 1, 2, text="hide")],
    )
    formatted = service.render_page(page, context={}, extended_markup=True).formatted
    tokens = parse_line(formatted.split("\n")[0], extended_markup=True)
    assert [t.value for t in tokens[:5]] == [" ", " ", "L", "L", "O"]
    assert tokens[0].color is None and tokens[2].color == "red"


def test_hide_blanks_a_narrow_strip_mid_row(service):
    page = Page(name="P", type="template", template=["XXXXXXXXXX"], canvases=[_canvas(1, 3, 1, 2, text="hide")])
    assert service.render_page(page, context={}).formatted.split("\n")[0][:6] == "XX  XX"


def test_a_centred_line_centres_across_the_rows_free_cells(service):
    rows = _render(
        service, ["HI", "", DIGITS], _logo("flow"), [{"alignment": "center", "wrap": False}, *LEFT[1:]], **LED_A
    )
    # 26 free cells, 24 to spare: 12 before "HI" (7 left of the canvas, 5 after it).
    assert rows[0] == " " * 7 + " " * 6 + " " * 5 + "HI" + " " * 12


def test_flow_report_names_the_line_that_stops_a_wrap(service):
    from src.canvas import Canvas, free_spans
    from src.templates.diagnostics import RenderReport
    from src.templates.engine import TemplateEngine

    report = RenderReport()
    TemplateEngine().render_lines(
        ["ONE TWO THREE FOUR FIVE SIX", "FOOTER"],
        context={},
        line_metadata=[{"alignment": "left", "wrap": True}, {"alignment": "left", "wrap": False}],
        device_type="flagship",
        free_spans=free_spans([Canvas.model_validate(_canvas(1, 9, 1, 6))], 6, 22),
        report=report,
    )
    first = report.lines[0]
    assert (first.rows_shown, first.rows_wanted, first.clip, first.clip_line) == (1, 2, "stopped_by_line", 2)
    assert first.hidden == ["FOUR FIVE SIX"]  # row 1 holds "ONE TWO" | "THREE"


def test_flow_report_gives_an_empty_line_beside_a_column_1_canvas_no_width():
    from src.canvas import Canvas, free_spans
    from src.templates.diagnostics import RenderReport
    from src.templates.engine import TemplateEngine

    report = RenderReport()
    TemplateEngine().render_lines(
        ["", "X"],
        context={},
        line_metadata=[{"alignment": "left", "wrap": False}] * 2,
        device_type="flagship",
        free_spans=free_spans([Canvas.model_validate(_canvas(1, 1, 2, 6))], 6, 22),
        report=report,
    )
    assert report.lines[0].widest == 0
