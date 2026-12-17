import { describe, expect, it } from "vitest";

import type { BoardStatus } from "@/lib/api";
import { displayConnection, displayConnectionTone, isBoardOutOfSync } from "@/lib/display-connection";

const health = (reachable: boolean | null, breaker_open = false) => ({
  last_connected_at: null,
  last_update_at: null,
  latency_ms: null,
  last_error_at: null,
  last_error: null,
  reachable,
  breaker_open,
});
const status = (over: Partial<BoardStatus> = {}): BoardStatus => ({
  configured: true,
  paused: false,
  active_page_id: null,
  ...over,
});

describe("displayConnection", () => {
  it("calls a connected output with no reachability probe Online (a FiestaPanel TV has no probe)", () => {
    expect(
      displayConnection({
        status: status({ output_status: { state: "connected", message: "" }, health: health(null) }),
        virtual: true,
      }),
    ).toBe("online");
  });

  // Independent review 2026-12 (P2): "connected" is derived from configuration.
  // A physical board the hub has not reached yet is not Online.
  it("does not call a physical board Online from configuration alone, before any contact", () => {
    const configuredOnly = status({ output_status: { state: "connected", message: "" }, health: health(null) });
    expect(displayConnection({ status: configuredOnly, virtual: false })).toBe("unknown");
    expect(displayConnection({ status: configuredOnly })).toBe("unknown");
    expect(displayConnection({ status: configuredOnly, virtual: true })).toBe("online");
  });

  it("calls a reachable board Online", () => {
    expect(displayConnection({ status: status({ health: health(true) }) })).toBe("online");
  });

  it("never calls an absent health report Online", () => {
    expect(displayConnection({ status: status() })).toBe("unknown");
    expect(displayConnection({})).toBe("unknown");
  });

  it("puts a failed client ahead of everything else", () => {
    expect(displayConnection({ status: status({ error: "bad config", health: health(true) }) })).toBe("notConfigured");
    expect(displayConnection({ status: status({ configured: false }) })).toBe("notConfigured");
  });

  it("says Can't reach when the hub cannot reach it or the breaker is open", () => {
    expect(displayConnection({ status: status({ health: health(false) }) })).toBe("unreachable");
    expect(displayConnection({ status: status({ health: health(true, true) }) })).toBe("unreachable");
  });

  it("orders out of sync, then no viewer, then paused, ahead of Online", () => {
    const connected = status({ output_status: { state: "connected", message: "" } });
    expect(displayConnection({ status: connected, outOfSync: true, viewer: { showing: false } })).toBe("outOfSync");
    expect(displayConnection({ status: connected, viewer: { showing: false } })).toBe("noViewer");
    expect(displayConnection({ status: connected, paused: true })).toBe("paused");
    expect(displayConnection({ status: status({ paused: true }) })).toBe("paused");
  });

  it("calls a panel a signed-in TV is showing Online", () => {
    expect(displayConnection({ status: status(), viewer: { showing: true } })).toBe("online");
  });
});

describe("displayConnectionTone", () => {
  it("matches the Displays list: problems are danger, a panel with no viewer a warning", () => {
    expect(displayConnectionTone("online")).toBe("success");
    expect(displayConnectionTone("unreachable")).toBe("danger");
    expect(displayConnectionTone("notConfigured")).toBe("danger");
    expect(displayConnectionTone("outOfSync")).toBe("danger");
    expect(displayConnectionTone("noViewer")).toBe("warning");
    expect(displayConnectionTone("paused")).toBe("neutral");
    expect(displayConnectionTone("unknown")).toBe("neutral");
  });
});

describe("isBoardOutOfSync", () => {
  it("is out of sync when overwritten or when the read frame differs from the expected one", () => {
    expect(isBoardOutOfSync({ overwritten_at: "2026-01-01T00:00:00Z" })).toBe(true);
    expect(isBoardOutOfSync({ characters: [[1]], expected_characters: [[2]] })).toBe(true);
  });

  it("is in sync when frames match or either is unknown", () => {
    expect(isBoardOutOfSync({ characters: [[1]], expected_characters: [[1]] })).toBe(false);
    expect(isBoardOutOfSync({ characters: null, expected_characters: [[1]] })).toBe(false);
    expect(isBoardOutOfSync(undefined)).toBe(false);
  });
});
