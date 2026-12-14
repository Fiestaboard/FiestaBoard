// FABLE-2712 nit 16: Layers says why a canvas's shapes can't be edited, with
// the right reason: a variable draws it, or its art is another size.
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CanvasLayersList } from "@/components/canvas-editor/canvas-layers-list";

const list = (blockedReason: "source" | "mismatch") =>
  render(
    <CanvasLayersList
      canvasId="logo"
      shapes={[]}
      pixelsPainted={0}
      selected={null}
      onSelect={vi.fn()}
      onChange={vi.fn()}
      onClearPixels={vi.fn()}
      editable={false}
      blockedReason={blockedReason}
    />,
  );

describe("Layers on a canvas it can't edit", () => {
  it("says a variable draws a source canvas", () => {
    list("source");
    expect(screen.getByText("A variable draws this canvas: its shapes can't be edited here.")).toBeInTheDocument();
  });

  it("says a size-mismatched canvas's art is another size", () => {
    list("mismatch");
    expect(screen.getByText("Its art is another size: match the canvas size to draw on it.")).toBeInTheDocument();
  });
});
