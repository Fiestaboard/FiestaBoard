/**
 * A panel's viewer URL is what gets opened on the TV; its copy button has to
 * put that URL on the clipboard, and must not claim success when it could not.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "./mocks/server";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), loading: vi.fn() },
  Toaster: () => null,
}));

// Must import after mocking sonner.
import { toast } from "sonner";

import { FiestaPanelSettings } from "@/components/settings/fiestapanel-settings";

const PANEL = {
  id: "abc123def456",
  short_code: 1,
  name: "Living Room TV",
  board_id: "vboard-1",
  screen_diagonal_inches: 55,
  screen_aspect_w: 16,
  screen_aspect_h: 9,
  calibration_scale: 1,
  animations_enabled: true,
  is_display: false,
  backdrop: "wall",
  auto_dim: { enabled: false, start: "22:00", end: "07:00" },
  created_at: "2026-08-25T00:00:00+00:00",
  updated_at: "2026-08-25T00:00:00+00:00",
  device_type: "note_array",
  board_missing: false,
  rows: 12,
  cols: 30,
};

async function renderPanelList() {
  server.use(
    http.get("/api/panels", () => HttpResponse.json({ panels: [PANEL], total: 1 })),
    http.get("/api/settings/hdmi-kiosk", () =>
      HttpResponse.json({ supported: false, status: "unsupported", enabled: null }),
    ),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FiestaPanelSettings />
    </QueryClientProvider>,
  );
  return screen.findByRole("button", { name: "Copy URL" });
}

describe("FiestaPanel viewer URL copy", () => {
  beforeEach(() => vi.clearAllMocks());

  it("copies the URL shown for the panel and confirms it", async () => {
    const user = userEvent.setup();
    await user.click(await renderPanelList());

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("URL copied"));
    const copied = await navigator.clipboard.readText();
    expect(copied).toMatch(/^http/);
    expect(screen.getByText(copied)).toBeInTheDocument();
  });

  it("reports a failed copy instead of confirming it", async () => {
    const user = userEvent.setup();
    const button = await renderPanelList();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("denied"));
    await user.click(button);

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Could not copy the URL"));
    expect(toast.success).not.toHaveBeenCalled();
  });
});
