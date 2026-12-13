import { mkdir } from "node:fs/promises";
import path from "node:path";

import { expect, type Page, test } from "@playwright/test";
import { checkA11y, injectAxe } from "axe-playwright";

import outputs from "../../src/__tests__/mocks/first-party-outputs.json" with { type: "json" };

/**
 * Web 2.9 (Figma 04b + 07c): the real page editor with the complex-editing
 * lenses, at 390 / 900 / 1440 in light and dark, axe-checked.
 * - Lobby TV 96 × 24 (04b `126:134198`): desktop zoom, ruler, minimap,
 *   truncation map, Go to and row bands; scroll viewport below 1024.
 * - Lobby wall Note array 2 × 2 (04b `127:133562`, 07c `310:68695`/`310:71145`):
 *   Note focus and seams at desktop; "Column 1 of 2" scrolling below.
 * - Den TV 29 × 12 (07c `310:72331`): "Columns 1–… of 29" on the phone.
 * - Kitchen Flagship (07c `307:41698`/`307:44268`): H4 per-line overflow.
 */
const board = {
  id: "kitchen-board",
  name: "Kitchen board",
  device_type: "flagship",
  board_color: "black",
  enabled: true,
  output: "vestaboard",
};

const blank = (n: number) => Array.from({ length: n }, () => "");
const meta = (n: number) => Array.from({ length: n }, () => ({ alignment: "left", wrap: false }));

const pages = {
  "kitchen-morning": {
    id: "kitchen-morning",
    name: "Kitchen morning",
    type: "template",
    device_type: "flagship",
    template: ["GOOD MORNING", "", "", "N JUDAH {{muni.next}}", "", ""],
    line_metadata: meta(6),
  },
  "lobby-this-week": {
    id: "lobby-this-week",
    name: "Lobby this week",
    type: "template",
    device_type: "panel",
    grid_rows: 24,
    grid_cols: 96,
    template: [
      "ROSA'S CAFE  GOOD MORNING",
      "",
      "TONIGHT AT ROSA'S",
      "6:30 PM  OPEN MIC NIGHT",
      "7:00 PM  JAZZ TRIO ON THE PATIO",
      "",
      "THIS WEEK",
      "THU  POETRY SLAM",
      "",
      // A variable-named band two rows above the next: its long name wrapped
      // and overlapped its neighbour before UX-3-1 (Den TV rows 8/10).
      "{{date_time.day_of_week_name_in_full}}",
      "",
      // Data bands two rows apart (W-10: only rows with data get a band).
      "{{red}} FRIDAY FISH FRY",
      // X-5: plain text under the part is not the band's: it stays "Row 12".
      "ALL WEEK",
      ...blank(10),
      "NOW POURING COLD BREW  HOUSE CHAI  OAT LATTE  SPECIALS",
    ],
    line_metadata: meta(24),
  },
  "lobby-menu": {
    id: "lobby-menu",
    name: "Lobby menu",
    type: "template",
    device_type: "note_array",
    notes_wide: 2,
    notes_tall: 2,
    template: [
      "GOOD MORNING   FROM ROSA'S",
      "LATTE    4.50  MOCHA    5.00",
      // "CAPPUCCINO" (columns 12–21) runs across the seam after column 15.
      "TEA 3.00   CAPPUCCINO 4.75",
      "",
      "",
      "",
    ],
    line_metadata: meta(6),
  },
  "cafe-menu": {
    id: "cafe-menu",
    name: "Café menu",
    type: "template",
    device_type: "panel",
    grid_rows: 12,
    grid_cols: 29,
    template: ["", "    LOBBY MENU", "", "  COFFEE               $3", "  TEA                  $2", ...blank(7)],
    line_metadata: meta(12),
  },
  // FABLE-WALK-6 F6-8: Den TV's `countdown` band label was cut (48 of 51 px).
  "den-countdown": {
    id: "den-countdown",
    name: "Den countdown",
    type: "template",
    device_type: "panel",
    // 14 rows: a big board, so the template card draws its bands (Den TV, 29 × 14).
    grid_rows: 14,
    grid_cols: 29,
    // date_time first, as on Den TV: both names are nine characters (FABLE-2689 Must-fix 6).
    template: ["{{date_time.day_of_week}}", "", "{{countdown.event_name}}", ...blank(11)],
    line_metadata: meta(14),
  },
} as const;
type PageId = keyof typeof pages;

