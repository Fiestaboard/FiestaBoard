/**
 * Owner decision D2 (BB-E-3): the Explorer opens by default for multi-board
 * (Note array) pages and starts closed for a single Flagship or Note; the
 * reader's toggle is remembered per board kind. Z-7 (FABLE-WALK-5): a
 * FiestaPanel page starts closed too, so its big board keeps the width.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { explorerOpenByDefault, useExplorerOpen } from "@/lib/ide/explorer-pref";

/** The viewport: at least 1280 px wide (an Explorer column beside the template) or narrower. */
function setWide(wide: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: wide && query.includes("min-width: 1280px"),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

const originalMatchMedia = window.matchMedia;
beforeEach(() => {
  localStorage.clear();
  setWide(true);
});
afterEach(() => {
  window.matchMedia = originalMatchMedia;
});

describe("explorerOpenByDefault", () => {
  it.each([
    ["flagship", false],
    ["note", false],
    ["note_array", true],
    ["panel", false],
  ] as const)("%s → %s", (kind, open) => {
    expect(explorerOpenByDefault(kind)).toBe(open);
  });
});

describe("useExplorerOpen", () => {
  it("follows the default for a kind the reader has not toggled", () => {
    expect(renderHook(() => useExplorerOpen("flagship")).result.current[0]).toBe(false);
    expect(renderHook(() => useExplorerOpen("note_array")).result.current[0]).toBe(true);
  });

  // Z-7: Den TV and Frame Art arrived with the Explorer open at 1440 (board 541 → 445 px).
  it("opens a panel page with the Explorer closed when the reader has not chosen", () => {
    expect(renderHook(() => useExplorerOpen("panel")).result.current[0]).toBe(false);
  });

  it("opens a panel page with the Explorer open when the reader left it open", () => {
    localStorage.setItem("fiestaboard_ide_explorer:panel", "open");
    expect(renderHook(() => useExplorerOpen("panel")).result.current[0]).toBe(true);
  });

  it("remembers the reader's toggle for that kind only", () => {
    const { result } = renderHook(() => useExplorerOpen("flagship"));
    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);
    expect(localStorage.getItem("fiestaboard_ide_explorer:flagship")).toBe("open");
    expect(renderHook(() => useExplorerOpen("flagship")).result.current[0]).toBe(true);
    expect(renderHook(() => useExplorerOpen("note")).result.current[0]).toBe(false);
  });

  it("remembers closing it for a kind that opens by default", () => {
    const { result } = renderHook(() => useExplorerOpen("note_array"));
    act(() => result.current[1](false));
    expect(localStorage.getItem("fiestaboard_ide_explorer:note_array")).toBe("closed");
    expect(renderHook(() => useExplorerOpen("note_array")).result.current[0]).toBe(false);
  });

  it("switches to the other kind's choice when the editor moves to a page of another kind", () => {
    localStorage.setItem("fiestaboard_ide_explorer:panel", "closed");
    const { result, rerender } = renderHook(({ kind }) => useExplorerOpen(kind), {
      initialProps: { kind: "flagship" as "flagship" | "panel" },
    });
    act(() => result.current[1](true));
    rerender({ kind: "panel" });
    expect(result.current[0]).toBe(false);
    rerender({ kind: "flagship" });
    expect(result.current[0]).toBe(true);
  });

  it("falls back to the default when storage is unavailable", () => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error("blocked");
    };
    try {
      expect(renderHook(() => useExplorerOpen("note_array")).result.current[0]).toBe(true);
    } finally {
      Storage.prototype.getItem = original;
    }
  });

  // X-4 (a): below 1280 the open Explorer lies over the template, so it never
  // opens there on arrival: not by default, not from a remembered choice.
  it("arrives closed below 1280 for a kind that opens by default (X-4 a)", () => {
    setWide(false);
    expect(renderHook(() => useExplorerOpen("note_array")).result.current[0]).toBe(false);
  });

  it("arrives closed below 1280 even when the reader left it open (X-4 a)", () => {
    localStorage.setItem("fiestaboard_ide_explorer:flagship", "open");
    setWide(false);
    expect(renderHook(() => useExplorerOpen("flagship")).result.current[0]).toBe(false);
  });

  it("does not remember a toggle made below 1280, where the Explorer is an overlay (X-4 a)", () => {
    setWide(false);
    const { result } = renderHook(() => useExplorerOpen("panel"));
    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);
    act(() => result.current[1](false));
    expect(localStorage.getItem("fiestaboard_ide_explorer:panel")).toBeNull();
  });
});
