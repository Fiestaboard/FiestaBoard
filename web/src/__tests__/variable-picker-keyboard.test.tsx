import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { VariablePickerContent } from "@/components/tiptap-template-editor/components/VariablePickerContent";

// FABLE-WALK-3 X-8 (07c 437:60609 / 437:60758): the picker is a keyboard list
// of human rows. Mock catalog: weather (11 variables, "Current temperature in
// configured units" first) and datetime (time, date, day).

function renderPicker(onInsert = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <VariablePickerContent onInsert={onInsert} />
    </QueryClientProvider>,
  );
  return onInsert;
}

const search = () => screen.findByRole("combobox", { name: "Search variables..." });
const active = () => screen.getAllByRole("option").find((option) => option.getAttribute("aria-selected") === "true");

describe("VariablePickerContent keyboard path (X-8)", () => {
  it("shows a row as label, mono id and sample", async () => {
    renderPicker();
    const row = await screen.findByRole("option", { name: /Current weather condition text/ });
    expect(within(row).getByText("weather.condition")).toHaveClass("font-mono");
    expect(within(row).getByText("Sunny")).toBeInTheDocument();
  });

  it("keeps the sample beside Enter on the initial highlight", async () => {
    renderPicker();
    const row = await screen.findByRole("option", { name: /Current temperature in configured units/ });
    expect(row).toHaveAttribute("aria-selected", "true");
    expect(within(row).getByText("Enter")).toBeInTheDocument();
    expect(within(row).getByText("72")).toBeInTheDocument();
  });

  it("moves only the Enter hint and inserts the variable whose sample is highlighted", async () => {
    const user = userEvent.setup();
    const onInsert = renderPicker();
    const input = await search();
    await user.click(input);
    const first = await screen.findByRole("option", { name: /weather\.temperature/ });
    const next = screen.getByRole("option", { name: /weather\.condition/ });
    expect(first).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowDown}");
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute("aria-activedescendant", next.id);
    expect(next).toHaveAttribute("aria-selected", "true");
    expect(within(first).queryByText("Enter")).toBeNull();
    expect(within(first).getByText("72")).toBeInTheDocument();
    expect(within(next).getByText("Enter")).toBeInTheDocument();
    expect(within(next).getByText("Sunny")).toBeInTheDocument();
    expect(onInsert).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(onInsert).toHaveBeenCalledExactlyOnceWith("{{weather.condition}}");
  });

  it("inserts the filtered token once when the sample itself is tapped", async () => {
    const user = userEvent.setup();
    const onInsert = renderPicker();
    await user.type(await search(), "condition");
    const row = await screen.findByRole("option", { name: /weather\.condition/, selected: true });
    await user.pointer({ keys: "[TouchA]", target: within(row).getByText("Sunny") });
    expect(onInsert).toHaveBeenCalledExactlyOnceWith("{{weather.condition}}");
  });

  it("keeps a variable without a sample selectable after filtering", async () => {
    const user = userEvent.setup();
    const onInsert = renderPicker();
    const input = await search();
    await user.type(input, "condition");
    await screen.findByRole("option", { name: /weather\.condition/, selected: true });
    await user.clear(input);
    await user.type(input, "humidity");
    const row = await screen.findByRole("option", { name: /weather\.humidity/, selected: true });
    expect(row).not.toHaveTextContent("Sunny");
    expect(within(row).getByText("Enter")).toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(onInsert).toHaveBeenCalledExactlyOnceWith("{{weather.humidity}}");
  });

  it("highlights the first match as you type", async () => {
    const user = userEvent.setup();
    renderPicker();
    await user.type(await search(), "time");
    expect(active()).toHaveTextContent("datetime.time");
  });

  it("moves the highlight with the arrow keys and wraps", async () => {
    const user = userEvent.setup();
    renderPicker();
    await user.type(await search(), "d");
    const first = active()?.textContent;
    await user.keyboard("{ArrowUp}");
    const options = screen.getAllByRole("option");
    expect(active()).toBe(options[options.length - 1]);
    await user.keyboard("{ArrowDown}");
    expect(active()?.textContent).toBe(first);
    await user.keyboard("{ArrowDown}");
    expect(active()).toBe(options[1]);
  });

  it("inserts the highlighted variable on Enter", async () => {
    const user = userEvent.setup();
    const onInsert = renderPicker();
    await user.type(await search(), "day");
    await user.keyboard("{Enter}");
    expect(onInsert).toHaveBeenCalledWith("{{datetime.day}}");
  });

  it("says no variable matches and links to Integrations", async () => {
    const user = userEvent.setup();
    renderPicker();
    await user.type(await search(), "zzqx");
    expect(await screen.findByText("No variable matches “zzqx”")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Integrations" })).toHaveAttribute("href", "/integrations");
  });

  it("names the keys in a footer", async () => {
    renderPicker();
    await search();
    const hints = screen.getByTestId("variable-picker-hints");
    expect(hints).toHaveTextContent("move");
    expect(hints).toHaveTextContent("insert");
    expect(hints).toHaveTextContent("close");
  });

  it("fits the viewport: max-height min(560px, 70vh), 400 px wide", async () => {
    renderPicker();
    await search();
    const root = screen.getByTestId("variable-picker");
    expect(root.style.maxHeight).toBe("min(560px, 70vh)");
    expect(root.className).toMatch(/w-\[min\(400px/);
  });
});
