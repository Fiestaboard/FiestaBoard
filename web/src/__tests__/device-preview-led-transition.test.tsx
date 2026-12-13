/**
 * An LED preview snaps unless its surface asks it to animate (owner decision
 * D7 for the editor: edits snap, only Replay plays). Left to itself FiestaUI's
 * `DisplayPreview` plays the model's default transition (a flip) on every
 * message change, so an editor preview scrambled through random glyphs on
 * each keystroke. When a surface does animate, the board's own transition
 * choice (Displays › Transition) is the one that plays.
 * `DisplayPreview` is stubbed to record its props.
 */
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DevicePreview } from "@/components/device-preview";
import { ledTransitionPlays } from "@/lib/device-preview";

import { FIESTAPANEL_LED_MATRIX } from "./mocks/fiestapanel-models";

const seen: Array<Record<string, unknown>> = [];
let mounts = 0;

vi.mock("@fiestaboard/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@fiestaboard/ui")>();
  const { useState } = await import("react");
  return {
    ...actual,
    // Records each render's props with the display it rendered into: a new
    // display (a mount) has no earlier picture, so the kit plays nothing.
    DisplayPreview: (props: Record<string, unknown>) => {
      const [display] = useState(() => ++mounts);
      seen.push({ ...props, display });
      return null;
    },
  };
});

beforeEach(() => {
  seen.length = 0;
});

const last = () => seen[seen.length - 1];

describe("DevicePreview's LED transition", () => {
  it("snaps a message change by default", () => {
    render(
      <DevicePreview model={FIESTAPANEL_LED_MATRIX} message="HI">
        <div />
      </DevicePreview>,
    );
    expect(last()).toMatchObject({ transition: "none", message: "HI" });
  });

  it("plays the board's chosen transition when the surface animates", () => {
    render(
      <DevicePreview model={FIESTAPANEL_LED_MATRIX} message="HI" animate transition="cascade">
        <div />
      </DevicePreview>,
    );
    expect(last()).toMatchObject({ transition: "cascade" });
  });

  it("leaves the device's default to the kit when the board chose none", () => {
    render(
      <DevicePreview model={FIESTAPANEL_LED_MATRIX} message="HI" animate transition={null}>
        <div />
      </DevicePreview>,
    );
    expect(last()?.transition).toBeUndefined();
  });

  it("snaps when the surface animates but the board's choice is none", () => {
    render(
      <DevicePreview model={FIESTAPANEL_LED_MATRIX} message="HI" animate transition="none">
        <div />
      </DevicePreview>,
    );
    expect(last()).toMatchObject({ transition: "none" });
  });
});

// The first picture a preview shows lands at once (as Home's split-flap
// board's first paint does, BB-A-2): a page load or a board's first read is
// not a change on the wall. Only changes after it play.
describe("DevicePreview's first picture", () => {
  const at = (message: string | null) => (
    <DevicePreview model={FIESTAPANEL_LED_MATRIX} message={message} animate transition="cascade">
      <div />
    </DevicePreview>
  );

  it("draws the first read on a fresh display, so nothing plays from empty", () => {
    const view = render(at(null));
    view.rerender(at("HI"));
    const empty = seen.find((props) => props.message === null);
    const firstText = seen.find((props) => props.message === "HI");
    expect(firstText?.display).not.toBe(empty?.display);
  });

  it("plays the change after it, on the same display", () => {
    const view = render(at(null));
    view.rerender(at("HI"));
    view.rerender(at("HO"));
    const firstText = seen.find((props) => props.message === "HI");
    expect(last()).toMatchObject({ message: "HO", transition: "cascade", display: firstText?.display });
  });
});

describe("ledTransitionPlays", () => {
  it("is true for a device that can flip and a board on its default", () => {
    expect(ledTransitionPlays(FIESTAPANEL_LED_MATRIX, null)).toBe(true);
  });

  it("is false for a board whose transition is none", () => {
    expect(ledTransitionPlays(FIESTAPANEL_LED_MATRIX, "none")).toBe(false);
  });
});
