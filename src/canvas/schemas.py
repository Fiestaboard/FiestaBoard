"""API shapes for canvas output: a rasterised layer and a drawing issue.

``CanvasLayerModel`` is FiestaUI's ``LedBitmapLayer`` JSON
(:meth:`src.canvas.layer.CanvasLayer.to_json`); ``CanvasIssueModel`` is
:meth:`src.canvas.evaluate.CanvasIssue.to_json`. Responses for a
pixel-matrix board carry them (page previews, page sends, what a board
shows); every other board's responses leave them out.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any, Literal

from pydantic import BaseModel, Field

__all__ = ["CanvasGeometryModel", "CanvasIssueModel", "CanvasLayerModel", "issues_json", "layers_json"]


class CanvasLayerModel(BaseModel):
    """One canvas drawn in panel pixels (FiestaUI ``LedBitmapLayer``)."""

    x: int = Field(description="Panel x of the layer's left column.")
    y: int = Field(description="Panel y of the layer's top row.")
    width: int = Field(description="Pixels across.")
    height: int = Field(description="Pixels down.")
    rgba: str = Field(
        description="Base64 of width x height x 4 bytes of straight-alpha RGBA, row-major. A pixel with alpha > 0 "
        "overwrites what the cells drew; alpha 0 is transparent."
    )


class CanvasIssueModel(BaseModel):
    """A problem met drawing a canvas; the canvas still draws (with its stored content, or empty)."""

    canvas_id: str
    path: str = Field(description="Where: ``source``, ``area``, ``background``, ``shapes[3].x``, …")
    message: str


def layers_json(layers: Iterable[Any]) -> list[dict[str, Any]]:
    """``CanvasLayer``s as their JSON form."""
    return [layer.to_json() for layer in layers]


def issues_json(issues: Iterable[Any]) -> list[dict[str, str]]:
    """``CanvasIssue``s as their JSON form."""
    return [issue.to_json() for issue in issues]


# --- Canvas stage geometry (the page editor's preview, ``include_geometry``) -------------------------


class StageRectModel(BaseModel):
    """A half-open pixel rect: ``x``, ``y`` its top-left, ``w × h`` pixels."""

    x: int
    y: int
    w: int
    h: int


class StagePlacementModel(BaseModel):
    """Where a canvas sits on the panel (``CanvasPlacement``): canvas pixel ``(i, j)`` is the panel block at
    ``(x + i·scale, y + j·scale)``, ``scale × scale`` pixels."""

    x: int
    y: int
    width: int = Field(description="Canvas pixels across.")
    height: int = Field(description="Canvas pixels down.")
    scale: int


class StageFitModel(BaseModel):
    """Where content lands inside the canvas pixels, letterboxed: canvas column ``x + c`` shows content column
    ``floor(c · content_w / width)``, and rows likewise."""

    x: int
    y: int
    width: int
    height: int


class StageFactorModel(BaseModel):
    """Canvas pixels per content pixel on each axis (``fit.width / content_w``, ``fit.height / content_h``)."""

    x: float
    y: float


class StageSkipModel(BaseModel):
    """Why a shape (or ``foreach`` instance) drew nothing: ``empty`` is a ``foreach`` over an empty list."""

    reason: Literal["hidden", "if", "error", "limit", "empty"]
    field: str | None = Field(default=None, description="With ``error``: the field that failed.")
    message: str | None = Field(default=None, description="With ``error``: what went wrong.")


class StageShapeModel(BaseModel):
    """One stored shape, or one ``foreach`` instance of it, as the raster resolved it."""

    index: int = Field(description="Position in the canvas's stored ``content.shapes``.")
    instance: int | None = Field(description="The ``foreach`` item's position; null without ``foreach``.")
    type: str
    values: dict[str, Any] | None = Field(
        description="Every resolved field (numbers, ``#rrggbb`` colours or null, text, font, align, points as "
        "[x, y] pairs); null when skipped."
    )
    box: StageRectModel | None = Field(
        description="Bounds of the pixels it paints, in content pixels, half-open, before clipping; null when it "
        "paints nothing. Text that lights no pixel gets its lines' nominal extent; a gradient with one "
        "transparent end gets its whole rect."
    )
    clipped: bool = Field(description="Part or all of the box is outside the content.")
    filled: bool = Field(description="Its interior paints (a fill, a text colour, a gradient).")
    stroked: bool = Field(description="It has an outline (or is a line).")
    skipped: StageSkipModel | None


class CanvasGeometryModel(BaseModel):
    """One canvas's stage geometry (``src.canvas.stage``)."""

    canvas_id: str
    bleed: list[str]
    placement: StagePlacementModel | None = Field(description="Null when the area is off this board's grid.")
    content_from: Literal["content", "source"] | None = Field(
        description="What drew: the stored content, or what ``source`` yielded (then ``shapes`` is empty)."
    )
    content_size: list[int] | None = Field(description="The content's drawing space ``[width, height]``.")
    fit: StageFitModel | None
    factor: StageFactorModel | None
    shapes: list[StageShapeModel]
