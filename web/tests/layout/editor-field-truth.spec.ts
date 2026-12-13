import { expect, type Page, test } from "@playwright/test";

import { kitchenMorning, mockHub } from "./creator-ide-hub";

// FABLE-WALK-5 Z-1 / Z-2 (07c 459:75918, 461:75950) in the real editor.
// Kitchen morning's line 3, `{{weather.temperature}} SUNNY`, renders `72 SUNNY`
// (8 of 22) while the hub measures it at its longest (25 of 22): it fits now
// and can grow. That is one amber row and one warning, never a red card or a
// problem; and the card header carries Names | Values.

async function openKitchen(page: Page, width: number, routes?: (page: Page) => Promise<void>) {
  await mockHub(page, { notScheduled: true });
  await routes?.(page);
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue(kitchenMorning.name);
}

test("a line that fits now is one amber row and one warning, not a problem (Z-1)", async ({ page }) => {
  await openKitchen(page, 1440);
  const grow = page.locator('[data-slot="line-overflow-grow"]');
  await expect(grow).toBeVisible();
  await expect(grow).toContainText("Line 3");
  await expect(grow).toContainText("Fits now · can grow");
  await expect(grow).toContainText("8 of 22 columns now");
  await expect(grow.getByRole("button", { name: "Wrap in case it grows" })).toBeEnabled();
  // No red card and no cut marker for it.
  await expect(page.locator('[data-slot="line-overflow-warnings"] [data-slot="editor-warning"]')).toHaveCount(0);
  await expect(page.getByTestId("preview-cut-marker")).toHaveCount(0);
  // The state line counts no problem; the Console says one warning.
  const status = page.locator('[data-slot="preview-status"]');
  await expect(status.getByRole("button", { name: "0 problems" })).toBeVisible();
  const consoleRegion = page.getByRole("region", { name: "Console" });
  await expect(consoleRegion).toContainText("No problems · 1 warning");
});

test("Names | Values sits in the card header right of Rich | Plain (Z-2)", async ({ page }) => {
  await openKitchen(page, 1440);
  const switcher = page.getByRole("group", { name: "Chips show" });
  await expect(switcher.getByRole("button", { name: "Values" })).toHaveAttribute("aria-pressed", "true");
  const mode = await page.getByRole("group", { name: "Editor mode" }).boundingBox();
  const chips = await switcher.boundingBox();
  expect(chips!.x).toBeGreaterThan(mode!.x + mode!.width);
  await switcher.getByRole("button", { name: "Names" }).click();
  await expect(switcher.getByRole("button", { name: "Names" })).toHaveAttribute("aria-pressed", "true");
});

test("under 480 px Names | Values is a More row, not a header switch (Z-2)", async ({ page }) => {
  await openKitchen(page, 390);
  await expect(page.getByRole("group", { name: "Chips show" })).toHaveCount(0);
  await page.getByRole("button", { name: "More" }).first().click();
  await expect(page.locator('[data-slot="chips-show-more-row"]')).toBeVisible();
  await expect(page.locator('[data-slot="chips-show-more-row"]')).toContainText("Chips show");
});

// FABLE-2687 M1: a line that ends in a value is measured by the render's line
// report, not guessed from a row that ends short: the year cut at column 22 is
// cut, with today's numbers.
test("a line whose last value is cut today gets the red card with today's numbers", async ({ page }) => {
  const LINE = "AAAAAAAAAAAAAAAAAAAAA {{date_time.year}}";
  const asked: boolean[] = [];
  await mockHub(page, { notScheduled: true });
  const template = [LINE, "", "", "", "", ""];
  await page.route(
    (url) => url.pathname === `/api/v1/pages/${kitchenMorning.id}`,
    (route) =>
      route.fulfill({
        json: { ...kitchenMorning, template, line_metadata: template.map(() => ({ alignment: "left", wrap: false })) },
      }),
  );
  await page.route(
    (url) => url.pathname === "/api/templates/render",
    (route) => {
      const body = route.request().postDataJSON() as { template: string[]; diagnostics?: boolean };
      if (body.template[0] !== LINE) return route.fallback();
      asked.push(body.diagnostics === true);
      const lines = ["AAAAAAAAAAAAAAAAAAAAA ", "", "", "", "", ""];
      return route.fulfill({
        json: {
          rendered: lines.join("\n"),
          lines,
          line_count: 6,
          diagnostics: body.diagnostics
            ? {
                formulas: [],
                lines: [
                  {
                    line: 1,
                    first_row: 1,
                    rows_wanted: 1,
                    rows_shown: 1,
                    clip: null,
                    clip_line: null,
                    widest: 26,
                    cut: true,
                    hidden: [],
                  },
                ],
              }
            : null,
        },
      });
    },
  );
  await page.route(
    (url) => url.pathname === "/api/templates/validate",
    (route) =>
      route.fulfill({
        json: {
          valid: false,
          rows: 6,
          cols: 22,
          errors: [{ line: 1, column: 22, code: "line_too_long", message: "Line may be too long", max_length: 26 }],
        },
      }),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue(kitchenMorning.name);
  const card = page.locator('[data-slot="line-overflow-warnings"] [data-slot="editor-warning"]');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("26 of 22 columns · 4 cut off");
  await expect(page.locator('[data-slot="line-overflow-grow"]')).toHaveCount(0);
  await expect(page.getByTestId("preview-cut-marker")).toHaveCount(1);
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.every(Boolean)).toBe(true);
});

