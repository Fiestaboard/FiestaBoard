import { expect, type Locator, type Page, test } from "@playwright/test";
import { getViolations, injectAxe } from "axe-playwright";

import { mockHub } from "./creator-ide-hub";

// Canvas stage B (spec rev 3; Figma 07c 3.11, 3.12, 3.16, 4.11, 4.13, 4.14):
// Rectangle, Ellipse and Line draw by dragging on the live board; Text places
// words and variables where they will show. On the phone the Shapes row arms a
// draw tool, and typing keeps the board in view: a 56 px input row over the
// keyboard, the variable list in the keyboard's place, its search over a 160 px
// stage. Every control is on screen and takes a tap; the zoom never moves.

const BOARD = {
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

const LOGO = {
  id: "logo",
  area: { row: 4, col: 3, rows: 7, cols: 20 },
  bleed: [],
  scale: 1,
  text: "hide",
  content: { background: "#000000", palette: {}, shapes: [] as object[], pixels: [] },
};

/** The editor on the Canvases surface of a page whose one canvas has *shapes*. */
async function openStage(page: Page, width: number, height: number, shapes: object[] = []) {
  await mockHub(page, { noProblems: true });
  const lines = ["Cafe hours", ...Array(BOARD.grid_rows - 1).fill("")];
  const led = {
    id: "kitchen-morning",
    name: "Cafe hours",
    type: "template",
    device_type: "panel",
    grid_rows: BOARD.grid_rows,
    grid_cols: BOARD.grid_cols,
    template: lines,
    line_metadata: lines.map(() => ({ alignment: "left", wrap: false })),
    duration_seconds: 30,
    revision: "r-live",
    canvases: [{ ...LOGO, content: { ...LOGO.content, shapes } }],
  };
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      const pathname = new URL(request.url()).pathname.slice(4);
      if (pathname === "/settings/board") {
        await route.fulfill({ json: { boards: [BOARD], devices: ["panel"], board_type: "black" } });
      } else if (pathname.startsWith("/v1/boards/")) {
        await route.fulfill({
          json: {
            ...BOARD,
            rows: BOARD.grid_rows,
            cols: BOARD.grid_cols,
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
        // No geometry: the stage works literal shapes' boxes out itself (the client port).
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
        await route.fulfill({ json: { valid: true, rows: BOARD.grid_rows, cols: BOARD.grid_cols, errors: [] } });
      } else {
        await route.fallback();
      }
    },
  );
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: "Template editor" })).toBeVisible();
  await page.getByRole("button", { name: "Canvases" }).first().click();
  await expect(page.locator('[data-slot="canvas-stage"]')).toBeVisible();
}

const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;
const zoom = (page: Page) => page.locator('[data-slot="canvas-stage"]').getAttribute("data-zoom");

async function expectNoSeriousAxe(page: Page, scope: string) {
  await injectAxe(page);
  const violations = await getViolations(page, scope, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
  });
  const serious = violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

/** The element at *locator*'s centre is it (or inside it): nothing covers it. */
async function expectTappable(locator: Locator) {
  await expect(locator.first()).toBeInViewport({ ratio: 1 });
  const hit = await locator.first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !!top && (top === el || el.contains(top));
  });
  expect(hit, String(locator)).toBe(true);
}

/** A screen point *(x, y)* content pixels into the logo canvas, from its outline on the stage. */
async function inLogo(page: Page, x: number, y: number) {
  const outline = (await box(page, '[data-stage-outline="logo"]'))!;
  const z = Number(await zoom(page));
  return { x: outline.x + (x + 0.5) * z, y: outline.y + (y + 0.5) * z };
}

