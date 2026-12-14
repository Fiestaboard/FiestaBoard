import { expect, type Page, test } from "@playwright/test";

import { mockHub } from "./creator-ide-hub";

// LED walk 1 · pack LED-A (Figma 07c 496:81282, 497:81282).
// L1-3: with the pad scrolled into view at 1440, 1024 and 900 the board is
//   inside the viewport: the preview stays beside the canvas form.
// L1-4: on a phone a portrait panel's pinned preview is at most 40% of the
//   viewport, and the caret row is on screen with it; in Canvases the bar is
//   the canvas tools and the pad ends above it.

/** A FiestaPanel LED matrix as the hub serves it: 32 × 13 (16:9) or 18 × 24 (9:16), 5×7 font. */
function ledBoard(shape: "landscape" | "portrait") {
  const [rows, cols, width, height] = shape === "landscape" ? [13, 32, 192, 108] : [24, 18, 108, 192];
  return {
    // The editor window opens on this id (editor-window.tsx).
    id: "kitchen-board",
    name: shape === "landscape" ? "LED A" : "LED C",
    device_type: "panel",
    board_color: "black",
    enabled: true,
    api_mode: "virtual",
    notes_wide: 1,
    notes_tall: 1,
    grid_rows: rows,
    grid_cols: cols,
    output: "fiestapanel",
    device_model: "fiestapanel_led_matrix",
    charset: "led_5x7",
    device_model_spec: {
      id: "fiestapanel_led_matrix",
      label: "FiestaPanel (LED matrix)",
      technology: "led_matrix",
      family: "fiestapanel",
      geometry: { kind: "pixels", width, height },
      color: { kind: "rgb", bitDepth: 24 },
      charset: "led_5x7",
      animation: { delivery: "stream", maxFps: 60 },
      font: "5x7",
      appearance: { pixelShape: "square", dotRatio: 0.82, offColor: "#1a1a1a", substrateColor: "#000000" },
    },
    led_layout: { tile_gap: "gap", block_padding: 0, font: "5x7" },
  };
}

const LOGO = {
  id: "logo",
  area: { row: 2, col: 1, rows: 5, cols: 12 },
  bleed: [],
  scale: 1,
  text: "hide",
  content: { background: "#000000", palette: {}, shapes: [], pixels: [] },
};

/** What the test's hub does: `refuse` answers every later render with a 422, as a bad canvas field does. */
interface LedHub {
  refuse: boolean;
}

async function openLed(
  page: Page,
  shape: "landscape" | "portrait",
  width: number,
  height: number,
  hub: LedHub = { refuse: false },
) {
  await mockHub(page, { noProblems: true });
  const board = ledBoard(shape);
  const lines = ["Cafe hours", "", "", "", "", "", "", "It is 15:00", ...Array(board.grid_rows - 8).fill("")];
  const led = {
    id: "kitchen-morning",
    name: "Cafe hours",
    type: "template",
    device_type: "panel",
    grid_rows: board.grid_rows,
    grid_cols: board.grid_cols,
    template: lines,
    line_metadata: lines.map(() => ({ alignment: "left", wrap: false })),
    duration_seconds: 30,
    revision: "r-live",
    canvases: [LOGO],
  };
  // Registered after mockHub's, so these answer first; the rest fall back to it.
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
      } else if (hub.refuse && (pathname === "/templates/render" || pathname === "/templates/render/live")) {
        await route.fulfill({ status: 422, json: { detail: "Columns must be 1–18" } });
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
        await route.fulfill({ json: { valid: true, rows: board.grid_rows, cols: board.grid_cols, errors: [] } });
      } else {
        await route.fallback();
      }
    },
  );
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: "Template editor" })).toBeVisible();
}

const ledBoardRect = (page: Page) =>
  page.locator('#page-editor-preview [data-slot="led-matrix-display"]').first().boundingBox();
/** Canvas stage A1: on Canvases the board is the stage; what is on screen is its viewport. */
const stageRect = (page: Page) => page.locator('[data-slot="canvas-stage-viewport"]').first().boundingBox();
/** The editor's own scroller: the window never scrolls. */
const scrollEditor = (page: Page, to: "bottom" | number) =>
  page.evaluate((to) => {
    const scroller = document.querySelector<HTMLElement>('[data-slot="page-editor-scroll"]')!;
    scroller.scrollTop = to === "bottom" ? scroller.scrollHeight : to;
  }, to);

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [900, 1100],
]) {
  test(`${width}px: the stage stays in view beside the pad while the canvas form scrolls (L1-3)`, async ({ page }) => {
    await openLed(page, "landscape", width, height);
    await page.getByRole("button", { name: "Canvases" }).click();
    const pad = page.getByTestId("pixel-pad");
    await pad.scrollIntoViewIfNeeded();
    await expect(pad).toBeInViewport();

    // The end of the canvas form, not of the page: past it the Inspector comes
    // into view and the preview gives way to it (BB-E-7), as on every page.
    for (const where of ["pad", "form end"] as const) {
      if (where === "form end") {
        await page.getByTestId("canvases-panel").evaluate((form) => form.scrollIntoView({ block: "end" }));
        // The form really scrolled when it is taller than the window: its top is above it.
        const form = await page.getByTestId("canvases-panel").boundingBox();
        if (form!.height > height) expect(form!.y).toBeLessThan(0);
      }
      const board = await stageRect(page);
      expect(board, where).not.toBeNull();
      expect(board!.y, where).toBeGreaterThanOrEqual(0);
      expect(board!.y + board!.height, where).toBeLessThanOrEqual(height);
      expect(board!.x + board!.width, where).toBeLessThanOrEqual(width);
    }
  });
}

