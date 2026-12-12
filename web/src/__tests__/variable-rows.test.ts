import { describe, expect, it } from "vitest";

import {
  buildMarkupGroups,
  buildVariableGroups,
  filterVariableGroups,
  humaniseVariableId,
  rankVariableRows,
  variableLabel,
} from "@/components/tiptap-template-editor/components/variable-rows";
import type { TemplateVariables } from "@/lib/api";

// FABLE-WALK-3 X-8: rows read as a human label, the id in mono and a sample.
// Labels come only from what the API serves (manifest descriptions); nothing
// is invented.

const catalog = {
  variables: { date_time: ["time", "time_12h", "week_of_year"], countdown: ["days", "events"] },
  variable_metadata: {
    date_time: {
      time: { description: "Current time (HH:MM)", preview: "14:30", example: "09:00", group: "time" },
      time_12h: { description: "12-hour time with AM/PM", example: "2:30 PM", group: "time" },
      week_of_year: { group: "date" },
    },
  },
  variable_groups: { date_time: { date: { label: "Date" }, time: { label: "Time" } } },
} as unknown as TemplateVariables;

describe("variable rows (X-8)", () => {
  it("labels a variable with its description, without the bracketed format", () => {
    expect(variableLabel("time", "Current time (HH:MM)")).toBe("Current time");
  });

  it("humanises the id when the manifest gives no description", () => {
    expect(variableLabel("week_of_year")).toBe("Week of year");
    expect(humaniseVariableId("time_12h")).toBe("Time 12h");
  });

  it("samples the live value first and the manifest example when there is none", () => {
    const [dateTime] = buildVariableGroups(catalog, {});
    const byId = Object.fromEntries(dateTime.rows.map((row) => [row.id, row]));
    expect(byId["date_time.time"].sample).toBe("14:30");
    expect(byId["date_time.time_12h"].sample).toBe("2:30 PM");
    expect(byId["date_time.week_of_year"].sample).toBeUndefined();
  });

  it("orders a plugin's rows by its declared groups and names the group after the manifest", () => {
    const groups = buildVariableGroups(catalog, { date_time: { name: "Date and time" } as never });
    expect(groups[0].name).toBe("Date and time");
    expect(groups[0].rows.map((row) => row.id)).toEqual([
      "date_time.week_of_year",
      "date_time.time",
      "date_time.time_12h",
    ]);
    expect(groups[1].name).toBe("Countdown");
  });

  it("leaves array variables to the array sections", () => {
    const groups = buildVariableGroups(catalog, {
      countdown: { name: "Countdown", variables: { arrays: { events: {} } } } as never,
    });
    expect(groups[1].rows.map((row) => row.id)).toEqual(["countdown.days"]);
  });

  it("filters on the label and on the id, case-insensitively", () => {
    const groups = buildVariableGroups(catalog, {});
    expect(filterVariableGroups(groups, "12H").flatMap((g) => g.rows.map((r) => r.id))).toEqual(["date_time.time_12h"]);
    expect(filterVariableGroups(groups, "current").flatMap((g) => g.rows.map((r) => r.id))).toEqual(["date_time.time"]);
    expect(filterVariableGroups(groups, "temp")).toEqual([]);
  });

  it("puts matches that start a word ahead of matches inside a word", () => {
    const groups = buildVariableGroups(
      {
        variables: { weather: ["condition"], date_time: ["time"] },
        variable_metadata: { weather: { condition: { description: "Current weather condition text" } } },
      } as unknown as TemplateVariables,
      {},
    );
    // "ti" is inside "condition" but starts "time": Time comes first (07c 437:60609).
    expect(filterVariableGroups(groups, "ti").flatMap((g) => g.rows.map((r) => r.id))).toEqual([
      "date_time.time",
      "weather.condition",
    ]);
  });

  it("ranks within a group too", () => {
    const groups = buildVariableGroups(
      { variables: { board: ["condition", "time"] } } as unknown as TemplateVariables,
      {},
    );
    expect(filterVariableGroups(groups, "ti")[0].rows.map((r) => r.id)).toEqual(["board.time", "board.condition"]);
  });

  // FABLE-2681 M3: with the real catalog Enter on the first match inserted
  // countdown.target_datetime for "time". Countdown comes first in the catalog,
  // as it does on the hub.
  const real = buildVariableGroups(
    {
      variables: {
        countdown: ["target_datetime", "hours", "days"],
        date_time: ["day", "day_of_year", "date", "time", "time_12h", "month", "year", "hour"],
      },
      variable_metadata: {
        countdown: {
          target_datetime: { description: "Target date and time" },
          hours: { description: "Hours left" },
          days: { description: "Days left" },
        },
        date_time: {
          day: { description: "Day of month (1-31)" },
          day_of_year: { description: "Day of year (1-366)" },
          date: { description: "Full date (YYYY-MM-DD)" },
          time: { description: "Current time (HH:MM)" },
          time_12h: { description: "12-hour time with AM/PM" },
          month: { description: "Full month name" },
          year: { description: "Four-digit year" },
          hour: { description: "Current hour (0-23)" },
        },
      },
    } as unknown as TemplateVariables,
    {},
  );
  const first = (q: string) => rankVariableRows(real, q)[0]?.id;

  it.each([
    ["time", "date_time.time"],
    ["date", "date_time.date"],
    ["month", "date_time.month"],
    ["year", "date_time.year"],
    ["hour", "date_time.hour"],
  ])("ranks the field named %s first", (q, id) => {
    expect(first(q)).toBe(id);
  });

  it("ranks a field that starts with the query ahead of a label word", () => {
    expect(first("ti")).toBe("date_time.time");
    expect(
      rankVariableRows(real, "ti")
        .map((r) => r.id)
        .indexOf("countdown.target_datetime"),
    ).toBeGreaterThan(1);
  });

  it("orders the picker's groups by their best match", () => {
    expect(filterVariableGroups(real, "time")[0].plugin).toBe("date_time");
  });

  it("offers colour tiles and fill space as rows of their own", () => {
    const groups = buildMarkupGroups(
      {
        colors: { red: 63, blue: 67 },
        formatting: { fill_space: { syntax: "{{fill_space}}", description: "Fills the rest of the line" } },
      } as unknown as TemplateVariables,
      { colors: "Colors", spacing: "Spacing", colorName: (c) => c.toUpperCase() },
    );
    expect(rankVariableRows([...real, ...groups], "red")[0]).toMatchObject({ id: "red", value: "{{red}}" });
    expect(rankVariableRows([...real, ...groups], "fill")[0]).toMatchObject({
      id: "fill_space",
      value: "{{fill_space}}",
    });
  });
});