// FABLE-2687 M6 put a "{}" toggle in the squeezed 1024 header. F6-6 (Figma
// 473:78197) moves Names | Values into View under 1280 and removes the toggle.
test("Names | Values is in View at 1024, not in the header", async ({ page }) => {
  await openKitchen(page, 1024);
  await expect(
    page.locator("[data-slot=chips-show-switch]:visible, [data-slot=chips-show-compact]:visible"),
  ).toHaveCount(0);
  await page.getByTestId("preview-view-menu").click();
  await expect(page.getByRole("menu").getByRole("menuitemradio", { name: /^Names/ })).toBeVisible();
});

// FABLE-2687 M4: a grown value the board moves to row 2 at its chip's edge is
// drawn there once, not on row 1 and again read-only under it.
test("a value the board wraps at its chip's edge is printed once", async ({ page }) => {
  const LINE = "NOW {{countdown.event_name}} {{date_time.year}}";
  await mockHub(page, { notScheduled: true });
  const template = [LINE, "", "", "", "", ""];
  await page.route(
    (url) => url.pathname === `/api/v1/pages/${kitchenMorning.id}`,
    (route) =>
      route.fulfill({
        json: {
          ...kitchenMorning,
          template,
          line_metadata: template.map((_, i) => ({ alignment: "left", wrap: i === 0 })),
        },
      }),
  );
  const values: Record<string, string> = { "countdown.event_name": "LAST DAY OF SCHOOL", "date_time.year": "2026" };
  await page.route(
    (url) => url.pathname === "/api/templates/render",
    (route) => {
      const body = route.request().postDataJSON() as { template: string[] };
      const formulas = [...body.template.join("\n").matchAll(/\{\{=\s*([^}]*?)\s*\}\}/g)].map((m) => ({
        line: 1,
        start: m.index,
        end: (m.index ?? 0) + m[0].length,
        source: m[1],
        value: values[m[1]] ?? "",
        error: null,
        error_at: null,
        message: null,
      }));
      const lines = body.template[0] === LINE ? ["NOW LAST DAY OF SCHOOL", "2026", "", "", "", ""] : body.template;
      return route.fulfill({
        json: { rendered: lines.join("\n"), lines, line_count: lines.length, diagnostics: { formulas, lines: null } },
      });
    },
  );
  await page.route(
    (url) => url.pathname === "/api/templates/validate",
    (route) => route.fulfill({ json: { valid: true, rows: 6, cols: 22, errors: [] } }),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue(kitchenMorning.name);
  await expect(page.locator(".ProseMirror [data-slot=board-break]")).toHaveCount(1);
  await expect(page.locator(".ProseMirror [data-slot=board-continuation]")).toHaveCount(0);
});

const REPRO = "NOW {{countdown.event_name}} {{date_time.year}}";

/** A page holding these rows; the render answers with these board rows and H5 line reports. */
async function openReported(
  page: Page,
  {
    template,
    wraps,
    board,
    reports,
    width,
  }: { template: string[]; wraps: boolean[]; board: string[]; reports: object[]; width: number },
) {
  await mockHub(page, { notScheduled: true });
  await page.route(
    (url) => url.pathname === `/api/v1/pages/${kitchenMorning.id}`,
    (route) =>
      route.fulfill({
        json: {
          ...kitchenMorning,
          template,
          line_metadata: template.map((_, i) => ({ alignment: "left", wrap: wraps[i] ?? false })),
        },
      }),
  );
  await page.route(
    (url) => url.pathname === "/api/templates/render",
    (route) => {
      const body = route.request().postDataJSON() as { template: string[] };
      if (body.template[0] !== template[0]) return route.fallback();
      return route.fulfill({
        json: {
          rendered: board.join("\n"),
          lines: board,
          line_count: board.length,
          diagnostics: { formulas: [], lines: reports },
        },
      });
    },
  );
  await page.route(
    (url) => url.pathname === "/api/templates/validate",
    (route) =>
      route.fulfill({
        json: wraps[0]
          ? { valid: true, rows: 6, cols: 22, errors: [] }
          : {
              valid: false,
              rows: 6,
              cols: 22,
              errors: [{ line: 1, column: 22, code: "line_too_long", message: "Line may be too long", max_length: 31 }],
            },
      }),
  );
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue(kitchenMorning.name);
}

const report = (line: number, widest: number, wanted = 1, shown = 1, hidden: string[] = []) => ({
  line,
  first_row: line,
  rows_wanted: wanted,
  rows_shown: shown,
  clip: shown < wanted ? "stopped_by_line" : null,
  clip_line: shown < wanted ? line + shown : null,
  widest,
  cut: false,
  hidden,
});