test("390px: a portrait panel's pinned preview is at most 40% of the screen, with the caret row on screen (L1-4)", async ({
  page,
}) => {
  await openLed(page, "portrait", 390, 844);
  const board = await ledBoardRect(page);
  expect(board!.height).toBeLessThanOrEqual(0.4 * 844);
  await expect(page.getByTestId("led-preview-cap-caption")).toHaveText("Fit · 18 × 24 · tap the board to enlarge");

  // Row 1 focused: its caret row and the board are both on screen.
  const editor = page.getByRole("textbox", { name: "Template editor" });
  await editor.click();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.press("End");
  const caret = await page.evaluate(() => {
    const range = getSelection()!.getRangeAt(0).getBoundingClientRect();
    return { top: range.top, bottom: range.bottom };
  });
  const pinned = await ledBoardRect(page);
  const tools = await page.getByRole("region", { name: "Editor tools" }).boundingBox();
  expect(caret.top).toBeGreaterThanOrEqual(pinned!.y + pinned!.height);
  expect(caret.bottom).toBeLessThanOrEqual(tools!.y);
});

// Canvas stage A1 (4.11): Select is the stage's tool, Pan moved into More.
test("390px: Canvases swaps the phone bar for the canvas tools, above the stage (L1-4)", async ({ page }) => {
  await openLed(page, "landscape", 390, 844);
  await page.getByRole("button", { name: "Canvases" }).click();
  const bar = page.getByRole("toolbar", { name: "Canvas tools" });
  await expect(bar.getByRole("button")).toHaveText(["Layers", "Select", "Brush", "Shapes", "Text", "More"]);
  await expect(page.getByRole("region", { name: "Editor tools" })).toHaveCount(0);
  for (const item of await bar.getByRole("button").all()) {
    const box = await item.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.width).toBeGreaterThanOrEqual(44);
  }
  const stage = await stageRect(page);
  const barBox = await bar.boundingBox();
  expect(stage!.y + stage!.height).toBeLessThanOrEqual(barBox!.y);
});

// FABLE-2700 must-fix 3: a portrait panel's board at full column width is
// taller than the screen; side by side it is fitted to the room under the
// header, so with the pad in view it and the refusal line are both on screen.
for (const [width, height] of [
  [1440, 900],
  [1024, 768],
]) {
  test(`${width}px: a portrait panel's board and the refusal line stay on screen beside the pad`, async ({ page }) => {
    const hub = { refuse: false };
    await openLed(page, "portrait", width, height, hub);
    await page.getByRole("button", { name: "Canvases" }).click();
    await page.getByTestId("pixel-pad").scrollIntoViewIfNeeded();
    hub.refuse = true;
    await page.getByRole("button", { name: "Add canvas" }).click();
    const kept = page.getByTestId("preview-canvas-kept");
    await expect(kept).toBeVisible();
    await page.getByTestId("pixel-pad").locator("visible=true").scrollIntoViewIfNeeded();

    const board = await stageRect(page);
    expect(board!.y).toBeGreaterThanOrEqual(0);
    expect(board!.y + board!.height).toBeLessThanOrEqual(height);
    const line = await kept.boundingBox();
    expect(line!.y + line!.height).toBeLessThanOrEqual(height);
  });
}

