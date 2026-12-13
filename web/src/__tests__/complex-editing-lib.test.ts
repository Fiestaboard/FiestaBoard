import { describe, expect, it } from "vitest";

import {
  applyWrapPlans,
  bandPartName,
  BIG_BOARD_MAX_FIT_COLUMNS,
  boardBreaks,
  boardWrapRows,
  deriveRowBands,
  duplicateBand,
  isBigBoard,
  lineOverflows,
  longestVariable,
  measuredNowWidth,
  moveBand,
  noteSeamMarks,
  overflowCutText,
  rowsPastBoard,
  seamStraddles,
  splitOverflows,
  stoppedDataWraps,
  templateGrid,
  usedLineCount,
  wrapAgain,
  wrapCutShort,
  wrapPlan,
  wrapRowCount,
} from "@/lib/complex-editing";

describe("isBigBoard", () => {
  it("is false for boards that fit the desktop preview at Tile sm", () => {
    expect(isBigBoard({ rows: 6, cols: 22 })).toBe(false);
    expect(isBigBoard({ rows: 12, cols: BIG_BOARD_MAX_FIT_COLUMNS })).toBe(false);
  });

  it("is true past the Tile sm fit or past 12 rows", () => {
    expect(isBigBoard({ rows: 24, cols: 96 })).toBe(true);
    expect(isBigBoard({ rows: 6, cols: BIG_BOARD_MAX_FIT_COLUMNS + 1 })).toBe(true);
    expect(isBigBoard({ rows: 13, cols: 22 })).toBe(true);
  });
});

// FABLE-WALK-4 Y-4 (07c 445:69216, 445:72720): the template reads like the
// board. Cell pitch = floor(text column ÷ columns), clamped 10–22 px, tile =
// pitch − 2; the gutter is 20 px of line numbers, 96 px with band labels while
// the text column still holds columns × 10 px, else a 12 px rail.
describe("templateGrid (Y-4)", () => {
  it("gives a board wider than 22 columns one cell per character", () => {
    // 600 − 20 (numbers) − 8 (gap) = 572 → 16 px pitch, 14 px tiles.
    expect(templateGrid({ width: 600, cols: 34, bands: false })).toEqual({
      pitch: 16,
      tile: 14,
      lane: "none",
      gutter: 20,
    });
  });

  it("labels bands in a 96 px gutter while the text column still holds columns × 10 px", () => {
    expect(templateGrid({ width: 600, cols: 34, bands: true })).toMatchObject({ lane: "wide", gutter: 96, pitch: 14 });
  });

  it("narrows the bands to a 12 px rail when labels would squeeze the text under columns × 10 px", () => {
    // 400 − 96 − 8 = 296 < 340, so the rail: 400 − 32 − 8 = 360 → 10 px pitch, 8 px tiles.
    expect(templateGrid({ width: 400, cols: 34, bands: true })).toEqual({
      pitch: 10,
      tile: 8,
      lane: "rail",
      gutter: 32,
    });
  });

  it("clamps the pitch to 10–22 px", () => {
    expect(templateGrid({ width: 1200, cols: 30, bands: false }).pitch).toBe(22);
    expect(templateGrid({ width: 200, cols: 34, bands: false }).pitch).toBe(10);
  });

  it("leaves a board of 22 columns or fewer to the text's own spacing", () => {
    expect(templateGrid({ width: 600, cols: 22, bands: false })).toMatchObject({ pitch: null, tile: null });
  });

  // FABLE-WALK-6 F6-8: the band lane is as wide as its longest label, so
  // `countdown` reads whole (it was cut at 48 of 51 px in the 96 px gutter).
  it("widens the labelled gutter to fit the longest band label", () => {
    // 20 numbers + 28 of band chrome + 51 label = 99 px.
    expect(templateGrid({ width: 600, cols: 34, bands: true, labelWidth: 51 })).toMatchObject({
      lane: "wide",
      gutter: 99,
    });
    expect(templateGrid({ width: 600, cols: 34, bands: true, labelWidth: 30 })).toMatchObject({ gutter: 96 });
  });

  it("falls back to the rail when the wider label lane would squeeze the text", () => {
    // 450 − 96 − 8 = 346 ≥ 340, but 450 − 128 − 8 = 314 < 340.
    expect(templateGrid({ width: 450, cols: 34, bands: true, labelWidth: 80 })).toMatchObject({
      lane: "rail",
      gutter: 32,
    });
  });

  it("draws no grid before the card is measured", () => {
    expect(templateGrid({ width: 0, cols: 34, bands: true })).toMatchObject({ pitch: null, lane: "rail" });
  });
});