for (const [width, height] of [
  [1440, 900],
  [1280, 800],
]) {
  test(`${width}px: the toolbar is Select · Rectangle · Ellipse · Line · Text · Pan`, async ({ page }) => {
    await openStage(page, width, height);
    const tools = page.locator('[data-slot="canvas-stage-toolbar"] [data-stage-tool]');
    await expect(tools).toHaveText(["Select", "Rectangle", "Ellipse", "Line", "Text", "Pan"]);
  });

  test(`${width}px: a mouse drag with Rectangle draws a 12 by 6 rectangle`, async ({ page }) => {
    await openStage(page, width, height);
    await page.locator('[data-stage-tool="rect"]').click();
    const from = await inLogo(page, 4, 2);
    const to = await inLogo(page, 15, 7);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.up();
    // The new shape is selected: the readout and its fields give what was stored.
    await expect(page.locator('[data-slot="canvas-stage-readout"]')).toHaveText("x 4 y 2 · 12 × 6");
    await expect(page.getByLabel("Width *", { exact: true })).toHaveValue("12");
    await expect(page.getByLabel("Height *", { exact: true })).toHaveValue("6");
  });

  test(`${width}px: the empty canvas's quick starts are on screen and take a click`, async ({ page }) => {
    await openStage(page, width, height);
    const starts = page.getByRole("group", { name: "Start with" }).getByRole("button");
    await expect(starts).toHaveCount(4);
    // On the empty canvas itself, in view without scrolling (Layers sits under the pad).
    for (let i = 0; i < 4; i++) await expectTappable(starts.nth(i));
  });

  test(`${width}px: the Text tool's click puts the caret on the board, in view`, async ({ page }) => {
    await openStage(page, width, height);
    await page.locator('[data-stage-tool="text"]').click();
    const at = await inLogo(page, 6, 4);
    await page.mouse.click(at.x, at.y);
    await expect(page.getByLabel("Text *")).toBeFocused();
    await page.keyboard.type("Sunny");
    await expect(page.locator('[data-slot="canvas-stage-caret"]')).toBeInViewport();
  });

  test(`${width}px: axe finds nothing serious in the stage's toolbar`, async ({ page }) => {
    await openStage(page, width, height);
    await expectNoSeriousAxe(page, '[data-slot="canvas-stage-toolbar"]');
  });
}

