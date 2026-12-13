import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PreviewCutMarkers } from "@/components/complex-editing/preview-cut-markers";

// FABLE-WALK-8 F8-3: on a slow render the card said "Checking line 4…" while
// the board already drew a red "+39 cut off" that the render then changed.
// The board's badge waits on the card's flag.

/** A 6 × 22 stage whose last tile on row 4 is the cut one. */
function stage(): HTMLElement {
  const element = document.createElement("div");
  const tile = document.createElement("div");
  tile.dataset.row = "3";
  tile.dataset.col = "21";
  element.appendChild(tile);
  document.body.appendChild(element);
  return element;
}

const props = {
  overflows: [{ line: 4, columns: 61, maxColumns: 22, cut: 39 }],
  rows: 6,
  cols: 22,
  wrapped: [],
};

describe("PreviewCutMarkers · measuring (F8-3)", () => {
  it("draws the cut badge once the render has measured", () => {
    render(<PreviewCutMarkers stage={stage()} {...props} />);
    expect(screen.getByTestId("preview-cut-marker")).toHaveTextContent("+39 cut off");
  });

  it("draws no cut badge while the render has not measured", () => {
    render(<PreviewCutMarkers stage={stage()} {...props} measuring />);
    expect(screen.queryByTestId("preview-cut-marker")).toBeNull();
  });

  it("draws it when the measuring ends", () => {
    const element = stage();
    const { rerender } = render(<PreviewCutMarkers stage={element} {...props} measuring />);
    rerender(<PreviewCutMarkers stage={element} {...props} measuring={false} />);
    expect(screen.getByTestId("preview-cut-marker")).toHaveTextContent("+39 cut off");
  });
});