async function mockEditorApi(page: Page, pageId: PageId) {
  const current = { ...pages[pageId], duration_seconds: 300, revision: 1 };
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const pathname = new URL(route.request().url()).pathname.slice(4);
      let response: unknown;
      if (pathname === "/settings/board") {
        response = { boards: [board], devices: ["flagship"], board_type: "black" };
      } else if (pathname.startsWith("/v1/boards/")) {
        response = {
          ...board,
          rows: 6,
          cols: 22,
          is_primary: true,
          paused: false,
          schedule_enabled: false,
          drawing: { source: "profile", features: {} },
          next_change_at: null,
          next_page_id: null,
          active_page_id: current.id,
        };
      } else if (pathname === `/v1/pages/${current.id}`) {
        response = current;
      } else if (pathname === "/v1/pages" || pathname === "/pages") {
        response = { pages: [current] };
      } else if (pathname === "/v1/variables") {
        response = {
          variables: { muni: ["next"] },
          max_lengths: { "muni.next": 16 },
          colors: { red: 63, orange: 64, yellow: 65, green: 66, blue: 67, violet: 68, white: 69, black: 70 },
          formatting: {},
        };
      } else if (pathname === "/templates/validate") {
        response =
          pageId === "kitchen-morning"
            ? {
                valid: false,
                rows: 6,
                cols: 22,
                errors: [{ line: 4, column: 22, message: "Line 4 is too long", code: "line_too_long", max_length: 24 }],
              }
            : { valid: true, errors: [] };
      } else if (pathname === "/templates/render" || pathname === "/templates/render/live") {
        const request = route.request().postDataJSON() as { template: string | string[] };
        const lines = (Array.isArray(request.template) ? request.template : request.template.split("\n")).map((line) =>
          line.replaceAll("{{muni.next}}", "4, 12 AND 25 MIN"),
        );
        response = {
          rendered: lines.join("\n"),
          lines,
          line_count: lines.length,
          charset: "vestaboard_v1",
          charset_issues: [],
          ...(pathname.endsWith("/live") && {
            sent_to_board: true,
            board_id: board.id,
            paused: false,
            silenced: false,
          }),
        };
      } else if (pathname === "/outputs") {
        response = outputs;
      } else if (pathname === "/settings/plugins") {
        response = { transition_plugins_enabled: false, output_plugins_enabled: false, auto_update: false };
      } else if (pathname === "/plugins") {
        response = { plugins: [], total: 0, enabled_count: 0, plugin_system_enabled: true };
      } else if (pathname === "/plugins/registry") {
        response = { entries: [] };
      } else if (pathname === "/silence-status") {
        response = { active: false, holds_blocked_sends: false, held: null };
      } else if (pathname === "/schedules") {
        response = { schedules: [] };
      } else if (pathname === "/collections" || pathname === "/v1/collections") {
        response = { collections: [] };
      } else if (pathname === "/v1/status") {
        response = {
          running: true,
          initialized: true,
          config_summary: {
            weather_enabled: false,
            home_assistant_enabled: false,
            guest_wifi_enabled: false,
            star_trek_quotes_enabled: false,
          },
        };
      } else if (pathname === "/panels") {
        response = { panels: [], total: 0 };
      } else if (pathname === "/settings/all") {
        response = { display: { board_animations: "off", board_flap_speed: "standard" } };
      } else if (pathname === "/config") {
        response = { board_type: "black", refresh_interval: 60 };
      } else {
        await route.fulfill({ status: 404, json: { detail: `Unmocked editor fixture endpoint: ${pathname}` } });
        return;
      }
      await route.fulfill({ json: response });
    },
  );
}

