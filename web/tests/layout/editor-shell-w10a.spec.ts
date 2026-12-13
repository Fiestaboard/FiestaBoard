import { expect, type Page, test } from "@playwright/test";

import { mockHub } from "./creator-ide-hub";

// FABLE-WALK-8 pack W10-A (Figma 07c steps 39–41).
// F8-1 (503:81624): on a phone the header scrolls away and the preview docks at
//   the top of the viewport; nothing is painted above a docked preview.
// F8-2 (504:81834): one touch header height for a new, a restored and a saved
//   page, so the first save moves no rect. This changes FABLE-2698's contract
//   ("the taller row on new pages only", 350b6456e): the frame keeps the taller
//   height for every page.
// F8-4 / F8-5 (505:81849): the 900 header of a new Den TV page fits; Actual
//   size names the rows it cuts too, and says nothing where Fit is actual size.
// L8-5: an LED page's preview has Live | Sample | Missing, as a flap page.
// L8-1: an LED page's "Wrap line N" does what it promises.

const KEY = "fiestaboard-page-draft-new";
const heightFor = (width: number) => (width >= 1440 ? 900 : width >= 1024 ? 768 : width >= 768 ? 1100 : 844);

async function openNew(page: Page, width: number, options: { kept?: string; panel?: boolean } = {}) {
  await mockHub(page, { noProblems: true, panelBoard: options.panel });
  await page.addInitScript(
    ([key, line]) => {
      if (sessionStorage.getItem("w10a-seeded")) return;
      sessionStorage.setItem("w10a-seeded", "1");
      localStorage.removeItem(key as string);
      if (!line) return;
      localStorage.setItem(
        key as string,
        JSON.stringify({
          name: "",
          templateLines: ["", "", "", line, "", ""],
          lineAlignments: Array.from({ length: 6 }, () => "left"),
          lineWrapEnabled: Array.from({ length: 6 }, () => false),
          timestamp: Date.now(),
        }),
      );
    },
    [KEY, options.kept ?? ""],
  );
  await page.setViewportSize({ width, height: heightFor(width) });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/new" })}`);
  await expect(page.locator(".ProseMirror").first()).toBeVisible();
}

async function openSaved(page: Page, width: number, panel = false) {
  await mockHub(page, panel ? { deviceType: "panel", panelBoard: true } : {});
  await page.setViewportSize({ width, height: heightFor(width) });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");
  await expect(page.getByRole("textbox", { name: "Template editor" })).toBeVisible();
}

const preview = (page: Page) => page.locator("#page-editor-preview");
const previewHeader = (page: Page) => preview(page).locator('[data-slot="editor-preview-header"]');

/** The shell's rects, rounded: the header, the preview's top, the board box, the template card, the IDE's status row. */
const shell = (page: Page) =>
  page.evaluate(() => {
    const rect = (selector: string) => {
      const box = document.querySelector(selector)?.getBoundingClientRect();
      return box ? { y: Math.round(box.y), height: Math.round(box.height) } : null;
    };
    return {
      header: rect('[data-slot="card-header"]'),
      preview: rect("#page-editor-preview"),
      board: rect('[data-slot="preview-board-box"]'),
      card: rect('[data-slot="page-editor-template-card"]'),
      status: rect('[data-slot="page-editor-status-slot"]'),
    };
  });

/** The rects hold still for 400 ms. */
async function settled(page: Page) {
  let previous = JSON.stringify(await shell(page));
  await expect
    .poll(
      async () => {
        await page.waitForTimeout(400);
        const now = JSON.stringify(await shell(page));
        const still = now === previous;
        previous = now;
        return still;
      },
      { timeout: 10_000, intervals: [0] },
    )
    .toBe(true);
}

