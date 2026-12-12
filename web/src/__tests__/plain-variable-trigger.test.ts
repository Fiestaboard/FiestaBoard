/**
 * FABLE-WALK-4 Y-5: the Plain field reads an open `{{query` the way the rich
 * editor does (X-8), so `{{` opens the same list there.
 */
import { describe, expect, it } from "vitest";

import { plainVariableTrigger } from "@/components/plain-variable-suggestion";

describe("plainVariableTrigger", () => {
  it("reads the open token the caret ends", () => {
    const value = "HELLO {{wea";
    expect(plainVariableTrigger(value, value.length, value.length)).toEqual({ from: 6, to: 11, query: "wea" });
  });

  it("opens on bare braces with an empty query", () => {
    expect(plainVariableTrigger("A {{", 4, 4)).toEqual({ from: 2, to: 4, query: "" });
  });

  it("does not open past a closed token", () => {
    const value = "{{weather.temp}} X";
    expect(plainVariableTrigger(value, value.length, value.length)).toBeNull();
  });

  it("reads only the caret's own line", () => {
    const value = "{{wea\nNEXT";
    expect(plainVariableTrigger(value, value.length, value.length)).toBeNull();
  });

  it("does not open over a selection", () => {
    expect(plainVariableTrigger("A {{wea", 2, 7)).toBeNull();
  });
});