// FABLE-2687 A: the ↪ on the repro line reads the render's width, not a chip-count guess.
test("the wrap glyph on a line that fits today says it fits the board", async ({ page }) => {
  await openReported(page, {
    template: [REPRO, "", "", "", "", ""],
    wraps: [],
    board: ["NOW LAUNCH 2026", "", "", "", "", ""],
    reports: [report(1, 15)],
    width: 1024,
  });
  const glyph = page.getByTestId("template-row-wraps").first();
  await expect(glyph).toHaveAttribute("title", /Fits the board/);
});

// FABLE-2687 B: Wrap in case it grows over a used row, then the value grows:
// the board drops the year, and the editor says so.
test("a wrapped value that grew past its rows is a red card, a marker and a problem", async ({ page }) => {
  await openReported(page, {
    template: [REPRO, "OK", "", "", "", ""],
    wraps: [true],
    board: ["NOW LAST DAY OF SCHOOL", "OK", "", "", "", ""],
    reports: [report(1, 22, 2, 1, ["2026"]), report(2, 2)],
    width: 1440,
  });
  const card = page.locator('[data-slot="line-overflow-warnings"] [data-slot="editor-warning"]');
  await expect(card).toContainText("Wrap cut short · “2026” won’t show");
  await expect(card.getByRole("button", { name: "Wrap line 1 again" })).toBeVisible();
  await expect(page.getByTestId("preview-cut-marker")).toHaveCount(1);
  await expect(page.locator('[data-slot="preview-status"]').getByRole("button", { name: "1 problem" })).toBeVisible();
});

// FABLE-WALK-6 F6-1 (07c 470:78167): the caret's line never re-lays itself.
// Down from line 1 through every line: each gutter number keeps its y, in
// Values and in Names; the touched chip is read in the card's last row.

/** The render answers with H5 values for every formula, the variable probe's included. */
async function withValues(page: Page) {
  const values: Record<string, string> = { "weather.temperature": "72", 'DEFAULT(weather.alert, "OK")': "OK" };
  await page.route(
    (url) => url.pathname === "/api/templates/render",
    (route) => {
      const body = route.request().postDataJSON() as { template: string[] | string };
      const template = Array.isArray(body.template) ? body.template : body.template.split("\n");
      const formulas = template.flatMap((text, i) =>
        [...text.matchAll(/\{\{=\s*(.*?)\s*\}\}/g)].map((m) => ({
          line: i + 1,
          start: m.index,
          end: (m.index ?? 0) + m[0].length,
          source: m[1],
          value: values[m[1]] ?? "",
          error: null,
          error_at: null,
          message: null,
        })),
      );
      const lines = template.map((line) =>
        line
          .replace("{{weather.temperature}}", "72")
          .replace(/\{\{=[^}]*\}\}/g, (m) => values[m.slice(3, -2).trim()] ?? ""),
      );
      return route.fulfill({
        json: { rendered: lines.join("\n"), lines, line_count: lines.length, diagnostics: { formulas, lines: null } },
      });
    },
  );
}

for (const show of ["Values", "Names"] as const) {
  test(`arriving on a line moves no row, in ${show} (F6-1)`, async ({ page }) => {
    await openKitchen(page, 1440, withValues);
    await page.getByRole("group", { name: "Chips show" }).getByRole("button", { name: show }).click();
    if (show === "Values") await expect(page.getByTestId("variable-value-chip")).toHaveText("72");
    const numbers = page.locator('[data-slot="template-line-numbers"] > *');
    const ys = () => numbers.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    const template = page.getByRole("textbox", { name: "Template editor" });
    await template.click();
    await page.keyboard.press("Control+Home");
    const before = await ys();
    expect(before.length).toBeGreaterThanOrEqual(6);
    for (let line = 2; line <= 6; line++) {
      await page.keyboard.press("ArrowDown");
      await expect(page.getByTestId("template-caret")).toContainText(`Ln ${line},`);
      expect(await ys(), `rows after arriving on line ${line}`).toEqual(before);
    }
  });
}

test("the touched chip is read in the card's last row, which is always there (F6-1)", async ({ page }) => {
  await openKitchen(page, 1440, withValues);
  await expect(page.getByTestId("variable-value-chip")).toHaveText("72");
  const readout = page.locator('[data-slot="chip-readout"]');
  await expect(readout).toBeVisible();
  // F7-3: the row leads with the line count; the readout after it is empty.
  await expect(readout).toHaveText("4 / 6 lines");
  const height = (await readout.boundingBox())!.height;
  expect(height).toBe(24);
  await page.getByRole("textbox", { name: "Template editor" }).click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("template-caret")).toContainText("Ln 3, Col 1");
  await expect(readout).toHaveText(/^4 \/ 6 lines\s*weather\.temperature = 72$/);
  await expect(page.locator("[data-chip-touched]")).toHaveCount(1);
  await page.keyboard.press("ArrowDown");
  await expect(readout).toHaveText(/^4 \/ 6 lines\s*DEFAULT\(weather\.alert, "OK"\) = OK$/);
  expect((await readout.boundingBox())!.height).toBe(height);
});