test.describe("touch (F8-1, F8-2)", () => {
  test.use({ hasTouch: true, isMobile: true });

  // F8-1: "At 390, scrolled 600 on Den TV, no point above the preview's top hits template text: the preview's top is 0."
  for (const [name, panel, to] of [
    ["Den TV, scrolled 300", true, 300],
    ["Den TV, scrolled 600", true, 600],
    ["Kitchen, scrolled to the end", false, "end"],
  ] as const) {
    test(`390px, ${name}: the preview docks at the top, nothing above it (F8-1)`, async ({ page }) => {
      await openSaved(page, 390, panel);
      await settled(page);
      await page.evaluate((to) => {
        const scroller = document.querySelector<HTMLElement>('[data-slot="page-editor-scroll"]')!;
        scroller.scrollTop = to === "end" ? scroller.scrollHeight : to;
      }, to);
      await page.waitForTimeout(200);
      const top = await preview(page).evaluate((el) => el.getBoundingClientRect().top);
      expect(top).toBe(0);
      // Not a glimpse of the template on any point of the strip the header left.
      const above = await page.evaluate(() =>
        [5, 40, 80].flatMap((y) =>
          [20, 195, 370].map((x) => document.elementFromPoint(x, y)?.closest(".ProseMirror") !== null),
        ),
      );
      expect(above.every((inTemplate) => !inTemplate)).toBe(true);
    });
  }

  // F8-2 (504:81834): phone header 96, the preview header 52 with or without the
  // picker (board y 148), a 44 px picker inside it; coarse 900 header 92.
  for (const width of [390, 900]) {
    test(`${width}px: the first save moves no rect (F8-2)`, async ({ page }) => {
      await openNew(page, width);
      await page.getByRole("textbox", { name: /page name/i }).fill("Kitchen morning");
      await page.locator(".ProseMirror").first().click();
      await page.keyboard.type("HELLO");
      await settled(page);
      const before = await shell(page);
      expect(before.header!.height).toBe(width < 640 ? 96 : 92);
      if (width < 640) {
        // The board's box under the 52 px preview header (8 + 22 + 6 + 16 to the board).
        expect(before.board!.y - before.preview!.y).toBe(36);
        const picker = await page.getByTestId("preview-target-trigger").boundingBox();
        expect(Math.round(picker!.height)).toBe(44);
      } else {
        // The IDE's status row is a finger's 44 px from the first paint.
        expect(before.status!.height).toBe(44);
      }
      await page.getByRole("button", { name: /save page/i }).click();
      await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Saved to Pages" })).toBeVisible();
      await expect(page.getByRole("button", { name: /save & update board/i }).first()).toBeAttached();
      await settled(page);
      expect(await shell(page)).toEqual(before);
    });

    test(`${width}px: a restored page's header is a new page's and a saved page's height (F8-2)`, async ({
      page,
      browser,
    }) => {
      const saved = await browser.newPage({ hasTouch: true, isMobile: true });
      await openSaved(saved, width);
      await settled(saved);
      const savedShell = await shell(saved);
      await saved.close();
      await openNew(page, width, { kept: "SECOND TRY" });
      await expect(page.getByRole("button", { name: "Start fresh" })).toBeVisible();
      await settled(page);
      const restored = await shell(page);
      expect(restored.header).toEqual(savedShell.header);
      expect(restored.board!.y).toBe(savedShell.board!.y);
    });
  }
});

