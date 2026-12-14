"""Regenerate tests/fixtures/canvas_placement.json from src/canvas/geometry.py.

The web editor ports ``area_rect`` / ``canvas_placement`` to TypeScript
(web/src/lib/canvas-editing.ts). Both test suites read this file, so the two
implementations cannot drift: tests/canvas/test_placement_fixtures.py checks
the Python side, web/src/__tests__/canvas-placement-port.test.ts the client.

    python scripts/gen_canvas_placement_fixtures.py
"""

from __future__ import annotations

import json
from pathlib import Path

from src.canvas.geometry import area_rect, canvas_placement
from src.canvas.models import Canvas
from src.led.matrix import grid_layout

BOARDS = [
    {"width": 192, "height": 104, "font": "5x7"},  # 32 x 13 cells, no margin
    {"width": 64, "height": 64, "font": "5x7"},  # Pixoo: 10 x 8, origin (2, 0)
    {"width": 64, "height": 64, "font": "3x5"},
    {"width": 128, "height": 32, "font": "5x7"},
    {"width": 101, "height": 51, "font": "3x5"},  # odd sizes: centred margins
]
AREAS = [
    {"row": 1, "col": 1, "rows": 1, "cols": 1},
    {"row": 1, "col": 1, "rows": 7, "cols": 20},  # 119 x 55 on 5x7
    {"row": 4, "col": 1, "rows": 7, "cols": 20},
    {"row": 2, "col": 3, "rows": 3, "cols": 4},
    {"row": 3, "col": 13, "rows": 40, "cols": 40},  # clamped to the grid
    {"row": 99, "col": 1, "rows": 1, "cols": 1},  # off the grid
]
BLEEDS = [[], ["top"], ["left", "bottom"], ["all"]]
SCALES = [1, 2, 3]


def main() -> None:
    cases = []
    for board in BOARDS:
        grid = grid_layout(board["width"], board["height"], board["font"])
        for area in AREAS:
            for bleed in BLEEDS:
                for scale in SCALES:
                    canvas = Canvas.model_validate(
                        {"id": "c", "area": area, "bleed": bleed, "scale": scale, "content": {}}
                    )
                    rect = area_rect(canvas.area, canvas.bleed, grid)
                    placed = canvas_placement(canvas, grid)
                    cases.append(
                        {
                            "board": board,
                            "grid": {
                                "rows": grid.rows,
                                "cols": grid.cols,
                                "origin_x": grid.origin_x,
                                "origin_y": grid.origin_y,
                            },
                            "canvas": {"area": area, "bleed": bleed, "scale": scale},
                            "rect": None if rect is None else {"x": rect.x, "y": rect.y, "w": rect.w, "h": rect.h},
                            "placement": None
                            if placed is None
                            else {
                                "x": placed.x,
                                "y": placed.y,
                                "width": placed.width,
                                "height": placed.height,
                                "scale": placed.scale,
                            },
                        }
                    )
    out = Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "canvas_placement.json"
    out.write_text(json.dumps({"cases": cases}, indent=1) + "\n")
    print(f"{len(cases)} cases -> {out}")


if __name__ == "__main__":
    main()
