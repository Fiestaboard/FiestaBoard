/**
 * F6-8 (FABLE-WALK-6): a segmented control is one Tab stop, the arrows move
 * inside it (27 Tab stops to the template, four of them two radio-like groups).
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { onRovingKeyDown, rovingTabIndex } from "@/lib/ide/roving-group";

function Segments({ pressed, disabled = [] }: { pressed: string; disabled?: string[] }) {
  return (
    <>
      <button type="button">Before</button>
      <div role="group" aria-label="Mode" onKeyDown={onRovingKeyDown}>
        {["Rich", "Plain", "Other"].map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={pressed === name}
            disabled={disabled.includes(name)}
            tabIndex={rovingTabIndex(pressed === name)}
          >
            {name}
          </button>
        ))}
      </div>
      <button type="button">After</button>
    </>
  );
}

describe("a roving group", () => {
  it("is one Tab stop: the pressed segment", async () => {
    const user = userEvent.setup();
    render(<Segments pressed="Plain" />);
    screen.getByRole("button", { name: "Before" }).focus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Plain" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
  });

  it("moves with the arrows, wrapping, and Home / End go to the ends", async () => {
    const user = userEvent.setup();
    render(<Segments pressed="Rich" />);
    screen.getByRole("button", { name: "Rich" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("button", { name: "Plain" })).toHaveFocus();
    await user.keyboard("{End}");
    expect(screen.getByRole("button", { name: "Other" })).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("button", { name: "Rich" })).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("button", { name: "Other" })).toHaveFocus();
    await user.keyboard("{Home}");
    expect(screen.getByRole("button", { name: "Rich" })).toHaveFocus();
  });

  it("skips a disabled segment", async () => {
    const user = userEvent.setup();
    render(<Segments pressed="Rich" disabled={["Plain"]} />);
    screen.getByRole("button", { name: "Rich" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("button", { name: "Other" })).toHaveFocus();
  });
});
