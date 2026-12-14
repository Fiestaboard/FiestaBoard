// Canvas stage A0: the editor checks a shape name before it leaves the field,
// with the hub's rules (src/canvas/models.py `_ShapeBase._name`).
import { describe, expect, it } from "vitest";

import { shapeNameProblem } from "@/components/canvas-editor/canvas-field-checks";
import { MAX_SHAPE_NAME } from "@/lib/api";

describe("shapeNameProblem", () => {
  it("takes a name of up to MAX_SHAPE_NAME characters", () => {
    expect(shapeNameProblem("x".repeat(MAX_SHAPE_NAME))).toBeNull();
  });

  it("refuses a name longer than MAX_SHAPE_NAME characters", () => {
    expect(shapeNameProblem("x".repeat(MAX_SHAPE_NAME + 1))).toEqual({ kind: "tooLong", max: MAX_SHAPE_NAME });
  });

  it("counts characters as the hub does, not UTF-16 units", () => {
    expect(shapeNameProblem("☀️".repeat(MAX_SHAPE_NAME / 2))).toBeNull();
    expect(shapeNameProblem("🌞".repeat(MAX_SHAPE_NAME))).toBeNull();
  });

  it("measures the name after trimming it", () => {
    expect(shapeNameProblem(`  ${"x".repeat(MAX_SHAPE_NAME)}  `)).toBeNull();
  });

  it("takes a blank name: it clears the name", () => {
    expect(shapeNameProblem("   ")).toBeNull();
  });

  it.each([
    ["LF", "\n"],
    ["CR", "\r"],
    ["VT", "\v"],
    ["FF", "\f"],
    ["RS", "\x1e"],
    ["NEL", "\x85"],
    ["LS", "\u2028"],
    ["PS", "\u2029"],
  ])("refuses a name broken by %s, as Python's splitlines() would", (_label, inside) => {
    expect(shapeNameProblem(`Top${inside}bar`)).toEqual({ kind: "multiline" });
  });

  it.each([
    ["NUL", "\x00"],
    ["ESC", "\x1b"],
    ["TAB", "\t"],
    ["DEL", "\x7f"],
    ["CSI", "\x9b"],
  ])("refuses a name holding the control character %s", (_label, inside) => {
    expect(shapeNameProblem(`Top${inside}bar`)).toEqual({ kind: "control" });
  });

  it("trims what Python's strip() trims, including NEL and the separators", () => {
    expect(shapeNameProblem("\x85\x1cBar\u2028\x1f")).toBeNull();
  });

  it("keeps a zero-width no-break space, which Python does not trim", () => {
    expect(shapeNameProblem(`\ufeff${"x".repeat(MAX_SHAPE_NAME)}`)).toEqual({ kind: "tooLong", max: MAX_SHAPE_NAME });
  });

  it("refuses a name holding a {{…}} value", () => {
    expect(shapeNameProblem("{{weather.temp}}")).toEqual({ kind: "expression" });
  });
});