// F8-5 (505:81849): a new Den TV page at 900 with a mouse. The display picker
// is the name with a chevron (no second icon); View is a word; More is one line.
test("900px, a new Den TV page: the header fits, View is a word, More one line (F8-5)", async ({ page }) => {
  await openNew(page, 900, { panel: true });
  const header = previewHeader(page);
  await expect(header.getByTestId("preview-dock-title")).toHaveText("Kitchen board · 34 × 14");
  // One picker, and it is the name.
  const trigger = header.getByTestId("preview-target-trigger");
  await expect(trigger).toHaveCount(1);
  await expect(trigger.getByTestId("preview-dock-board")).toHaveText("Kitchen board");
  const view = header.getByTestId("preview-view-menu");
  const drawn = await view.evaluate((el) => {
    const label = [...el.querySelectorAll("span")].find((span) => span.textContent?.trim() === "View");
    return label ? { whole: label.scrollWidth <= label.clientWidth, width: label.getBoundingClientRect().width } : null;
  });
  expect(drawn?.whole).toBe(true);
  expect(drawn!.width).toBeGreaterThan(20);
  await expect(view.locator("svg")).toHaveCount(0);
  const more = header.getByRole("button", { name: "More", exact: true });
  expect(Math.round((await more.boundingBox())!.height)).toBeLessThanOrEqual(36);
  // The name is whole; the size is whole or gone, never "· 3…".
  const line = await header.getByTestId("preview-dock-title").evaluate((el) => {
    const box = el.getBoundingClientRect();
    const name = el.querySelector('[data-testid="preview-dock-board"]')!;
    const size = el.querySelector('[data-testid="preview-dock-size"]');
    const sizeBox = size?.getBoundingClientRect();
    return {
      nameWhole: name.scrollWidth <= name.clientWidth,
      sizeWholeOrGone: !sizeBox || sizeBox.top >= box.bottom || sizeBox.right <= box.right + 0.5,
    };
  });
  expect(line).toEqual({ nameWhole: true, sizeWholeOrGone: true });
  // Nothing in the header is cut by the card.
  const inside = await header.evaluate((el) => {
    const card = el.closest("#page-editor-preview")!.getBoundingClientRect();
    return [...el.querySelectorAll("button")].every((b) => b.getBoundingClientRect().right <= card.right);
  });
  expect(inside).toBe(true);
});

// F8-4 (505:81849): Actual size under 1280 names both axes it cuts.
test("900px, Den TV at Actual size: the caption names the columns and the rows it shows (F8-4)", async ({ page }) => {
  await openSaved(page, 900, true);
  await previewHeader(page).getByRole("button", { name: "Actual size" }).click();
  const caption = preview(page).locator('[data-slot="preview-caption"]');
  await expect(caption).toContainText(/actual size · columns 1–\d+ of 34 · rows 1–\d+ of 14/);
});

test("1440px, Den TV: where Fit is actual size the caption says nothing about size (F8-4)", async ({ page }) => {
  await openSaved(page, 1440, true);
  const caption = preview(page).locator('[data-slot="preview-caption"]');
  await expect(caption).toContainText("Live data · as of");
  const shrinks = await preview(page)
    .locator('[data-slot="board-viewport"]')
    .first()
    .evaluate((el) => el.getAttribute("data-overflow") === "true");
  if (shrinks) await expect(caption).toContainText("Actual size to read");
  else await expect(caption).not.toContainText("Actual size to read");
});

// ---- LED pages (L8-5, L8-1) ----

function ledBoard() {
  return {
    id: "kitchen-board",
    name: "LED A",
    device_type: "panel",
    board_color: "black",
    enabled: true,
    api_mode: "virtual",
    notes_wide: 1,
    notes_tall: 1,
    grid_rows: 13,
    grid_cols: 32,
    output: "fiestapanel",
    device_model: "fiestapanel_led_matrix",
    charset: "led_5x7",
    device_model_spec: {
      id: "fiestapanel_led_matrix",
      label: "FiestaPanel (LED matrix)",
      technology: "led_matrix",
      family: "fiestapanel",
      geometry: { kind: "pixels", width: 192, height: 108 },
      color: { kind: "rgb", bitDepth: 24 },
      charset: "led_5x7",
      animation: { delivery: "stream", maxFps: 60 },
      font: "5x7",
      appearance: { pixelShape: "square", dotRatio: 0.82, offColor: "#1a1a1a", substrateColor: "#000000" },
    },
    led_layout: { tile_gap: "gap", block_padding: 0, font: "5x7" },
  };
}

// 44 characters: two rows of LED A (32 columns) once wrapped at its words.
const LONG = "THIS LINE IS LONGER THAN THE DISPLAY IS WIDE";

