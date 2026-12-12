/**
 * FABLE-WALK-6 F6-8: the template card's two segmented controls, Rich | Plain
 * and Names | Values, are one Tab stop each, with the arrows moving inside.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resetChipsShowForTests } from "@/components/tiptap-template-editor/chips-show";
import { ChipsShowSwitch } from "@/components/tiptap-template-editor/components/ChipsShowSwitch";
import { EditorModeSwitch } from "@/components/tiptap-template-editor/components/EditorModeSwitch";

afterEach(() => {
  resetChipsShowForTests();
  window.localStorage.clear();
});

describe("Rich | Plain", () => {
  it("is one Tab stop, on the mode in use", async () => {
    render(
      <>
        <button type="button">Before</button>
        <EditorModeSwitch mode="rich" onModeChange={vi.fn()} />
        <button type="button">After</button>
      </>,
    );
    screen.getByRole("button", { name: "Before" }).focus();
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Rich" })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Rich" })).toHaveFocus();
  });

  it("moves between the modes with the arrows, and Enter picks one", async () => {
    const onModeChange = vi.fn();
    render(<EditorModeSwitch mode="rich" onModeChange={onModeChange} />);
    screen.getByRole("button", { name: "Rich" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("button", { name: "Plain" })).toHaveFocus();
    expect(onModeChange).not.toHaveBeenCalled();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("button", { name: "Rich" })).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}{Enter}");
    expect(onModeChange).toHaveBeenCalledWith("plain");
  });

  it("keeps its stop on Plain when Rich is off", () => {
    render(<EditorModeSwitch mode="rich" baseline onModeChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Rich" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Plain" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Plain" })).toHaveAttribute("tabindex", "0");
  });
});

describe("Names | Values", () => {
  it("is one Tab stop, on the choice in use, with the arrows inside", async () => {
    render(
      <>
        <button type="button">Before</button>
        <ChipsShowSwitch />
      </>,
    );
    screen.getByRole("button", { name: "Before" }).focus();
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Values" })).toHaveFocus();
    await userEvent.tab();
    // Past the segments: the squeezed header's one toggle (hidden by CSS at full width).
    expect(screen.getByRole("button", { name: "Chips show · Values" })).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Values" })).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(screen.getByRole("button", { name: "Names" })).toHaveFocus();
    await userEvent.keyboard("{End}");
    expect(screen.getByRole("button", { name: "Values" })).toHaveFocus();
  });
});
