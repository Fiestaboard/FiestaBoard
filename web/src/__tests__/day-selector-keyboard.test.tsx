import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { DaySelector } from "@/components/day-selector";
import type { DayPattern } from "@/lib/api";

function renderSelector(value: DayPattern = "all") {
  const onChange = vi.fn();
  render(<DaySelector value={value} onChange={onChange} />);
  return { onChange };
}

describe("DaySelector keyboard navigation", () => {
  it("ArrowDown moves selection to the next pattern", async () => {
    const { onChange } = renderSelector("all");
    screen
      .getAllByRole("radio")
      .find((r) => r.getAttribute("aria-checked") === "true")!
      .focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(onChange).toHaveBeenCalledWith("weekdays", undefined);
  });

  it("ArrowRight also moves selection forward", async () => {
    const { onChange } = renderSelector("weekdays");
    screen
      .getAllByRole("radio")
      .find((r) => r.getAttribute("aria-checked") === "true")!
      .focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(onChange).toHaveBeenCalledWith("weekends", undefined);
  });

  it("ArrowUp moves selection to the previous pattern and wraps", async () => {
    const { onChange } = renderSelector("all");
    screen
      .getAllByRole("radio")
      .find((r) => r.getAttribute("aria-checked") === "true")!
      .focus();
    await userEvent.keyboard("{ArrowUp}");
    // From All, Custom starts with every day checked (it used to drop to Monday only).
    expect(onChange).toHaveBeenCalledWith("custom", [
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
      "friday",
      "saturday",
      "sunday",
    ]);
  });

  it("ArrowLeft moves selection backward", async () => {
    const { onChange } = renderSelector("weekends");
    screen
      .getAllByRole("radio")
      .find((r) => r.getAttribute("aria-checked") === "true")!
      .focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(onChange).toHaveBeenCalledWith("weekdays", undefined);
  });

  it("Home jumps to the first pattern", async () => {
    const { onChange } = renderSelector("custom");
    screen
      .getAllByRole("radio")
      .find((r) => r.getAttribute("aria-checked") === "true")!
      .focus();
    await userEvent.keyboard("{Home}");
    expect(onChange).toHaveBeenCalledWith("all", undefined);
  });

  it("End jumps to the last pattern", async () => {
    const { onChange } = renderSelector("all");
    screen
      .getAllByRole("radio")
      .find((r) => r.getAttribute("aria-checked") === "true")!
      .focus();
    await userEvent.keyboard("{End}");
    expect(onChange).toHaveBeenCalledWith("custom", [
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
      "friday",
      "saturday",
      "sunday",
    ]);
  });

  it("ignores unrelated keys", async () => {
    const { onChange } = renderSelector("all");
    screen
      .getAllByRole("radio")
      .find((r) => r.getAttribute("aria-checked") === "true")!
      .focus();
    await userEvent.keyboard("a");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("custom day checkboxes can be toggled on and off", async () => {
    const onChange = vi.fn();
    render(<DaySelector value="custom" customDays={["monday", "tuesday"]} onChange={onChange} />);
    const tuesday = screen.getByRole("checkbox", { name: /tuesday/i });
    await userEvent.click(tuesday);
    expect(onChange).toHaveBeenCalledWith("custom", ["monday"]);

    onChange.mockClear();
    const wednesday = screen.getByRole("checkbox", { name: /wednesday/i });
    await userEvent.click(wednesday);
    // Local state dropped Tuesday on the previous click, so the next emission
    // is just Monday + Wednesday — not all three days.
    expect(onChange).toHaveBeenCalledWith("custom", expect.arrayContaining(["monday", "wednesday"]));
  });

  it("refuses to deselect the last remaining custom day", async () => {
    const onChange = vi.fn();
    render(<DaySelector value="custom" customDays={["monday"]} onChange={onChange} />);
    const monday = screen.getByRole("checkbox", { name: /monday/i });
    await userEvent.click(monday);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("starts Custom from the preset that was showing: Weekdays checks Mon–Fri", async () => {
    const onChange = vi.fn();
    const { rerender } = render(<DaySelector value="weekdays" onChange={onChange} />);
    await userEvent.click(screen.getByRole("radio", { name: /Custom Days/ }));
    const weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday"];
    expect(onChange).toHaveBeenCalledWith("custom", weekdays);
    rerender(<DaySelector value="custom" customDays={onChange.mock.calls[0][1]} onChange={onChange} />);
    const checked = screen
      .getAllByRole("checkbox")
      .filter((box) => (box as HTMLInputElement).checked)
      .map((box) => box.getAttribute("aria-label"));
    expect(checked).toEqual(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]);
  });

  it("starts Custom from Weekends, not from a stale list of an earlier custom rule", async () => {
    const onChange = vi.fn();
    render(<DaySelector value="weekends" customDays={["wednesday"]} onChange={onChange} />);
    await userEvent.click(screen.getByRole("radio", { name: /Custom Days/ }));
    expect(onChange).toHaveBeenCalledWith("custom", ["saturday", "sunday"]);
  });
});
