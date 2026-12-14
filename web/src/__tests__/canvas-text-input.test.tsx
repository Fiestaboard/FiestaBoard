// Canvas stage B (4.13, 4.14): the phone's input row while a text is typed.
import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";

import { CanvasTextInput } from "@/components/canvas-editor/canvas-text-input";

vi.mock("@/components/tiptap-template-editor/components/VariablePickerContent", () => ({
  VariablePickerContent: ({ onInsert }: { onInsert: (v: string) => void }) => (
    <button type="button" onClick={() => onInsert("{{weather.condition}}")}>
      weather.condition
    </button>
  ),
}));

function row(value: string, patch: Partial<Parameters<typeof CanvasTextInput>[0]> = {}) {
  const props = {
    value,
    onChange: vi.fn(),
    onDone: vi.fn(),
    mode: "typing" as const,
    onModeChange: vi.fn(),
    inputRef: createRef<HTMLInputElement>(),
    ...patch,
  };
  render(<CanvasTextInput {...props} />);
  return props;
}

describe("the phone's text input row", () => {
  it("shows a text's last line when its earlier lines came from Source JSON", () => {
    row("A\n\nB");
    expect(screen.getByRole("textbox", { name: "Text" })).toHaveValue("B");
  });

  it("keeps the earlier lines when the last one is typed", () => {
    const props = row("A\n\nB");
    fireEvent.change(screen.getByRole("textbox", { name: "Text" }), { target: { value: "BC" } });
    expect(props.onChange).toHaveBeenLastCalledWith("A\n\nBC");
  });

  it("Enter is Done", () => {
    const props = row("Hi");
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Text" }), { key: "Enter" });
    expect(props.onDone).toHaveBeenCalledTimes(1);
  });

  it("{ opens the variable list", () => {
    const props = row("Hi");
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Text" }), { key: "{" });
    expect(props.onModeChange).toHaveBeenLastCalledWith("list");
  });

  it("a variable picked from the list lands at the caret", async () => {
    const onChange = vi.fn();
    const inputRef = createRef<HTMLInputElement>();
    const base = { value: "Now ok", onChange, onDone: vi.fn(), onModeChange: vi.fn(), inputRef };
    const { rerender } = render(<CanvasTextInput {...base} mode="typing" />);
    const input = screen.getByRole("textbox", { name: "Text" }) as HTMLInputElement;
    input.setSelectionRange(4, 4);
    fireEvent.keyDown(input, { key: "{" });
    rerender(<CanvasTextInput {...base} mode="list" />);
    fireEvent.click(await screen.findByRole("button", { name: "weather.condition" }));
    expect(onChange).toHaveBeenLastCalledWith("Now {{weather.condition}}ok");
  });
});