describe("bandPartName (W-10)", () => {
  it("names a run for its first data part: integration, formula, colour", () => {
    expect(bandPartName(["COUNTDOWN: {{countdown.days}}"])).toBe("countdown");
    expect(bandPartName(["{{date_time.day_of_week}}"])).toBe("date_time");
    expect(bandPartName(["{{weather:home.temp|pad:3}}"])).toBe("weather");
    expect(bandPartName(["{{news.headline|wrap}}"])).toBe("news");
    expect(bandPartName(["{{ rss.title | wrap }}"])).toBe("rss");
    expect(bandPartName(["TONIGHT", '{{= "LUNCH: " & random.pick }}'])).toBe("random");
    expect(bandPartName(['{{= FOREACH(FILTER(x, y), "z") }}'])).toBe("FOREACH");
  });

  // FABLE-WALK-4 Y-4 (07c 445:69216): a colour run is what the row shows, not
  // a data part; a band over Frame Art's border only repeated the tiles.
  it("is null for colour tiles and character codes: they are not data", () => {
    expect(bandPartName(["{{red}}{{orange}}"])).toBeNull();
    expect(bandPartName(["{red} NOW POURING"])).toBeNull();
    expect(bandPartName(["{63}{64}"])).toBeNull();
  });

  it("is null for plain text, spacing and wrapped text", () => {
    expect(bandPartName(["DEN TV · FAMILY BOARD"])).toBeNull();
    expect(bandPartName(["A{{fill_space}}B", "{{HELLO THERE|wrap}}"])).toBeNull();
  });
});

describe("deriveRowBands", () => {
  it("bands no colour run (Y-4: Frame Art's border is tiles, not data)", () => {
    const edge = "{{blue}}".repeat(34);
    expect(deriveRowBands([edge, "{{blue}}" + " ".repeat(32) + "{{blue}}", edge], 3)).toEqual([]);
  });

  it("bands only the runs of non-blank rows that hold data, named for the part (W-10)", () => {
    const bands = deriveRowBands(
      ["HEADER", "", "A {{weather.temp}}", "B", "C", "", "", "TICKER", "{{red}}", "OVER {{x.y}}"],
      10,
    );
    expect(bands.map((b) => [b.label, b.name])).toEqual([
      ["weather", "weather"],
      ["x", "x"],
    ]);
    expect(new Set(bands.map((b) => b.id)).size).toBe(2);
  });

  it("spans exactly the rows its parts are on, not the whole run (X-5)", () => {
    const bands = deriveRowBands(
      ["TONIGHT", '{{= "LUNCH: " & random.pick }}', "", "{{a.x}}", "PLAIN", "{{a.y}}", "END"],
      7,
    );
    expect(bands.map((b) => [b.start, b.end])).toEqual([
      [2, 2],
      [4, 6],
    ]);
  });

  it("shortens a long part name for the gutter and keeps it whole for the tooltip", () => {
    const [band] = deriveRowBands(["{{date_time_long_name.day}}"], 1);
    expect(band.label).toBe("date_time_lo…");
    expect(band.name).toBe("date_time_long_name");
  });

  it("returns nothing for an empty or plain-text template", () => {
    expect(deriveRowBands(["", "  ", ""], 3)).toEqual([]);
    expect(deriveRowBands(["HELLO", "", "WORLD"], 3)).toEqual([]);
  });
});

const state = (lines: string[]) => ({
  lines,
  alignments: lines.map((_, i) => (i % 2 ? "left" : "center") as "left" | "center"),
  wraps: lines.map((_, i) => i === 0),
});

describe("moveBand", () => {
  // Bands are data rows (W-10).
  const lines = ["{{h.x}}", "", "{{a1.x}}", "{{a2.x}}", "", "{{b1.x}}"];
  const bands = deriveRowBands(lines, 6);

  it("swaps a band with the band above, keeping the gap and per-line metadata", () => {
    const s = state(lines);
    const next = moveBand(s, bands, bands[1].id, "up")!;
    expect(next.lines).toEqual(["{{a1.x}}", "{{a2.x}}", "", "{{h.x}}", "", "{{b1.x}}"]);
    expect(next.alignments).toEqual([
      s.alignments[2],
      s.alignments[3],
      s.alignments[1],
      s.alignments[0],
      s.alignments[4],
      s.alignments[5],
    ]);
    expect(next.wraps).toEqual([false, false, false, true, false, false]);
    expect(s.lines).toEqual(lines);
  });

  it("swaps with the band below", () => {
    const next = moveBand(state(lines), bands, bands[1].id, "down")!;
    expect(next.lines).toEqual(["{{h.x}}", "", "{{b1.x}}", "", "{{a1.x}}", "{{a2.x}}"]);
  });

  it("returns null at the edges or for an unknown band", () => {
    expect(moveBand(state(lines), bands, bands[0].id, "up")).toBeNull();
    expect(moveBand(state(lines), bands, bands[2].id, "down")).toBeNull();
    expect(moveBand(state(lines), bands, "nope", "up")).toBeNull();
  });
});

