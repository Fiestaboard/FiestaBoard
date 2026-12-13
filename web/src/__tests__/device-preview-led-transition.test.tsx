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

vi.mock("@fiestaboard/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@fiestaboard/ui")>();
  return {
    ...actual,
    DisplayPreview: (props: Record<string, unknown>) => {
      seen.push(props);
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

describe("ledTransitionPlays", () => {
  it("is true for a device that can flip and a board on its default", () => {
    expect(ledTransitionPlays(FIESTAPANEL_LED_MATRIX, null)).toBe(true);
  });

  it("is false for a board whose transition is none", () => {
    expect(ledTransitionPlays(FIESTAPANEL_LED_MATRIX, "none")).toBe(false);
  });
});
