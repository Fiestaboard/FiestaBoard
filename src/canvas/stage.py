"""Resolved geometry for the page editor's canvas stage (canvas stage A0).

The editor edits canvases on the live board ("the stage"). It hit-tests,
outlines and drags shapes in content pixels, and it needs to know where
content pixels land on the panel. For literal shapes it can work that out
itself while a gesture runs; for anything bound to a variable, repeated with
``foreach`` or switched by ``if``, only the hub can resolve it. So the
editor's preview render (``POST /templates/render`` with
``include_geometry``) answers, per canvas, :func:`canvas_geometry`:

- ``placement``: :class:`src.canvas.geometry.CanvasPlacement` as it is.
  Canvas pixel ``(i, j)`` is the panel block at
  ``(x + i·scale, y + j·scale)``, ``scale × scale`` pixels.
- ``content_size``, ``fit`` and ``factor``: content is drawn at its own size
  and fitted, nearest-neighbour and letterboxed, into the canvas pixels
  (:func:`src.canvas.raster.fit_rect`). Canvas column ``fit.x + c``
  (``0 ≤ c < fit.width``) shows content column ``floor(c · content_w / fit.width)``;
  ``factor`` is ``fit.width / content_w`` (and ``y`` likewise).
- ``shapes``: one entry per drawn instance and per skipped shape or
  instance of the *stored* content, in drawing order. Content from a
  ``source`` gets none: its shapes are not the stored ones.

Each shape entry's ``box`` is the bounds of the pixels the raster paints for
that instance, half-open, in content pixels, before clipping to the content
(:func:`shape_box`); ``clipped`` says part of it (or all of it) is outside.
"""

from __future__ import annotations

from typing import Any

from .evaluate import CanvasTrace, ResolvedShape, ShapeTrace
from .geometry import CanvasPlacement, PixelRect
from .models import Canvas
from .raster import fit_rect, paint_bounds

__all__ = ["canvas_geometry", "shape_box"]

#: Types whose interior a fill (or text colour, or gradient) paints; the rest only stroke.
_FILL_FIELDS = {"rect": ("fill",), "circle": ("fill",), "ellipse": ("fill",), "polygon": ("fill",)}


def shape_box(shape: ResolvedShape, size: tuple[int, int]) -> PixelRect | None:
    """The bounds of the pixels *shape* paints on content of *size*, before clipping; ``None`` if none."""
    bounds = paint_bounds(shape, *size)
    return None if bounds is None else PixelRect(*bounds)


def _filled(shape: ResolvedShape) -> bool:
    v = shape.values
    if shape.type == "text":
        return v.get("color") is not None
    if shape.type == "gradient":
        return v.get("from") is not None or v.get("to") is not None
    return any(v.get(name) is not None for name in _FILL_FIELDS.get(shape.type, ()))


def _stroked(shape: ResolvedShape) -> bool:
    return shape.type in ("rect", "circle", "ellipse", "polygon", "line") and shape.values.get("stroke") is not None


def _json_value(value: Any) -> Any:
    """A resolved field as JSON: colours ``#rrggbb`` (``#rrggbbaa`` when not opaque), points as pairs."""
    if isinstance(value, tuple) and len(value) == 4 and all(isinstance(c, int) for c in value):
        r, g, b, a = value
        return f"#{r:02x}{g:02x}{b:02x}" + ("" if a == 255 else f"{a:02x}")
    if isinstance(value, list):
        return [[x, y] for x, y in value]
    return value


def _rect_json(rect: PixelRect) -> dict[str, int]:
    return {"x": rect.x, "y": rect.y, "w": rect.w, "h": rect.h}


def _shape_json(entry: ShapeTrace, size: tuple[int, int]) -> dict[str, Any]:
    out: dict[str, Any] = {"index": entry.index, "instance": entry.instance, "type": entry.type}
    shape = entry.shape
    if shape is None:
        skipped = {"reason": entry.skipped, "field": entry.field, "message": entry.message}
        return {
            **out,
            "values": None,
            "box": None,
            "clipped": False,
            "filled": False,
            "stroked": False,
            "skipped": skipped,
        }
    box = shape_box(shape, size)
    width, height = size
    clipped = box is not None and (box.x < 0 or box.y < 0 or box.x + box.w > width or box.y + box.h > height)
    return {
        **out,
        "values": {name: _json_value(value) for name, value in shape.values.items()},
        "box": None if box is None else _rect_json(box),
        "clipped": clipped,
        "filled": _filled(shape),
        "stroked": _stroked(shape),
        "skipped": None,
    }


def canvas_geometry(
    canvas: Canvas,
    placement: CanvasPlacement | None,
    content_size: tuple[int, int] | None,
    trace: CanvasTrace | None,
) -> dict[str, Any]:
    """One canvas's stage geometry (see the module docstring).

    *placement* ``None`` is a canvas off the grid: no mapping and no shapes.
    *content_size* is the resolved content's drawing size (``None``: no
    content to draw). *trace* is the :class:`CanvasTrace` its resolve filled.
    """
    entry: dict[str, Any] = {
        "canvas_id": canvas.id,
        "bleed": list(canvas.bleed),
        "placement": None,
        "content_from": None,
        "content_size": None,
        "fit": None,
        "factor": None,
        "shapes": [],
    }
    if placement is None:
        return entry
    entry["placement"] = {
        "x": placement.x,
        "y": placement.y,
        "width": placement.width,
        "height": placement.height,
        "scale": placement.scale,
    }
    if trace is not None:
        entry["content_from"] = trace.content_from
    size = content_size or (placement.width, placement.height)
    fit = fit_rect(size[0], size[1], placement.width, placement.height)
    entry["content_size"] = list(size)
    entry["fit"] = {"x": fit.x, "y": fit.y, "width": fit.width, "height": fit.height}
    entry["factor"] = {"x": fit.width / size[0], "y": fit.height / size[1]}
    if trace is not None:
        entry["shapes"] = [_shape_json(shape, size) for shape in trace.shapes]
    return entry