describe("duplicateBand", () => {
  it("inserts a copy after the band when trailing blank rows can absorb it", () => {
    const lines = ["{{a1.x}}", "{{a2.x}}", "", "{{b.x}}", "", "", "", ""];
    const bands = deriveRowBands(lines, 8);
    const next = duplicateBand(state(lines), bands, bands[0].id, 8)!;
    expect(next.lines).toEqual(["{{a1.x}}", "{{a2.x}}", "", "{{a1.x}}", "{{a2.x}}", "", "{{b.x}}", ""]);
    expect(next.lines).toHaveLength(8);
    expect(next.wraps.slice(0, 5)).toEqual([true, false, false, true, false]);
  });

  it("refuses when the board has no room", () => {
    const lines = ["{{a1.x}}", "{{a2.x}}", "", "{{b.x}}"];
    const bands = deriveRowBands(lines, 4);
    expect(duplicateBand(state(lines), bands, bands[0].id, 4)).toBeNull();
    expect(duplicateBand(state(lines), bands, "missing", 4)).toBeNull();
  });
});

describe("lineOverflows", () => {
  it("keeps only hub line_too_long problems with a measured length", () => {
    expect(
      lineOverflows(
        {
          valid: false,
          cols: 22,
          rows: 6,
          errors: [
            { line: 4, column: 22, message: "too long", code: "line_too_long", max_length: 24 },
            { line: 2, column: 0, message: "unknown", code: "unknown_field", max_length: null },
            { line: 5, column: 22, message: "too long", code: "line_too_long", max_length: null },
          ],
        },
        22,
      ),
    ).toEqual([{ line: 4, columns: 24, maxColumns: 22, cut: 2 }]);
  });

  it("is empty without a response", () => {
    expect(lineOverflows(undefined, 22)).toEqual([]);
  });
});

describe("noteSeamMarks", () => {
  it("marks every column seam of a note array", () => {
    expect(noteSeamMarks(3, "SEAM").map((m) => [m.type, m.column, m.label])).toEqual([
      ["seam", 15, "SEAM"],
      ["seam", 30, "SEAM"],
    ]);
    expect(noteSeamMarks(1, "SEAM")).toEqual([]);
  });
});

describe("seamStraddles", () => {
  it("finds words that run across a Note's column seam", () => {
    const row1 = "GOOD MORNING   FROM ROSA'S".padEnd(30);
    const row2 = "CAPPUCCINO 4.7".padEnd(14) + "5MOCHA".padEnd(16);
    expect(seamStraddles([row1, row2], 2)).toEqual([{ row: 2, column: 15, word: "4.75MOCHA" }]);
  });

  it("is empty for a single Note wide array", () => {
    expect(seamStraddles(["ABCDEFGHIJKLMNOPQRS"], 1)).toEqual([]);
  });
});

describe("usedLineCount (BB-E-18)", () => {
  it("counts rows up to the last one with content", () => {
    expect(usedLineCount(["HELLO", "", "", "", "", ""])).toBe(1);
    expect(usedLineCount(["", "", "MIDDLE", "  ", ""])).toBe(3);
    expect(usedLineCount(["A", "", "B"])).toBe(3);
  });

  it("is zero for an empty template", () => {
    expect(usedLineCount([])).toBe(0);
    expect(usedLineCount(["", " ", ""])).toBe(0);
  });
});