test.describe("phone", () => {
  test.use({ hasTouch: true, isMobile: true });
  const bar = (page: Page) => page.getByRole("toolbar", { name: "Canvas tools" });

  for (const [width, height] of [
    [390, 664],
    [390, 844],
  ]) {
    test(`${width} × ${height}: the Shapes row's three buttons are 44 px, on screen, and take a tap`, async ({
      page,
    }) => {
      await openStage(page, width, height);
      await bar(page).getByRole("button", { name: "Shapes" }).tap();
      const kinds = page.getByRole("group", { name: "Draw a shape" }).getByRole("button");
      await expect(kinds).toHaveText(["Rectangle", "Ellipse", "Line"]);
      for (let i = 0; i < 3; i++) {
        const b = (await kinds.nth(i).boundingBox())!;
        expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(44);
        await expectTappable(kinds.nth(i));
      }
    });

    test(`${width} × ${height}: a touch drag with Rectangle armed draws a rectangle`, async ({ page }) => {
      await openStage(page, width, height);
      await bar(page).getByRole("button", { name: "Shapes" }).tap();
      await page.getByRole("group", { name: "Draw a shape" }).getByRole("button", { name: "Rectangle" }).tap();
      const from = await inLogo(page, 2, 2);
      const to = await inLogo(page, 9, 5);
      const touch = await page.context().newCDPSession(page);
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from.x, y: from.y }] });
      for (let i = 1; i <= 6; i++)
        await touch.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: from.x + ((to.x - from.x) * i) / 6, y: from.y + ((to.y - from.y) * i) / 6 }],
        });
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      // The new shape is selected: the readout gives what was stored.
      await expect(page.locator('[data-slot="canvas-stage-readout"]')).toHaveText("x 2 y 2 · 8 × 4");
    });

    test(`${width} × ${height}: the empty canvas's quick starts are on screen and take a tap`, async ({ page }) => {
      await openStage(page, width, height);
      const starts = page.getByRole("group", { name: "Start with" }).getByRole("button");
      await expect(starts).toHaveCount(4);
      for (let i = 0; i < 4; i++) await expectTappable(starts.nth(i));
    });
  }

  /** On 390 × 664, the Text tool placed, then the keyboard up (the visual viewport 328 tall). */
  async function typing(page: Page) {
    await openStage(page, 390, 664);
    await bar(page).getByRole("button", { name: "Text" }).tap();
    const at = await inLogo(page, 4, 4);
    await page.touchscreen.tap(at.x, at.y);
    await expect(page.getByRole("textbox", { name: "Text" })).toBeFocused();
    // The keyboard: the visual viewport drops to what 4.13 leaves above it.
    await page.setViewportSize({ width: 390, height: 328 });
  }

  test("390 × 328, typing: the input row, { } and Done are on screen and take a tap", async ({ page }) => {
    await typing(page);
    await expectTappable(page.getByRole("textbox", { name: "Text" }));
    await expectTappable(page.getByRole("button", { name: "Insert a variable" }));
    await expectTappable(page.getByRole("button", { name: "Done" }));
  });

  test("390 × 328, typing: the stage keeps 272 over the 56 px input row", async ({ page }) => {
    await typing(page);
    await expect.poll(async () => (await box(page, '[data-slot="canvas-phone-stage"]')).height).toBe(272);
    expect((await box(page, '[data-slot="canvas-text-input-row"]')).height).toBe(56);
  });

  test("390 × 328, typing: the caret's line is on screen", async ({ page }) => {
    await typing(page);
    await page.keyboard.type("Sunny");
    await expect(page.locator('[data-slot="canvas-stage-caret"]')).toBeInViewport();
  });

  test("390 × 328, typing: the keyboard coming up doesn't change the zoom", async ({ page }) => {
    await openStage(page, 390, 664);
    const before = await zoom(page);
    await bar(page).getByRole("button", { name: "Text" }).tap();
    const at = await inLogo(page, 4, 4);
    await page.touchscreen.tap(at.x, at.y);
    await page.setViewportSize({ width: 390, height: 328 });
    await expect(page.locator('[data-slot="canvas-phone-shell"]')).toHaveAttribute("data-text-mode", "typing");
    expect(await zoom(page)).toBe(before);
  });

  test("390 × 328, search: the stage keeps 160 over the search row and two results", async ({ page }) => {
    await typing(page);
    await page.getByRole("button", { name: "Insert a variable" }).tap();
    await page.setViewportSize({ width: 390, height: 664 });
    const search = page.locator('[data-slot="canvas-text-variable-list"] input').first();
    await search.tap();
    await page.setViewportSize({ width: 390, height: 328 });
    await expect(page.locator('[data-slot="canvas-phone-shell"]')).toHaveAttribute("data-text-mode", "search");
    await expect.poll(async () => (await box(page, '[data-slot="canvas-phone-stage"]')).height).toBe(160);
    await expect(search).toBeInViewport();
    // Results under the search row, above the keyboard (4.14): the first whole; the shared
    // picker's group heading takes part of the second's row (the picker isn't forked here).
    const options = page.locator('[data-slot="canvas-text-variable-list"] [role="option"]');
    await expect(options.nth(0)).toBeInViewport({ ratio: 1 });
    await expect(options.nth(1)).toBeInViewport();
  });

  test("390 × 664: the variable list takes the keyboard's place, its rows at least 56 px", async ({ page }) => {
    await typing(page);
    await page.getByRole("button", { name: "Insert a variable" }).tap();
    await page.setViewportSize({ width: 390, height: 664 });
    const list = page.locator('[data-slot="canvas-text-variable-list"]');
    await expect(list).toBeInViewport();
    const option = list.getByRole("option").first();
    await expect(option).toBeVisible();
    expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(56);
  });

  test("390 × 328: axe finds nothing serious in the input row", async ({ page }) => {
    await typing(page);
    await expectNoSeriousAxe(page, '[data-slot="canvas-text-input-row"]');
  });

  test("390 × 664: axe finds nothing serious in the variable list", async ({ page }) => {
    await typing(page);
    await page.getByRole("button", { name: "Insert a variable" }).tap();
    await page.setViewportSize({ width: 390, height: 664 });
    await expect(page.locator('[data-slot="canvas-text-variable-list"]')).toBeVisible();
    await expectNoSeriousAxe(page, '[data-slot="canvas-text-variable-list"]');
  });
});