async function openLed(page: Page, width: number, lines: string[], path = "/pages/edit/kitchen-morning") {
  await mockHub(page, { noProblems: true });
  const board = ledBoard();
  const template = [...lines, ...Array(Math.max(0, board.grid_rows - lines.length)).fill("")];
  const led = {
    id: "kitchen-morning",
    name: "Cafe hours",
    type: "template",
    device_type: "panel",
    grid_rows: board.grid_rows,
    grid_cols: board.grid_cols,
    template,
    line_metadata: template.map(() => ({ alignment: "left", wrap: false })),
    duration_seconds: 30,
    revision: "r-live",
  };
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      const pathname = new URL(request.url()).pathname.slice(4);
      if (pathname === "/settings/board") {
        await route.fulfill({ json: { boards: [board], devices: ["panel"], board_type: "black" } });
      } else if (pathname.startsWith("/v1/boards/")) {
        await route.fulfill({
          json: {
            ...board,
            rows: board.grid_rows,
            cols: board.grid_cols,
            is_primary: true,
            paused: false,
            schedule_enabled: true,
            drawing: { source: "profile", features: {} },
            next_change_at: null,
            next_page_id: null,
            active_page_id: "evening",
          },
        });
      } else if (pathname === "/v1/pages/kitchen-morning") {
        await route.fulfill({ json: led });
      } else if (pathname === "/templates/render" || pathname === "/templates/render/live") {
        const body = request.postDataJSON() as { template: string[] };
        await route.fulfill({
          json: {
            rendered: body.template.join("\n"),
            lines: body.template,
            line_count: body.template.length,
            charset: "led_5x7",
            charset_issues: [],
            layers: [],
            canvas_issues: [],
          },
        });
      } else if (pathname === "/templates/validate") {
        const body = request.postDataJSON() as {
          template: string[];
          line_metadata?: { wrap?: boolean }[];
        };
        const errors = body.template.flatMap((line, i) =>
          line.length > board.grid_cols && !body.line_metadata?.[i]?.wrap
            ? [
                {
                  line: i + 1,
                  column: board.grid_cols,
                  code: "line_too_long",
                  message: "Line too long",
                  max_length: line.length,
                },
              ]
            : [],
        );
        await route.fulfill({
          json: { valid: errors.length === 0, rows: board.grid_rows, cols: board.grid_cols, errors },
        });
      } else {
        await route.fallback();
      }
    },
  );
  await page.setViewportSize({ width, height: heightFor(width) });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path })}`);
  await expect(page.getByRole("textbox", { name: "Template editor" })).toBeVisible();
}

for (const width of [1440, 1024]) {
  test(`${width}px, an LED page: the preview offers Live | Sample | Missing (L8-5)`, async ({ page }) => {
    await openLed(page, width, ["Cafe hours", "Open late"]);
    const header = previewHeader(page);
    const inHeader = header.getByRole("radiogroup", { name: "Preview data" });
    if (width >= 1280) {
      await expect(inHeader).toBeVisible();
    } else {
      await header.getByTestId("preview-view-menu").click();
      await expect(page.getByRole("menu").getByRole("menuitemradio", { name: /^Sample/ })).toBeVisible();
    }
  });
}

test("1440px, an LED page: Wrap line 1 puts line 2 on row 3, with no Wrap cut short (L8-1)", async ({ page }) => {
  // What the page holds: the template the editor last sent to be checked.
  let sent: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/templates/validate")
      sent = (request.postDataJSON() as { template: string[] }).template;
  });
  await openLed(page, 1440, ["", "SECOND", "", "", "THIRD"]);
  // Typed, as a user does (the walk's fixture), into line 1.
  await page.getByRole("textbox", { name: "Template editor" }).click();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.type(LONG);
  await expect.poll(() => sent[0]).toBe(LONG);
  const wrap = page.getByRole("button", { name: /^Wrap line 1/ });
  await expect(wrap).toBeVisible();
  await wrap.click();
  await expect.poll(() => sent.indexOf("SECOND")).toBe(2);
  await page.waitForTimeout(1500);
  expect(sent.indexOf("SECOND")).toBe(2);
  await expect(page.getByText("Wrap cut short")).toHaveCount(0);
});

// F8-4 (505:81849): at 1024 Actual size the map takes the top-right corner when
// the cut row is in the lower half of the pane, so it never sits on the cut.
for (const [name, cutLine, corner] of [
  ["row 8, the lower half", 8, "top"],
  ["row 2, the upper half", 2, "bottom"],
] as const) {
  test(`1024px Actual size, cut on ${name}: the map is in the ${corner}-right corner (F8-4)`, async ({ page }) => {
    const template = Array.from({ length: cutLine }, (_, i) =>
      i === cutLine - 1 ? "THIS LINE IS FAR TOO LONG FOR THE BOARD AND WILL BE CUT OFF 1234567890" : "",
    );
    await mockHub(page, { deviceType: "panel", panelBoard: true, template });
    await page.route(
      (url) => url.pathname === "/api/templates/validate",
      (route) =>
        route.fulfill({
          json: {
            valid: false,
            rows: 14,
            cols: 34,
            errors: template.flatMap((line, i) =>
              line.length > 34
                ? [{ line: i + 1, column: 34, code: "line_too_long", message: "Too long", max_length: line.length }]
                : [],
            ),
          },
        }),
    );
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
    await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning", {
      timeout: 10_000,
    });
    await page.getByTestId("preview-view-menu").click();
    await page.getByRole("menuitemradio", { name: /Actual size/ }).click();
    const caption = preview(page).locator('[data-slot="preview-caption"]');
    // The pane shows rows 1–9 of 14 in the frame (1–10 here): row 8 is in its lower half, row 2 in its upper.
    await expect(caption).toContainText(/rows 1–(9|10) of 14/);
    await expect(page.locator('[data-slot="preview-minimap-overlay"]')).toHaveAttribute("data-corner", corner);
  });
}

// FABLE-2703 must-fix 1: on a coarse tablet the new page's display picker (the
// dock title) is a 44 px target inside the header row, as the phone's icon is.
test.describe("coarse tablet picker (FABLE-2703)", () => {
  test.use({ hasTouch: true, isMobile: true });
  for (const width of [900, 640]) {
    test(`${width}px coarse: the title picker answers on 44 px of height`, async ({ page }) => {
      await openNew(page, width, { panel: true });
      const trigger = previewHeader(page).getByTestId("preview-target-trigger");
      await expect(trigger).toBeVisible();
      const height = await trigger.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const x = box.left + box.width / 2;
        let hits = 0;
        for (let y = box.top - 30; y <= box.bottom + 30; y += 1)
          if (document.elementFromPoint(x, y)?.closest('[data-testid="preview-target-trigger"]')) hits += 1;
        return hits;
      });
      expect(height).toBeGreaterThanOrEqual(44);
    });
  }
});

// FABLE-2703 must-fix 2: "drag the map to move" only where the map is drawn.
test("1440px, Den TV, Actual size + Tile lg: no map, so no map hint", async ({ page }) => {
  await openSaved(page, 1440, true);
  await previewHeader(page).getByTestId("preview-view-menu").click();
  await page.getByRole("menuitemradio", { name: /Actual size/ }).click();
  await previewHeader(page).getByTestId("preview-view-menu").click();
  await page.getByRole("menuitemradio", { name: "Tile lg" }).click();
  const caption = preview(page).locator('[data-slot="preview-caption"]');
  await expect(caption).toContainText(/rows 1–\d+ of 14/);
  // Read once the tile size has eased in: the caption and the map, together.
  let read = "";
  await expect
    .poll(
      async () => {
        const now = await page.evaluate(() => {
          const surface = document.querySelector<HTMLElement>(
            '[data-slot="preview-minimap-overlay"] [data-slot="board-minimap-surface"]',
          );
          const words = document.querySelector('#page-editor-preview [data-slot="preview-caption"]')?.textContent;
          return JSON.stringify({
            map: !!surface && surface.getClientRects().length > 0,
            hint: /drag the map/.test(words ?? ""),
          });
        });
        const still = now === read;
        read = now;
        return still;
      },
      { intervals: [400] },
    )
    .toBe(true);
  const { map, hint } = JSON.parse(read) as { map: boolean; hint: boolean };
  expect(hint, "the hint names the map").toBe(map);
});