describe("rowsPastBoard (W-1)", () => {
  it("keeps the hub's beyond_board problems in its own words", () => {
    expect(
      rowsPastBoard({
        valid: false,
        cols: 22,
        rows: 6,
        errors: [
          { line: 4, column: 22, message: "too long", code: "line_too_long", max_length: 24 },
          {
            line: 5,
            column: 0,
            message: "Line 5 wraps past the board's 6 rows · 1 row won't show",
            code: "beyond_board",
            max_length: null,
          },
        ],
      }),
    ).toEqual([{ line: 5, message: "Line 5 wraps past the board's 6 rows · 1 row won't show", kind: "beyond_board" }]);
    expect(rowsPastBoard(undefined)).toEqual([]);
  });

  // FABLE-2659: a wrap a line typed below stops short loses rows the same way.
  it("keeps a wrap stopped by a line below as its own kind", () => {
    expect(
      rowsPastBoard({
        valid: false,
        cols: 22,
        rows: 6,
        errors: [
          {
            line: 4,
            column: 0,
            message: "Line 4 wraps into line 5 · 2 rows won't show",
            code: "wrap_stopped",
            max_length: null,
          },
        ],
      }),
    ).toEqual([{ line: 4, message: "Line 4 wraps into line 5 · 2 rows won't show", kind: "wrap_stopped" }]);
  });
});

const KITCHEN = ["THIS LINE IS MUCH TOO LONG FOR THE KITCHEN", "LUNCH AT NOON", "", "BACK BY 2", "", ""];

describe("wrapRowCount (X-1)", () => {
  it("counts the rows a word wrap takes at the board's width", () => {
    expect(wrapRowCount(KITCHEN[0], 22)).toBe(2);
    expect(wrapRowCount("LUNCH AT NOON TODAY FOR EVERYONE IN THE OFFICE", 22)).toBe(3);
    expect(wrapRowCount("SHORT", 22)).toBe(1);
  });

  it("counts a colour tile as one column", () => {
    // 21 tiles: fits one row although the markup is 27 characters.
    expect(wrapRowCount("{red}{red}{red} HELLO THERE HI", 22)).toBe(1);
  });
});

describe("overflowCutText (X-1)", () => {
  it("quotes the characters past the board's width", () => {
    expect(overflowCutText(KITCHEN[0], 22)).toBe("LONG FOR THE KITCHEN");
  });

  it("keeps the last 24 characters of a long cut", () => {
    expect(overflowCutText("A LONG MORNING NOTE THAT SAYS WELCOME TO EVERYONE IN THE OFFICE", 22)).toBe(
      "WELCOME TO EVERYONE IN THE OFFICE".slice(-24).trim(),
    );
  });

  it("has nothing to quote for a line with a variable", () => {
    expect(overflowCutText("{{news.headline}} AND MUCH MORE TEXT HERE", 22)).toBeNull();
  });
});

describe("wrapPlan (X-1)", () => {
  it("pushes the lines below down when blank rows elsewhere make room", () => {
    const plan = wrapPlan(KITCHEN, [], 1, 6, 22);
    expect(plan).toMatchObject({ line: 1, rowsNeeded: 2, insert: 1, fits: true, needsRows: 4 });
    expect(plan.moved).toEqual({ from: 2, to: 4, rows: 1, direction: "down" });
  });

  it("counts every blank row on the board, not only the rows right below the line", () => {
    // The walk's page: text right under line 1, blanks at 3, 5 and 6.
    const lines = ["THIS LINE IS MUCH TOO LONG FOR THE KITCHEN TODAY AT TEN", "LUNCH AT NOON", "", "X", "", ""];
    const plan = wrapPlan(lines, [], 1, 6, 22);
    expect(plan.rowsNeeded).toBe(3);
    expect(plan.fits).toBe(true);
  });

  it("uses blank rows directly below without moving anything", () => {
    const plan = wrapPlan([KITCHEN[0], "", "LUNCH", "", "", ""], [], 1, 6, 22);
    expect(plan).toMatchObject({ insert: 0, fits: true, moved: null });
  });

  it("pulls the line up when the only blank rows are above it", () => {
    const lines = ["", "", "", "HELLO WORLD", "LUNCH AT NOON TODAY FOR EVERYONE IN THE OFFICE", ""];
    const plan = wrapPlan(lines, [], 5, 6, 22);
    expect(plan.fits).toBe(true);
    expect(plan.moved).toEqual({ from: 4, to: 5, rows: 1, direction: "up" });
  });

  it("is refused only when the board is full, with the rows it needs", () => {
    const full = [KITCHEN[0], "B", "C", "D", "E", "F"];
    expect(wrapPlan(full, [], 1, 6, 22)).toMatchObject({ fits: false, needsRows: 7 });
  });

  it("never counts a row with text below as free, even one that may render blank", () => {
    const plan = wrapPlan([KITCHEN[0], "{{weather.alert}}", "", "", "", ""], [], 1, 6, 22);
    expect(plan.insert).toBe(1);
  });

  it("inserts nothing for a line whose variables may be shorter today, and takes the blank rows under it", () => {
    expect(wrapPlan(["{{news.headline}} TODAY IS A VERY LONG DAY", "", "X"], [], 1, 3, 22)).toMatchObject({
      insert: 0,
      fits: true,
      blockedBy: null,
    });
  });

  // FABLE-2680 M3: a line whose length only the hub knows cannot push; text under it is in the way.
  it("refuses a line with variables when the row under it has text, naming that line", () => {
    expect(wrapPlan(["{{news.headline}} TODAY IS A VERY LONG DAY", "X"], [], 1, 2, 22)).toMatchObject({
      fits: false,
      blockedBy: 2,
    });
  });

  // FABLE-2680 M1: the rows a wrapping line flows into are taken.
  it("never takes the rows a wrapping line above flows into", () => {
    const after = [KITCHEN[0], "", "LUNCH AT NOON", "DINNER IS AT SIX IN THE DINING ROOM", "D", "E"];
    const plan = wrapPlan(after, [true, false, false, false, false, false], 4, 6, 22);
    expect(plan).toMatchObject({ fits: false, needsRows: 7 });
  });
});