async function openEditor(page: Page, pageId: PageId, width: number, theme: "light" | "dark") {
  page.on("pageerror", (error) => console.error("Complex editing fixture page error:", error.message));
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockEditorApi(page, pageId);
  const rendered = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/templates/render");
  await page.goto(`/tests/layout/complex-editing.html?theme=${theme}&page=${pageId}`);
  await rendered;
  // The editor's lazy chunks can still be settling after the first render on a cold CI runner
  // (seen at 390 dark on several v11 PRs): give the first wait a cold-load budget.
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue(pages[pageId].name, { timeout: 15_000 });
  await expect(page.locator('[data-slot="editor-preview"] [data-slot="board-viewport"]')).toBeVisible();
}

async function finish(page: Page, testInfo: { outputPath: (...p: string[]) => string }, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.evaluate(() => document.fonts.ready);
  await injectAxe(page);
  await checkA11y(page, "main", { detailedReport: true, detailedReportOptions: { html: true } });
  const shots = process.env.COMPLEX_EDITING_SHOTS || testInfo.outputPath("complex-editing-shots");
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) });
}

const indicator = (page: Page) =>
  page.locator('[data-slot="editor-preview"] [data-slot="board-viewport-indicator-text"]');

for (const theme of ["light", "dark"] as const) {
  test.describe(`complex editing in ${theme}`, () => {
    // UX-4-2 / UX-4-3 (DD-W156): a big board opens at Fit with no chip row, ruler,
    // minimap or cut chart; zoom and the ruler live in the header's View menu.
    test("1440: big board opens at Fit; zoom, ruler and minimap come from View", async ({ page }, testInfo) => {
      // A 96 × 24 board (2,304 tiles) checked with axe and screenshotted twice,
      // at Fit and zoomed: 13-20 s on a dev machine (as on v11), about twice that
      // on a GitHub runner, where it ran out of the 30 s default at its last
      // screenshot (UI Layout 1/4 on #2702, #2703) with every assertion passed.
      test.slow();
      await openEditor(page, "lobby-this-week", 1440, theme);
      const preview = page.locator('[data-slot="editor-preview"]');
      const viewport = preview.locator('[data-slot="board-viewport"]');
      await expect(viewport).toHaveAttribute("data-mode", "fit");
      await expect(preview.getByRole("group", { name: "Preview zoom" })).toHaveCount(0);
      await expect(preview.locator('[data-slot="board-preview-mode-toggle"]')).toHaveCount(0);
      await expect(preview.locator('[data-slot="complex-preview-ruler"]')).toHaveCount(0);
      await expect(preview.locator('[data-slot="complex-preview-overview"]')).toHaveCount(0);
      await expect(preview.getByText("Where lines are cut")).toHaveCount(0);
      const header = preview.locator('[data-slot="editor-preview-header"]');
      expect((await header.boundingBox())!.height).toBeLessThanOrEqual(40);
      // UX-3-2: the card header's caret readout replaced the Row · Col pill and its caption.
      await expect(page.getByRole("textbox", { name: "Go to row and column" })).toHaveCount(0);
      await expect(page.getByText(/rendered length per row/)).toHaveCount(0);
      const bands = page.getByRole("list", { name: "Row bands" });
      await expect(bands).toBeVisible();
      // W-10: data rows only, named for the part; plain text such as THIS WEEK and
      // a colour run get no band (Y-4). 96 columns leave no room for labels: a rail.
      await expect(bands.getByTestId("row-band")).toHaveCount(1);
      await expect(bands.getByTestId("row-band")).toHaveAccessibleName("date_time · line 10");
      await finish(page, testInfo, `impl-1440-${theme}-big-board`);

      // Tile md crops the board: the minimap appears, the page stays inside the viewport.
      const view = header.getByRole("button", { name: "View", exact: true });
      await view.click();
      await page.getByRole("menuitemradio", { name: "Tile md" }).click();
      await expect(viewport).toHaveAttribute("data-mode", "actual");
      // F7-4 (c): the board says the caption's words ("actual size · columns 1–16 of 96").
      await expect(indicator(page)).toContainText(/columns 1–\d+ of 96/);
      await expect(preview.locator('[data-slot="complex-preview-overview"]')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      await view.click();
      await page.getByRole("menuitemcheckbox", { name: "Ruler" }).click();
      await expect(preview.getByRole("img", { name: /Column ruler · 96 columns/ })).toBeVisible();
      // F returns to Fit, and the minimap goes with the crop.
      await page.locator("body").click({ position: { x: 2, y: 2 } });
      await page.keyboard.press("f");
      await expect(viewport).toHaveAttribute("data-mode", "fit");
      await expect(preview.locator('[data-slot="complex-preview-overview"]')).toHaveCount(0);
      await finish(page, testInfo, `impl-1440-${theme}-big-board-zoomed`);
    });

    for (const width of [1440, 1024]) {
      test(`${width}: the template card header counts lines and follows the caret (UX-3-2)`, async ({ page }) => {
        await openEditor(page, "kitchen-morning", width, theme);
        const meta = page.getByTestId("template-card-meta");
        const card = page.locator('[data-slot="template-card"]');
        // Inside the card, above the first row.
        const [metaBox, cardBox, rowBox] = await Promise.all([
          meta.boundingBox(),
          card.boundingBox(),
          page.locator(".ProseMirror p").boundingBox(),
        ]);
        expect(metaBox!.y).toBeGreaterThan(cardBox!.y);
        expect(metaBox!.y + metaBox!.height).toBeLessThanOrEqual(rowBox!.y);
        // F7-3 (481:79121): the count is in the card's last row; the header keeps Ln, Col.
        await expect(meta).toHaveText("Ln 1, Col 1");
        await expect(page.locator('[data-slot="chip-readout"]').getByTestId("template-line-count")).toHaveText(
          "4 / 6 lines",
        );
        await page.locator('[contenteditable="true"]').click();
        await page.keyboard.press("Control+Home");
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("End");
        await expect(meta).toHaveText(/^Ln 4, Col \d+$/);
        // The header never changes height as the caret moves.
        expect((await meta.boundingBox())!.height).toBe(metaBox!.height);
      });
    }

    test("1440: the template card stretches to the height its host gives it (card fill, UX-3-1)", async ({ page }) => {
      await openEditor(page, "kitchen-morning", 1440, theme);
      const editor = page.locator('[data-slot="template-editor"]');
      const card = page.locator('[data-slot="template-card"]');
      const natural = (await card.boundingBox())!.height;
      // FP-1's column gives the editor's host a height (down to the IDE row); stand in for it.
      await editor.evaluate((el) => {
        (el.parentElement as HTMLElement).style.height = "640px";
      });
      const [host, filled] = await Promise.all([
        editor.evaluate((el) => el.parentElement!.getBoundingClientRect().toJSON() as DOMRect),
        card.boundingBox(),
      ]);
      expect(filled!.height).toBeGreaterThan(natural + 100);
      expect(Math.abs(filled!.y + filled!.height - (host.y + host.height))).toBeLessThanOrEqual(2);
    });

    // FABLE-WALK-4 Y-4 (445:72720): when labels would squeeze the text under
    // columns × 10 px (96 columns here), the bands are a 12 px rail in the card's
    // gutter whose name and line show on hover; the card scrolls sideways.
    test("1440: a 96-column board's bands are a rail inside the card, and the gutter stays on Ctrl+End (Y-4, UX-3-1)", async ({
      page,
    }) => {
      await openEditor(page, "lobby-this-week", 1440, theme);
      const lane = page.locator('[data-slot="template-card"] [data-slot="template-band-lane"]');
      await expect(lane).toHaveAttribute("data-lane", "rail");
      const bands = lane.getByTestId("row-band");
      await expect(bands.first()).toBeAttached();
      const boxes = await bands.evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, width: r.width, title: el.getAttribute("aria-label") };
        }),
      );
      for (const box of boxes) {
        expect(box.width).toBeLessThanOrEqual(12);
        expect(box.title).toBeTruthy();
      }
      for (let i = 1; i < boxes.length; i++) expect(boxes[i].top).toBeGreaterThanOrEqual(boxes[i - 1].bottom);
      // Nothing sticks out of the page: the ruler and the text scroll inside the card.
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      await page.locator('[contenteditable="true"]').click();
      await page.keyboard.press("Control+End");
      await expect(page.getByTestId("template-card-meta")).toContainText("Ln 24");
      const card = (await page.locator('[data-slot="template-card"]').boundingBox())!;
      const gutter = (await page.locator('[data-slot="template-gutter"]').boundingBox())!;
      expect(gutter.x).toBeGreaterThan(card.x);
      expect(gutter.x + gutter.width).toBeLessThan(card.x + card.width);
    });

    // FABLE-WALK-6 F6-8: the band lane is as wide as its longest label.
    test("1440: every band label reads whole (F6-8)", async ({ page }) => {
      await openEditor(page, "den-countdown", 1440, theme);
      const labels = page
        .getByRole("list", { name: "Row bands" })
        .getByTestId("row-band")
        .locator('[data-slot="row-band-label"]');
      await expect(labels).toHaveCount(2);
      await expect(labels.nth(1)).toHaveText("countdown");
      const cut = await labels.evaluateAll((els) =>
        els.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent),
      );
      expect(cut).toEqual([]);
      // No ellipsis: a label that cannot fit drops (the rail and its tooltip), never "countdo…".
      const overflow = await labels.evaluateAll((els) => els.map((el) => getComputedStyle(el).textOverflow));
      expect(overflow.every((value) => value !== "ellipsis")).toBe(true);
      // W8-B (#2691): the ruler row has a slot a caption can sit in.
      await expect(page.locator('[data-slot="template-card"] [data-slot="template-ruler"]')).toBeVisible();
    });

    // FABLE-WALK-3 X-5: a band says the line its part is on and ends there.
    test("1440: a band is exactly its part's rows (X-5)", async ({ page }) => {
      await openEditor(page, "lobby-this-week", 1440, theme);
      const band = page.getByRole("list", { name: "Row bands" }).getByTestId("row-band");
      await expect(band).toHaveAccessibleName("date_time · line 10");
      const rows = page.locator('[data-slot="template-card"] .ProseMirror p');
      await expect(rows.first()).toBeVisible();
      const [bandBox, lineHeight] = await Promise.all([
        band.boundingBox(),
        page
          .locator('[data-slot="template-card"] .ProseMirror')
          .evaluate((el) => parseFloat(getComputedStyle(el).lineHeight)),
      ]);
      // One line, not the blank one under it.
      expect(bandBox!.height).toBeLessThan(lineHeight * 1.5);
    });

    test("1440: note array has Note focus and a clear seam check", async ({ page }, testInfo) => {
      await openEditor(page, "lobby-menu", 1440, theme);
      const focus = page.getByRole("radiogroup", { name: "Note focus" });
      await expect(focus).toBeVisible();
      await focus.getByRole("radio", { name: "Note 2" }).click();
      await expect(focus.getByRole("radio", { name: "Note 2" })).toBeChecked();
      await expect(page.locator('[data-slot="note-seam-summary"]')).toHaveText(
        "Row 3: “CAPPUCCINO” runs across the seam after column 15.",
      );
      await finish(page, testInfo, `impl-1440-${theme}-note-array`);
    });

    test("1440: hub-validated overflow card (H4)", async ({ page }, testInfo) => {
      await openEditor(page, "kitchen-morning", 1440, theme);
      const warning = page.locator('[data-slot="line-overflow-warnings"]');
      await expect(warning.getByText("Line 4", { exact: true })).toBeVisible();
      await expect(warning.getByText("24 of 22 columns · 2 cut off")).toBeVisible();
      await expect(warning.getByRole("button", { name: "Wrap line 4" })).toBeVisible();
      // BB-E-10 / 307:41698: a dashed cut marker on the preview at the cut, on row 4's last tile.
      const marker = page.getByTestId("preview-cut-marker");
      await expect(marker).toHaveCount(1);
      await expect(marker).toContainText("+2 cut off");
      const tile = page.locator('#page-editor-preview [data-row="3"][data-col="21"]').first();
      const [box, tileBox] = await Promise.all([marker.boundingBox(), tile.boundingBox()]);
      expect(Math.abs(box!.x + box!.width / 2 - (tileBox!.x + tileBox!.width / 2))).toBeLessThan(tileBox!.width);
      expect(Math.abs(box!.y - tileBox!.y)).toBeLessThan(tileBox!.height);
      await finish(page, testInfo, `impl-1440-${theme}-overflow`);
    });

    // UX-4-2 (FABLE-2651 should-fix 1): the dock opens at Fit on every geometry, so a big
    // board shows all its columns; Actual size (the dock's toggle) is for reading.
    const actualSize = (page: Page) =>
      page
        .locator('[data-slot="editor-preview"] [data-slot="board-preview-mode-toggle"]')
        .getByRole("button", { name: "Actual size" });

    for (const width of [900, 390]) {
      test(`${width}: big board opens at Fit in the docked preview, and scrolls at Actual size`, async ({
        page,
      }, testInfo) => {
        await openEditor(page, "lobby-this-week", width, theme);
        await expect(page.getByRole("group", { name: "Preview zoom" })).toHaveCount(0);
        await expect(page.getByRole("textbox", { name: "Go to row and column" })).toHaveCount(0);
        const viewport = page.locator('[data-slot="editor-preview"] [data-slot="board-viewport"]');
        await expect(viewport).toHaveAttribute("data-mode", "fit");
        // F7-4 (c): the caption's words, not the kit's "Overview · 96 columns · tap …".
        await expect(indicator(page)).toContainText("overview, 96 columns · Actual size to read");
        await finish(page, testInfo, `impl-${width}-${theme}-big-board`);
        await actualSize(page).click();
        await expect(viewport).toHaveAttribute("data-mode", "actual");
        await expect(indicator(page)).toContainText("of 96");
      });

      test(`${width}: note array opens at Fit, and scrolls a column of Notes at a time at Actual size`, async ({
        page,
      }, testInfo) => {
        await openEditor(page, "lobby-menu", width, theme);
        await expect(page.getByRole("radiogroup", { name: "Note focus" })).toHaveCount(0);
        await expect(indicator(page)).toContainText("Overview · 4 notes");
        // At 900 the preview is the right half (UX-4-5, 61:17544), as on a phone it
        // is the screen's width: at Actual size the 2 × 2 wall scrolls a column of Notes at a time.
        await actualSize(page).click();
        await expect(indicator(page)).toContainText("Column 1 of 2");
        await finish(page, testInfo, `impl-${width}-${theme}-note-array`);
      });

      test(`${width}: Den TV 29 × 12 opens showing all 29 columns, and swipes at Actual size`, async ({
        page,
      }, testInfo) => {
        await openEditor(page, "cafe-menu", width, theme);
        await expect(page.locator('[data-slot="editor-preview"] [data-slot="board-viewport"]')).toHaveAttribute(
          "data-mode",
          "fit",
        );
        // F7-4 (c): the caption's words.
        await expect(indicator(page)).toContainText("overview, 29 columns · Actual size to read");
        await finish(page, testInfo, `impl-${width}-${theme}-den-tv`);
        await actualSize(page).click();
        await expect(indicator(page)).toContainText(/columns 1–\d+ of 29/);
      });
    }

    test("390: hub-validated overflow card uses touch actions (H4)", async ({ page }, testInfo) => {
      await openEditor(page, "kitchen-morning", 390, theme);
      const action = page.locator('[data-slot="line-overflow-warnings"]').getByRole("button", { name: "Wrap line 4" });
      await expect(action).toBeVisible();
      expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await finish(page, testInfo, `impl-390-${theme}-overflow`);
    });
  });
}
