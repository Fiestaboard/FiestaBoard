import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { VariablePickerContent } from "@/components/tiptap-template-editor/components/VariablePickerContent";

import { server } from "./mocks/server";

function TestWrapper({ children }: { children: React.ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

describe("VariablePickerContent", () => {
  const mockOnInsert = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders search input with auto-focus", async () => {
    render(<VariablePickerContent onInsert={mockOnInsert} />, { wrapper: TestWrapper });

    await waitFor(() => {
      const searchInput = screen.getByPlaceholderText("Search variables...");
      expect(searchInput).toBeInTheDocument();
      expect(searchInput).toHaveFocus();
    });
  });

  // X-8 (07c 437:60609) replaced the identifier chips with rows: label · mono
  // id · sample, grouped by integration. These assert the same behaviours on
  // that contract.
  const option = (id: string) => screen.findByRole("option", { name: new RegExp(id.replace(".", "\\.")) });
  const search = () => screen.findByPlaceholderText("Search variables...");

  it("shows all variables without truncation", async () => {
    render(<VariablePickerContent onInsert={mockOnInsert} />, { wrapper: TestWrapper });
    const weather = await screen.findByRole("group", { name: "Weather" });
    expect(within(weather).getAllByRole("option")).toHaveLength(11);
    expect(screen.queryByText(/\+ \d+ more/i)).not.toBeInTheDocument();
  });

  it("filters variables by search query", async () => {
    const user = userEvent.setup();
    render(<VariablePickerContent onInsert={mockOnInsert} />, { wrapper: TestWrapper });
    await user.type(await search(), "temp");
    expect(await option("weather.temperature")).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /datetime\.date/ })).toBeNull();
  });

  it("shows all variables when category name matches search", async () => {
    const user = userEvent.setup();
    render(<VariablePickerContent onInsert={mockOnInsert} />, { wrapper: TestWrapper });
    await user.type(await search(), "weather");
    const weather = await screen.findByRole("group", { name: "Weather" });
    await waitFor(() => expect(within(weather).getAllByRole("option")).toHaveLength(11));
  });

  it("shows no results message when search has no matches", async () => {
    const user = userEvent.setup();
    render(<VariablePickerContent onInsert={mockOnInsert} />, { wrapper: TestWrapper });
    await user.type(await search(), "nonexistentvariable123");
    expect(await screen.findByText("No variable matches “nonexistentvariable123”")).toBeInTheDocument();
  });

  it("calls onInsert when variable is clicked", async () => {
    render(<VariablePickerContent onInsert={mockOnInsert} />, { wrapper: TestWrapper });
    await userEvent.click(await option("weather.temperature"));
    expect(mockOnInsert).toHaveBeenCalledWith("{{weather.temperature}}");
  });

  it("filters case-insensitively", async () => {
    const user = userEvent.setup();
    render(<VariablePickerContent onInsert={mockOnInsert} />, { wrapper: TestWrapper });
    await user.type(await search(), "TEMP");
    expect(await option("weather.temperature")).toBeInTheDocument();
  });

  it("matches partial strings in variable names", async () => {
    const user = userEvent.setup();
    render(<VariablePickerContent onInsert={mockOnInsert} />, { wrapper: TestWrapper });
    await user.type(await search(), "cond");
    expect(await option("weather.condition")).toBeInTheDocument();
  });

  it("renders preview values from metadata", async () => {
    render(<VariablePickerContent onInsert={mockOnInsert} />, { wrapper: TestWrapper });
    // The mock metadata for condition has preview "Sunny".
    expect(within(await option("weather.condition")).getByText("Sunny")).toBeInTheDocument();
  });

  it("orders a plugin's variables by its declared groups", async () => {
    render(<VariablePickerContent onInsert={mockOnInsert} />, { wrapper: TestWrapper });
    // datetime declares Time before Date: time, then date and day.
    const datetime = (await option("datetime.time")).closest<HTMLElement>('[role="group"]')!;
    const ids = within(datetime)
      .getAllByRole("option")
      .map((row) => row.getAttribute("data-variable"));
    expect(ids).toEqual(["datetime.time", "datetime.date", "datetime.day"]);
  });

  it("labels a variable with its description, without the bracketed format", async () => {
    render(<VariablePickerContent onInsert={mockOnInsert} />, { wrapper: TestWrapper });
    expect(within(await option("datetime.time")).getByText("Current time")).toBeInTheDocument();
  });

  it("works with no metadata (backward compat)", async () => {
    server.use(
      http.get("/api/v1/variables", () =>
        HttpResponse.json({ variables: { datetime: ["time", "day_of_week"] }, max_lengths: {} }),
      ),
    );
    render(<VariablePickerContent onInsert={mockOnInsert} />, { wrapper: TestWrapper });
    // No description: the id, humanised, is the label.
    expect(within(await option("datetime.day_of_week")).getByText("Day of week")).toBeInTheDocument();
  });

  it("renders array item fields declared in the map form, with their descriptions", async () => {
    server.use(
      http.get("/api/v1/variables", () =>
        HttpResponse.json({ variables: { mlb: ["games", "games.*.minutes_until_game"] }, max_lengths: {} }),
      ),
      http.get("/api/plugins/mlb/manifest", () =>
        HttpResponse.json({
          id: "mlb",
          name: "MLB",
          version: "1.0.0",
          description: "",
          author: "FiestaBoard",
          settings_schema: {},
          max_lengths: {},
          variables: {
            arrays: {
              games: {
                label_field: "formatted",
                item_fields: {
                  formatted: { description: "Summary line" },
                  minutes_until_game: { description: "Minutes until first pitch", type: "number" },
                },
              },
            },
          },
        }),
      ),
      http.post("/api/displays/raw/batch", () =>
        HttpResponse.json({
          displays: {
            mlb: {
              data: { games: [{ formatted: "NYY @ BOS", minutes_until_game: 15 }] },
              available: true,
              error: null,
            },
          },
        }),
      ),
    );
    const user = userEvent.setup();
    render(<VariablePickerContent onInsert={mockOnInsert} />, { wrapper: TestWrapper });

    await user.click(await screen.findByText("NYY @ BOS"));
    const pill = await screen.findByRole("button", { name: /^minutes_until_game/ });
    await user.hover(pill);

    expect((await screen.findAllByText("Minutes until first pitch")).length).toBeGreaterThan(0);
    await user.click(pill);
    expect(mockOnInsert).toHaveBeenCalledWith("{{mlb.games.0.minutes_until_game}}");
  });

  describe("array variables (#2209)", () => {
    function useGamesFixture() {
      server.use(
        http.get("/api/v1/variables", () =>
          HttpResponse.json({ variables: { mlb: ["games", "games.*.minutes_until_game"] }, max_lengths: {} }),
        ),
        http.get("/api/plugins/mlb/manifest", () =>
          HttpResponse.json({
            id: "mlb",
            name: "MLB",
            version: "1.0.0",
            description: "",
            author: "FiestaBoard",
            settings_schema: {},
            max_lengths: {},
            variables: {
              arrays: {
                games: {
                  label_field: "formatted",
                  item_fields: {
                    formatted: { description: "Summary line" },
                    minutes_until_game: { description: "Minutes until first pitch", type: "number" },
                    extra: { description: "Nested object" },
                  },
                },
              },
            },
          }),
        ),
        http.post("/api/displays/raw/batch", () =>
          HttpResponse.json({
            displays: {
              mlb: {
                data: {
                  games: [
                    { formatted: "NYY @ BOS", minutes_until_game: 15, extra: { a: 1 } },
                    { formatted: "LAD @ SF", minutes_until_game: 90, extra: { a: 2 } },
                  ],
                },
                available: true,
                error: null,
              },
            },
          }),
        ),
      );
    }

    it("shows the current value of an indexed array field on its pill", async () => {
      useGamesFixture();
      const user = userEvent.setup();
      render(<VariablePickerContent onInsert={mockOnInsert} />, { wrapper: TestWrapper });

      await user.click(await screen.findByText("NYY @ BOS"));
      const pill = await screen.findByRole("button", { name: /^minutes_until_game/ });
      expect(within(pill).getByText("15")).toBeInTheDocument();
    });

    it("does not show a preview for non-scalar array field values", async () => {
      useGamesFixture();
      const user = userEvent.setup();
      render(<VariablePickerContent onInsert={mockOnInsert} />, { wrapper: TestWrapper });

      await user.click(await screen.findByText("NYY @ BOS"));
      const pill = await screen.findByRole("button", { name: /^extra/ });
      expect(pill).toHaveTextContent(/^extra$/);
    });

    it("does not nest a second scroll area around the array list", async () => {
      useGamesFixture();
      const { container } = render(<VariablePickerContent onInsert={mockOnInsert} />, { wrapper: TestWrapper });

      const item = await screen.findByText("NYY @ BOS");
      // Only the picker's own list should scroll; a nested max-height
      // scroller clipped expanded indexes without letting them scroll.
      const scrollers: Element[] = [];
      for (let node = item.parentElement; node && node !== container; node = node.parentElement) {
        if (/\boverflow-y-auto\b/.test(node.className) || node.getAttribute("data-slot") === "scroll-area") {
          scrollers.push(node);
        }
      }
      expect(scrollers).toHaveLength(1);
    });
  });
});