describe("applyWrapPlans (X-1)", () => {
  const meta = (lines: string[]) => ({
    lines,
    alignments: lines.map((_, i) => (i === 3 ? "center" : "left")),
    wraps: lines.map(() => false),
  });

  it("inserts the blank rows under the line, drops as many trailing blanks and turns wrap on", () => {
    const { state: next, wrapped } = applyWrapPlans(meta(KITCHEN), [1], 6, 22, "left");
    expect(next.lines).toEqual([KITCHEN[0], "", "LUNCH AT NOON", "", "BACK BY 2", ""]);
    expect(next.wraps).toEqual([true, false, false, false, false, false]);
    // Each row keeps its own alignment as it moves.
    expect(next.alignments[4]).toBe("center");
    expect(wrapped).toEqual([1]);
  });

  it("drops a blank row between lines when no trailing blank row is left", () => {
    const lines = [KITCHEN[0], "LUNCH", "", "BACK"];
    const { state: next } = applyWrapPlans(meta(lines), [1], 4, 22, "left");
    expect(next.lines).toEqual([KITCHEN[0], "", "LUNCH", "BACK"]);
  });

  it("turns wrap on for the line itself when a blank row above it is the one dropped", () => {
    const { state: next } = applyWrapPlans(meta(["", KITCHEN[0], "X"]), [2], 3, 22, "left");
    expect(next.lines).toEqual([KITCHEN[0], "", "X"]);
    expect(next.wraps).toEqual([true, false, false]);
  });

  // FABLE-2680 M1: Wrap all counts the row the first wrap takes.
  it("wraps only the lines that still fit once the lines above have wrapped", () => {
    const lines = [KITCHEN[0], "LUNCH AT NOON", "DINNER IS AT SIX IN THE DINING ROOM", "D", "E", ""];
    const { state: next, wrapped } = applyWrapPlans(meta(lines), [1, 3], 6, 22, "left");
    expect(wrapped).toEqual([1]);
    expect(next.lines).toEqual([KITCHEN[0], "", "LUNCH AT NOON", lines[2], "D", "E"]);
  });

  it("says where each wrapped line is now", () => {
    const { at } = applyWrapPlans(meta(["", KITCHEN[0], "X"]), [2], 3, 22, "left");
    expect(at).toEqual([1]);
  });

  it("wraps every line that fits, top first, and skips one that does not", () => {
    const lines = [KITCHEN[0], "LUNCH", "BACK BY TWO WITH A VERY LONG LINE OF TEXT", "", "X", ""];
    const { state: next, wrapped, rowsMoved } = applyWrapPlans(meta(lines), [1, 3], 6, 22, "left");
    expect(next.lines).toEqual([KITCHEN[0], "", "LUNCH", lines[2], "", "X"]);
    expect(wrapped).toEqual([1, 3]);
    expect(next.wraps.slice(0, 4)).toEqual([true, false, false, true]);
    expect(rowsMoved).toBe(1);
    const full = applyWrapPlans(meta([KITCHEN[0], lines[2], "X"]), [1, 2], 3, 22, "left");
    expect(full.wrapped).toEqual([]);
    expect(full.state.lines).toEqual([KITCHEN[0], lines[2], "X"]);
  });
});

