/**
 * Which LED previews animate a message change (D7 beyond the editor): the
 * live board on Home and a display's own page play the board's transition
 * (Displays › Transition) while board animations are on; a thumbnail on the
 * Displays list, and a board shown in a dialog, snap. `DevicePreview` is
 * stubbed to record what each surface asks of it.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DisplayLivePreview } from "@/components/displays/display-live-preview";
import { HomeBoard } from "@/components/home/home-board";
import type { BoardInstance } from "@/lib/api";
import type { BoardGeometry } from "@/lib/board-characters-to-template";

import { server } from "./mocks/server";

const seen: Array<{ animate?: boolean; transition?: string | null }> = [];
vi.mock("@/components/device-preview", () => ({
  DevicePreview: (props: { animate?: boolean; transition?: string | null; children: ReactNode }) => {
    seen.push({ animate: props.animate, transition: props.transition });
    return null;
  },
}));

const animationsOn = vi.fn(() => true);
vi.mock("@/hooks/use-board-animations", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/use-board-animations")>("@/hooks/use-board-animations");
  return { ...actual, useBoardAnimationsEnabled: () => animationsOn() };
});

const PANEL = {
  id: "den",
  name: "Den TV",
  device_type: "panel",
  board_color: "black",
  grid_rows: 13,
  grid_cols: 32,
  device_model: "divoom_pixoo64",
  transition: "cascade",
} as unknown as BoardInstance;

function wrap(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{children}</QueryClientProvider>);
}

beforeEach(() => {
  seen.length = 0;
  animationsOn.mockReturnValue(true);
  server.use(
    http.get("/api/board/current-message", () =>
      HttpResponse.json({ message: "HI", characters: [], rows: 1, cols: 2, api_mode: "local" }),
    ),
  );
});

describe("DisplayLivePreview on an LED display", () => {
  it("plays the display's transition on its own page", () => {
    wrap(<DisplayLivePreview board={PANEL} size="md" />);
    expect(seen.at(-1)).toEqual({ animate: true, transition: "cascade" });
  });

  it("snaps on the Displays list's thumbnails", () => {
    wrap(<DisplayLivePreview board={PANEL} size="sm" />);
    expect(seen.at(-1)?.animate).toBe(false);
  });

  it("snaps when board animations are off", () => {
    animationsOn.mockReturnValue(false);
    wrap(<DisplayLivePreview board={PANEL} size="md" />);
    expect(seen.at(-1)?.animate).toBe(false);
  });

  // A paused display is hands-off: read once, never animated (as its
  // split-flap board never runs the loading drum).
  it("snaps a paused display", () => {
    wrap(<DisplayLivePreview board={{ ...PANEL, paused: true }} size="md" />);
    expect(seen.at(-1)?.animate).toBe(false);
  });
});

describe("HomeBoard on an LED display", () => {
  const geometry: BoardGeometry = {
    deviceType: "panel",
    notesWide: 1,
    notesTall: 1,
    gridRows: 13,
    gridCols: 32,
  };

  it("snaps unless its surface animates it", () => {
    wrap(<HomeBoard board={PANEL} geometry={geometry} message="HI" />);
    expect(seen.at(-1)?.animate).toBe(false);
  });

  it("hands an animated surface the board's transition", () => {
    wrap(<HomeBoard board={PANEL} geometry={geometry} message="HI" animate />);
    expect(seen.at(-1)).toEqual({ animate: true, transition: "cascade" });
  });
});
