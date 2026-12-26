/**
 * Settings → Language & time when the hub refuses or has stored a zone the
 * picker does not list (FABLE-2745 walk, B1/B2).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type React from "react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TimeAndDateCard } from "@/components/settings/time-and-date";

import { server } from "./mocks/server";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));

function Wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function stored(timezone: string) {
  server.use(
    http.get("/api/settings/all", () =>
      HttpResponse.json({ general: { timezone, time_format: "12h", date_format: "MM/DD/YYYY" } }),
    ),
  );
}

async function pick(user: ReturnType<typeof userEvent.setup>, search: string, option: RegExp) {
  const input = await screen.findByLabelText("Timezone");
  await user.click(input);
  await waitFor(() => expect(screen.queryAllByRole("option").length).toBeGreaterThan(0), { timeout: 3000 });
  // Replace the shown zone's text in one go, as selecting it and typing would.
  const shown = (input as HTMLInputElement).value.length;
  await user.type(input, search, { initialSelectionStart: 0, initialSelectionEnd: shown });
  await user.click(await screen.findByRole("option", { name: option }, { timeout: 3000 }));
  return input;
}

beforeEach(() => {
  vi.mocked(toast.error).mockClear();
});

describe("TimeAndDateCard", () => {
  it("shows a zone an older version stored, flags it, and lets the user replace it", async () => {
    stored("Europe/Munich");
    const writes: unknown[] = [];
    server.use(
      http.put("/api/config/general", async ({ request }) => {
        const body = await request.json();
        writes.push(body);
        return HttpResponse.json(body);
      }),
    );
    const user = userEvent.setup();
    render(<TimeAndDateCard />, { wrapper: Wrapper });

    expect(await screen.findByText(/Invalid timezone/)).toBeInTheDocument();
    await pick(user, "Berlin", /Europe\/Berlin/);
    await waitFor(() => expect(writes).toEqual([{ timezone: "Europe/Berlin" }]));
  });

  describe("when the hub refuses the zone (422)", () => {
    beforeEach(() => {
      stored("America/New_York");
      server.use(
        http.put("/api/config/general", () =>
          HttpResponse.json(
            {
              detail: [
                {
                  loc: ["body", "timezone"],
                  msg: "Value error, timezone must be an IANA time zone name, such as America/New_York",
                  type: "value_error",
                },
              ],
            },
            { status: 422 },
          ),
        ),
      );
    });

    it("puts the control back on the saved zone", async () => {
      const user = userEvent.setup();
      render(<TimeAndDateCard />, { wrapper: Wrapper });
      await waitFor(() =>
        expect((screen.getByLabelText("Timezone") as HTMLInputElement).value).toMatch(/^America\/New York/),
      );
      const input = await pick(user, "Berlin", /Europe\/Berlin/);
      await waitFor(() => expect((input as HTMLInputElement).value).toMatch(/^America\/New York/));
    });

    it("says so under the control, in words", async () => {
      const user = userEvent.setup();
      render(<TimeAndDateCard />, { wrapper: Wrapper });
      await waitFor(() =>
        expect((screen.getByLabelText("Timezone") as HTMLInputElement).value).toMatch(/^America\/New York/),
      );
      const input = await pick(user, "Berlin", /Europe\/Berlin/);
      expect(
        await screen.findByText("The hub couldn't use Europe/Berlin. Pick another time zone."),
      ).toBeInTheDocument();
      expect(input).toHaveAccessibleDescription(expect.stringContaining("The hub couldn't use Europe/Berlin."));
      const shown = vi.mocked(toast.error).mock.calls.map((call) => String(call[0]));
      expect(shown.some((text) => text.includes('"loc"') || text.includes("["))).toBe(false);
    });
  });
});