// FABLE-WALK-4 Y-7 (07c 451:73581, strip 451:75178): after Wrap, the template
// draws the line's board rows, broken where the board breaks.
const HELLO = "HELLO WORLD AND WELCOME TO EVERYONE IN THE OFFICE";

describe("boardBreaks (Y-7)", () => {
  it("starts a board row at each word the hub's word wrap moves down", () => {
    // HELLO WORLD AND | WELCOME TO EVERYONE IN | THE OFFICE
    expect(boardBreaks([...HELLO], 22)).toEqual([16, 39]);
  });

  it("has no break for a line that fits", () => {
    expect(boardBreaks([..."LUNCH AT NOON"], 22)).toEqual([]);
  });
});

describe("boardWrapRows (Y-7)", () => {
  it("draws a wrapped line's board rows in the blank rows under it, which are not lines", () => {
    const lines = [HELLO, "", "", "LUNCH AT NOON", "", "BACK BY 2"];
    expect(boardWrapRows(lines, [true, false, false, false, false, false], 22)).toEqual({
      rows: { 0: 3 },
      continuation: [1, 2],
      collapsed: [1, 2],
      values: {},
      breaks: {},
    });
  });

  it("draws nothing for a wrapped line that fits, or a line that does not wrap", () => {
    expect(boardWrapRows(["LUNCH", "", ""], [true, false, false], 22).continuation).toEqual([]);
    expect(boardWrapRows([HELLO, "", ""], [false, false, false], 22).continuation).toEqual([]);
  });

  it("shows a variable line's rest as the preview's value text in the rows it flows into", () => {
    const lines = ["GOOD MORNING", "", "N JUDAH {{muni.next}}", "", "BACK BY 2", ""];
    const preview = ["GOOD MORNING", "", "N JUDAH 4 MIN, 12 MIN", "AND 21 MIN", "BACK BY 2", ""];
    expect(boardWrapRows(lines, [false, false, true, false, false, false], 22, preview)).toEqual({
      rows: { 2: 2 },
      continuation: [3],
      collapsed: [],
      values: { 3: "AND 21 MIN" },
      breaks: {},
    });
  });

  // FABLE-2685 M2: when the board breaks in the line's own text after its
  // variable, the source is broken there once; nothing is printed twice.
  it("breaks a variable line in its own text where the board does, not as a second copy", () => {
    const lines = ["GOOD", "", "TODAY IS {{date_time.day_of_week}} AND THE KITCHEN IS OPEN", "", "BACK"];
    const preview = ["GOOD", "", "TODAY IS SATURDAY AND", "THE KITCHEN IS OPEN", "BACK"];
    expect(boardWrapRows(lines, [false, false, true, false, false], 22, preview)).toEqual({
      rows: { 2: 2 },
      continuation: [3],
      collapsed: [3],
      values: {},
      breaks: { 2: ["THE KITCHEN IS OPEN".length] },
    });
  });

  it("keeps a variable line as it is when the preview has not rendered it", () => {
    const lines = ["N JUDAH {{muni.next}}", "", ""];
    expect(boardWrapRows(lines, [true, false, false], 22).continuation).toEqual([]);
  });
});

describe("wrapPlan with a measured width (Y-7)", () => {
  const lines = ["GOOD MORNING", "", "N JUDAH {{muni.next}}", "BACK BY 2", "", ""];
  const wraps = lines.map(() => false);

  it("plans a variable line from the width the card prints, so it pushes the lines below", () => {
    const measure = (text: string) => (text.includes("muni") ? 32 : undefined);
    expect(wrapPlan(lines, wraps, 3, 6, 22, measure)).toMatchObject({
      rowsNeeded: 2,
      insert: 1,
      fits: true,
      blockedBy: null,
      moved: { from: 4, to: 4, rows: 1, direction: "down" },
    });
  });

  it("still stops at the line under it when the width is not known", () => {
    expect(wrapPlan(lines, wraps, 3, 6, 22)).toMatchObject({ fits: false, blockedBy: 4 });
  });

  it("wraps a measured variable line as one change, nothing lost", () => {
    const measure = (text: string) => (text.includes("muni") ? 32 : undefined);
    const state = { lines, alignments: lines.map(() => "left"), wraps };
    const { state: after, wrapped } = applyWrapPlans(state, [3], 6, 22, "left", measure);
    expect(wrapped).toEqual([3]);
    expect(after.lines).toEqual(["GOOD MORNING", "", "N JUDAH {{muni.next}}", "", "BACK BY 2", ""]);
    expect(after.wraps[2]).toBe(true);
  });
});

