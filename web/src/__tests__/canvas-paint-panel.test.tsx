// Canvas stage C (Figma 4.15): the phone's palette sheet has its own Clear, so
// pixels can be cleared without putting the brush down (FABLE-2712 must-fix 4).
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { BOARD_SWATCHES, CanvasPaintPanel } from "@/components/canvas-editor/canvas-paint-panel";

const palette = (painted: number, onClear = vi.fn()) =>
  render(
    <CanvasPaintPanel
      touch
      color={BOARD_SWATCHES[0]}
      size={1}
      swatches={BOARD_SWATCHES}
      erasing={false}
      onColor={vi.fn()}
      onSize={vi.fn()}
      onEraser={vi.fn()}
      painted={painted}
      onClear={onClear}
    />,
  );

describe("the phone's palette sheet", () => {
  it("clears the painted pixels from the sheet", () => {
    const onClear = vi.fn();
    palette(3, onClear);
    fireEvent.click(screen.getByRole("button", { name: "Clear pixels" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("offers no Clear with nothing painted", () => {
    palette(0);
    expect(screen.getByRole("button", { name: "Clear pixels" })).toBeDisabled();
  });

  it("starts with the brush's colour pressed (the board's red)", () => {
    palette(0);
    expect(screen.getByRole("button", { name: `Colour ${BOARD_SWATCHES[0]}` })).toHaveAttribute("aria-pressed", "true");
  });
});
