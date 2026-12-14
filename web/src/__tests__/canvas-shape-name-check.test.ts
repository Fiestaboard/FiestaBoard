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

  it("refuses a name on more than one line", () => {
    expect(shapeNameProblem("Top\nbar")).toEqual({ kind: "multiline" });
  });

  it("refuses a name holding a {{…}} value", () => {
    expect(shapeNameProblem("{{weather.temp}}")).toEqual({ kind: "expression" });
  });
});