describe("measuredNowWidth (Z-1)", () => {
  const LINE = ["NOW {{countdown.event_name}} {{date_time.year}}"];

  it("reads a preview row that ends short of the board, with the line's last words, as today's width", () => {
    const now = measuredNowWidth(["NOW {{countdown.event_name}} TODAY"], ["NOW LAUNCH TODAY      "], null, 22);
    expect(now(1)).toBe(16);
  });

  it("knows nothing from a row the board fills to its last column", () => {
    const now = measuredNowWidth(LINE, ["NOW SUMMER STREET FEST"], null, 22);
    expect(now(1)).toBeUndefined();
  });

  it("does not trust a short row that lost the line's own last words to the cut", () => {
    const lines = ["{{countdown.event_name}} TONIGHT"];
    // Cut where column 22 is a space: the row ends short, but "TONIGHT" is gone.
    const now = measuredNowWidth(lines, ["SUMMER STREET FESTIV  "], null, 22);
    expect(now(1)).toBeUndefined();
  });

  it("takes the render's own measured width over the preview row", () => {
    const now = measuredNowWidth(LINE, ["NOW SUMMER STREET FEST"], [{ line: 1, widest: 31 }], 22);
    expect(now(1)).toBe(31);
  });
});

describe("splitOverflows (Z-1)", () => {
  const overflow = { line: 1, columns: 31, maxColumns: 22, cut: 9 };

  it("puts a line that fits today in the can-grow list with both widths", () => {
    expect(splitOverflows([overflow], () => 15)).toEqual({
      cut: [],
      grow: [{ line: 1, now: 15, maxColumns: 22, longest: 31, cut: 9 }],
    });
  });

  it("keeps a line whose width today is unknown as cut", () => {
    expect(splitOverflows([overflow], () => undefined)).toEqual({ cut: [overflow], grow: [] });
  });

  it("says the measured numbers for a line cut today", () => {
    expect(splitOverflows([overflow], () => 26).cut).toEqual([{ line: 1, columns: 26, maxColumns: 22, cut: 4 }]);
  });

  // FABLE-WALK-6 F6-2: a line past the board's last row never shows, so it is
  // neither "fits now" nor cut at the width; the past-the-last-row card owns it.
  it("leaves a line past the board's last row to the past-the-last-row card", () => {
    const seventh = { line: 7, columns: 31, maxColumns: 22, cut: 9 };
    expect(splitOverflows([seventh], () => 0, 6)).toEqual({ cut: [], grow: [] });
    expect(splitOverflows([seventh], () => undefined, 6)).toEqual({ cut: [], grow: [] });
  });

  it("keeps the board's last row in the split", () => {
    const sixth = { line: 6, columns: 31, maxColumns: 22, cut: 9 };
    expect(splitOverflows([sixth], () => 15, 6).grow).toHaveLength(1);
  });
});

describe("longestVariable (Z-1)", () => {
  it("names the variable on the line that can run longest, as words", () => {
    const text = "NOW {{countdown.event_name}} {{date_time.year}}";
    expect(longestVariable(text, { "countdown.event_name": 22, "date_time.year": 4 })).toEqual({
      name: "Event name",
      maxLength: 22,
    });
  });

  it("is null when no variable on the line has a known longest value", () => {
    expect(longestVariable("NOW {{countdown.event_name}}", {})).toBeNull();
  });
});

describe("wrapCutShort (Z-5)", () => {
  const FULL = [
    "HELLO WORLD AND WELCOME TO EVERYONE IN THE OFFICE AND THE WAREHOUSE",
    "",
    "",
    "LUNCH AT NOON",
    "CALL GRANDMA",
    "BACK BY 2",
  ];
  const wraps = [true, false, false, false, false, false];

  it("says what a wrap stopped short does not show, and the rows it needs and has", () => {
    expect(wrapCutShort(FULL, wraps, 1, 6, 22)).toEqual({
      line: 1,
      needs: 4,
      has: 3,
      hidden: "WAREHOUSE",
      pageNeeds: 7,
    });
  });

  it("is null when the line has every row it needs", () => {
    const lines = ["HELLO WORLD AND WELCOME TO EVERYONE IN THE OFFICE", "", "", "LUNCH AT NOON", "", ""];
    expect(wrapCutShort(lines, wraps, 1, 6, 22)).toBeNull();
  });
});

