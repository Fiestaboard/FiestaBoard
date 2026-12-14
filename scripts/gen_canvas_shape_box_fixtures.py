"""Regenerate tests/fixtures/canvas_shape_boxes.json from src/canvas/raster.py.

The canvas stage (A2) resizes shapes on the board. While a drag runs it works
out the shape's box itself, with a TypeScript port of ``paint_bounds`` for the
kinds a handle resizes (web/src/lib/canvas-stage-shapes.ts); when the preview's
answer for that edit arrives it adopts the hub's box. Both suites read this
file, so the port cannot drift from the raster:
tests/canvas/test_shape_box_fixtures.py checks the Python side,
web/src/__tests__/canvas-stage-shapes.test.ts the client.

Text joined the port in canvas stage B: the Text tool draws a text shape's box
and caret while a keystroke is still on its way to the hub. Polygons only
move: a whole-pixel move shifts their box by the same amount, so the stage
moves the hub's box and needs no port for them.

    python scripts/gen_canvas_shape_box_fixtures.py
"""

from __future__ import annotations

import json
from pathlib import Path

from src.canvas.evaluate import ResolvedShape
from src.canvas.raster import paint_bounds

RED = (255, 0, 0, 255)
SIZE = (40, 24)

# (type, values, content size): literal values as the evaluator resolves them.
CASES: list[tuple[str, dict]] = []


def add(kind: str, **values) -> None:
    CASES.append((kind, values))


for fill, stroke in ((RED, None), (None, RED), (RED, RED), (None, None)):
    for x, y, w, h in (
        (2, 3, 10, 4),
        (0, 0, 1, 1),
        (5.5, 2.5, 3, 2),
        (4.4, 1.6, 2.2, 3.5),
        (10, 10, -4, -3),
        (-3, -2, 6, 5),
        (36, 20, 8, 8),
        (3, 3, 0, 4),
        (2.5, 2.5, 0.4, 0.4),
    ):
        add("rect", x=x, y=y, w=w, h=h, fill=fill, stroke=stroke)

for fill, stroke in ((RED, None), (None, RED), (None, None)):
    for cx, cy, r in ((10, 8, 4), (10.5, 8.5, 3), (0, 0, 2), (5, 5, 0.4), (20, 12, 0.6), (7.25, 6.75, 5.5), (3, 3, -2)):
        add("circle", cx=cx, cy=cy, r=r, fill=fill, stroke=stroke)
    for cx, cy, rx, ry in (
        (10, 8, 6, 3),
        (10.5, 8, 2, 5),
        (4, 4, 1, 1),
        (12.3, 7.7, 7.5, 0.5),
        (-2, -2, 5, 4),
        (20, 10, 0, 3),
    ):
        add("ellipse", cx=cx, cy=cy, rx=rx, ry=ry, fill=fill, stroke=stroke)

for stroke in (RED, None):
    for x1, y1, x2, y2, width in (
        (0, 0, 8, 8, 1),
        (8, 2, 0, 6, 1),
        (3, 3, 3, 3, 1),
        (2.9, 1.1, 10.2, 1.9, 1),
        (1, 1, 12, 6, 2),
        (1, 1, 12, 6, 3),
        (5, 5, -4, -2, 4),
        (0, 0, 20, 0, 2.5),
    ):
        add("line", x1=x1, y1=y1, x2=x2, y2=y2, stroke=stroke, width=width)

for start, end in ((RED, RED), (RED, None), (None, None)):
    for x, y, w, h in ((2, 3, 10, 4), (None, None, None, None), (5, 4, None, None), (10, 10, -4, -3), (1.5, 1.5, 3, 3)):
        add("gradient", x=x, y=y, w=w, h=h, angle=90, **{"from": start, "to": end})

# Text: each align (and none) with both faces, odd and even widths, a blank line,
# an empty text, spaces only, lowercase, and text partly off either side.
for font in ("5x7", "3x5"):
    for align in (None, "left", "center", "right"):
        for x, y, text in (
            (4, 2, "ABC"),
            (20, 8, "HELLO"),
            (2.5, 1.5, "HI!"),
            (36, 3, "ABCD"),
            (1, 1, "A\n\nB"),
            (5, 5, ""),
            (5, 5, "  "),
            (10, 4, "abc"),
        ):
            values = {"x": x, "y": y, "text": text, "color": RED, "font": font}
            if align is not None:
                values["align"] = align
            add("text", **values)
    add("text", x=-3, y=0, text="WXYZ", color=RED, font=font)
    add("text", x=4, y=2, text="ABC", color=None, font=font)


def _color(value):
    return None if value is None else "#{:02x}{:02x}{:02x}".format(*value[:3])


def build_cases() -> list[dict]:
    """Every fixture case, as the JSON stores it."""
    cases = []
    for kind, values in CASES:
        box = paint_bounds(ResolvedShape(kind, values), *SIZE)
        cases.append(
            {
                "type": kind,
                "values": {k: _color(v) if isinstance(v, tuple) else v for k, v in values.items()},
                "size": list(SIZE),
                "box": None if box is None else {"x": box[0], "y": box[1], "w": box[2], "h": box[3]},
            }
        )
    return cases


def main() -> None:
    cases = build_cases()
    out = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "canvas_shape_boxes.json"
    out.write_text(json.dumps({"cases": cases}, indent=1) + "\n")
    print(f"wrote {len(cases)} cases to {out}")


if __name__ == "__main__":
    main()