// FABLE-2700 must-fixes 1 and 2, on the canvas stage (A1, R2; A2): the document
// itself never scrolls; Layers is a sheet under the stage (A2), Brush still opens
// the pad as a sheet over the stage, above the bar, and its close goes back.
test("390px: Layers opens under the stage; Brush opens the pad over it, above the bar, and closes back to it", async ({
  page,
}) => {
  await openLed(page, "landscape", 390, 844);
  await page.getByRole("button", { name: "Canvases" }).click();
  const bar = page.getByRole("toolbar", { name: "Canvas tools" });
  await expect(bar).toBeVisible();
  const documentScrolls = () =>
    page.evaluate(() => document.scrollingElement!.scrollHeight > document.scrollingElement!.clientHeight);
  expect(await documentScrolls()).toBe(false);
  const sheet = page.locator('[data-slot="canvas-interim-sheet"]');

  await bar.getByRole("button", { name: "Layers" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.locator('[data-slot="canvas-phone-sheet"] [data-slot="canvas-layers-list"]')).toBeInViewport();
  await bar.getByRole("button", { name: "Layers" }).click();

  await bar.getByRole("button", { name: "Brush" }).click();
  await expect(sheet).toBeVisible();
  const pad = sheet.getByTestId("pixel-pad");
  await pad.scrollIntoViewIfNeeded();
  const padBox = await pad.boundingBox();
  const barBox = await bar.boundingBox();
  expect(padBox!.y + padBox!.height).toBeLessThanOrEqual(barBox!.y);
  expect(await documentScrolls()).toBe(false);
});

// FABLE-WALK-8 · L8-4: at coarse 900 the canvas bar ran under the nav rail
// (`Layers` read `ayers`, its left 64 px hit the sidebar). It takes the text
// bar's box: every item's left edge hits the item itself.
test.describe("coarse 900", () => {
  test.use({ hasTouch: true });

  test("900px coarse: every canvas bar item's left edge hits itself, right of the nav rail (L8-4)", async ({
    page,
  }) => {
    await openLed(page, "landscape", 900, 1180);
    await page.getByRole("button", { name: "Canvases" }).click();
    const bar = page.getByRole("toolbar", { name: "Canvas tools" });
    await expect(bar.getByRole("button")).toHaveText(["Layers", "Select", "Brush", "Shapes", "Text", "More"]);
    for (const item of await bar.getByRole("button").all()) {
      const box = (await item.boundingBox())!;
      const hitsItself = await item.evaluate(
        (el, [x, y]) => el.contains(document.elementFromPoint(x, y)),
        [box.x + 1, box.y + box.height / 2],
      );
      expect(hitsItself, `${await item.textContent()} at x ${box.x}`).toBe(true);
    }
  });
});

// L8-7 (496:81282): the pad's tools carry their words where the row has room
// for them (400 px). Canvas stage A1 (R2) puts the interim pad in the 22rem
// panel beside the stage, under that: at 1440 the rail is icons named by
// their labels and tooltips until C moves painting onto the stage.
test("1440px: the pad's tool rail beside the stage names its tools and says what Ctrl+Z undoes", async ({ page }) => {
  await openLed(page, "landscape", 1440, 900);
  await page.getByRole("button", { name: "Canvases" }).click();
  const rail = page.getByTestId("canvas-tool-rail").locator("visible=true");
  await expect(rail.getByRole("button", { name: "Brush" })).toBeVisible();
  await expect(rail).not.toHaveAttribute("data-labelled", "");
  await expect(page.getByText(/(Ctrl\+Z|⌘Z) undoes the last stroke/)).toBeVisible();
});

// FABLE-2702 must-fix 3: the rail is one row above a full-width pad and wraps
// rather than scrolls, so Undo and Redo are always in sight; words where they fit.
const railButtonsInside = async (page: Page) => {
  const rail = page.getByTestId("canvas-tool-rail").locator("visible=true");
  await rail.scrollIntoViewIfNeeded();
  const box = (await rail.boundingBox())!;
  for (const button of await rail.getByRole("button").all()) {
    const b = (await button.boundingBox())!;
    expect(b.x + b.width, `${await button.getAttribute("aria-label")}`).toBeLessThanOrEqual(box.x + box.width + 0.5);
    expect(b.x).toBeGreaterThanOrEqual(box.x - 0.5);
  }
  await expect(rail.getByRole("button", { name: "Undo" })).toBeInViewport();
};

test("900px: Undo and Redo are inside the pad's tool rail", async ({ page }) => {
  await openLed(page, "landscape", 900, 1180);
  await page.getByRole("button", { name: "Canvases" }).click();
  await page.getByTestId("pixel-pad").locator("visible=true").scrollIntoViewIfNeeded();
  await railButtonsInside(page);
});

test.describe("390 touch", () => {
  test.use({ hasTouch: true, isMobile: true });
  test("390px: Undo and Redo are inside the pad's tool rail", async ({ page }) => {
    await openLed(page, "landscape", 390, 844);
    await page.getByRole("button", { name: "Canvases" }).click();
    // The pad is in the Brush sheet over the stage (canvas stage A1, R2).
    await page.getByRole("toolbar", { name: "Canvas tools" }).getByRole("button", { name: "Brush" }).click();
    await page.getByTestId("canvas-tool-rail").locator("visible=true").scrollIntoViewIfNeeded();
    await railButtonsInside(page);
  });
});

// The rail is its own row, so its words cost the pad no zoom: the pad takes
// the largest zoom that fits its room (the next zoom up, at most 2× this one,
// would not fit). Canvas stage A1 narrowed the panel to 22rem beside the stage,
// so the old fixed 380 px no longer applies.
test("1440px: the rail costs the pad no zoom: it fills its room at the largest zoom that fits", async ({ page }) => {
  await openLed(page, "landscape", 1440, 900);
  await page.getByRole("button", { name: "Canvases" }).click();
  await railButtonsInside(page);
  const pad = page.getByTestId("pixel-pad").locator("visible=true");
  const padBox = (await pad.boundingBox())!;
  const room = (await pad.evaluate((el) => el.parentElement!.getBoundingClientRect().width)) - 10;
  expect(padBox.width).toBeLessThanOrEqual(room + 0.5);
  expect(padBox.width * 2).toBeGreaterThan(room);
});