describe("wrapAgain (Z-5)", () => {
  const FULL = [
    "HELLO WORLD AND WELCOME TO EVERYONE IN THE OFFICE AND THE WAREHOUSE",
    "",
    "",
    "LUNCH AT NOON",
    "CALL GRANDMA",
    "BACK BY 2",
  ];
  const state = { lines: FULL, alignments: FULL.map(() => "left"), wraps: [true, false, false, false, false, false] };

  it("gives the line its rows and pushes the last line past the board", () => {
    const result = wrapAgain(state, 1, 6, 22, "left");
    expect(result?.state.lines).toEqual([FULL[0], "", "", "", "LUNCH AT NOON", "CALL GRANDMA", "BACK BY 2"]);
    expect(result?.pastBoard).toEqual([6]);
  });

  it("takes a blank row lower down before pushing anything off the board", () => {
    const lines = [FULL[0], "", "", "LUNCH AT NOON", "", "BACK BY 2"];
    const result = wrapAgain({ ...state, lines }, 1, 6, 22, "left");
    expect(result?.state.lines).toEqual([FULL[0], "", "", "", "LUNCH AT NOON", "BACK BY 2"]);
    expect(result?.pastBoard).toEqual([]);
  });
});

describe("wrapCutShort's quote (Z-5)", () => {
  it("quotes whole words when the hidden text is longer than the quote", () => {
    const lines = ["", "", "", "HELLO WORLD", "LUNCH AT NOON TODAY FOR EVERYONE IN THE OFFICE", "FOOTER"];
    const short = wrapCutShort(lines, [false, false, false, false, true, false], 5, 6, 22);
    expect(short).toMatchObject({ needs: 3, has: 1, hidden: "EVERYONE IN THE OFFICE", pageNeeds: 8 });
  });
});

describe("measuredNowWidth · a line that ends in a value (FABLE-2687 M1)", () => {
  it("does not call a short row 'fits now' when the line's last part is a value", () => {
    const lines = ["AAAAAAAAAAAAAAAAAAAAA {{date_time.year}}"];
    // The year was cut at the space after column 21: the row ends short.
    const now = measuredNowWidth(lines, ["AAAAAAAAAAAAAAAAAAAAA "], null, 22);
    expect(now(1)).toBeUndefined();
  });
});

describe("boardWrapRows · a break at a value's edge (FABLE-2687 M4)", () => {
  const LINE = "NOW {{countdown.event_name}} {{date_time.year}}";
  const values: Record<string, string> = { "countdown.event_name": "Last day of school", "date_time.year": "2026" };
  const valueOf = (body: string) => values[body];

  it("breaks the line before the chip the board moved, once, with no read-only row", () => {
    const layout = boardWrapRows(
      [LINE, "", "", "", "", ""],
      [true, false, false, false, false, false],
      22,
      ["NOW LAST DAY OF SCHOOL", "2026", "", "", "", ""],
      valueOf,
    );
    expect(layout.breaks[0]).toEqual([1]);
    expect(layout.collapsed).toEqual([1]);
    expect(layout.values).toEqual({});
  });

  it("keeps the read-only rest when the break falls inside a value", () => {
    const layout = boardWrapRows(
      ["NOW IT IS {{countdown.event_name}}", "", "", "", "", ""],
      [true, false, false, false, false, false],
      22,
      ["NOW IT IS LAST DAY OF", "SCHOOL", "", "", "", ""],
      valueOf,
    );
    expect(layout.breaks[0]).toBeUndefined();
    expect(layout.values).toEqual({ 1: "SCHOOL" });
  });
});

describe("a wrapped value that grew past its rows (FABLE-2687 B)", () => {
  const LINE = "NOW {{countdown.event_name}} {{date_time.year}}";
  const lines = [LINE, "OK", "", "", "", ""];
  const wraps = [true, false, false, false, false, false];
  const report = { line: 1, widest: 22, rows_wanted: 2, rows_shown: 1, hidden: ["2026"] };

  it("is cut short when the shown render could not land its rows", () => {
    expect(stoppedDataWraps(lines, wraps, 6, 22, [report])).toEqual([
      { line: 1, needs: 2, has: 1, hidden: "2026", pageNeeds: 3 },
    ]);
  });

  it("is not cut short when every row landed", () => {
    expect(stoppedDataWraps(lines, wraps, 6, 22, [{ ...report, rows_shown: 2, hidden: [] }])).toEqual([]);
  });

  it("wraps again by pushing the line below down", () => {
    const state = { lines, alignments: lines.map(() => "left"), wraps };
    expect(wrapAgain(state, 1, 6, 22, "left", report)?.state.lines).toEqual([LINE, "", "OK", "", "", ""]);
  });
});
