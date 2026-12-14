import { expect, type Locator, type Page, test } from "@playwright/test";
import { getViolations, injectAxe } from "axe-playwright";

import { mockHub } from "./creator-ide-hub";

// Canvas stage C (spec rev 3; Figma 07c 3.11, 3.13, 4.15, 4.16): Brush, Eraser,
// Fill and Pick colour paint on the live board. On the phone Brush puts a 120
// px palette under the board (never over it); one finger paints, two pan, and a
// stroke that becomes a pinch leaves nothing; the loupe shows the touched pixel
// above the finger, clear of the edges. The zoom and the board never move.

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
        // Geometry only for a text with a variable (its value, "72", is the hub's to know); else
        // none, and the stage works literal shapes' boxes out itself (the client port).
        const body = request.postDataJSON() as {
          template: string[];
          request_seq?: number;
          canvases?: { content?: { shapes?: Record<string, unknown>[] } }[];
        };
        const shapes = body.canvases?.[0]?.content?.shapes ?? [];
        const variable = shapes.some((shape) => typeof shape.text === "string" && shape.text.includes("{{"));
        await route.fulfill({
          json: {
            rendered: body.template.join("\n"),
            lines: body.template,
            line_count: body.template.length,
            charset: "led_5x7",
            charset_issues: [],
            layers: [],
            canvas_issues: [],
            ...(variable &&
              body.request_seq != null && {
                request_seq: body.request_seq,
                canvas_geometry: [
                  {
                    canvas_id: "logo",
                    bleed: [],
                    placement: { x: 12, y: 24, width: 119, height: 55, scale: 1 },
                    content_from: "content",
                    content_size: [119, 55],
                    fit: { x: 0, y: 0, width: 119, height: 55 },
                    factor: { x: 1, y: 1 },
                    shapes: shapes.map((shape, index) => ({
                      index,
                      instance: null,
                      type: shape.type,
                      values: {
                        ...shape,
                        ...(typeof shape.text === "string" && { text: shape.text.replace(/\{\{[^}]*\}\}/g, "72") }),
                      },
                      box: null,
                      clipped: false,
                      filled: true,
                      stroked: false,
                      skipped: null,
                    })),
                  },
                ],
              }),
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

/** Nothing covers *locator*: the element at its centre is it (or inside it). */
async function expectUncovered(locator: Locator) {
  await expect(locator.first()).toBeInViewport({ ratio: 1 });
  const hit = await locator.first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !!top && (top === el || el.contains(top));
  });
  expect(hit, String(locator)).toBe(true);
}

/** The caret on the board, with nothing (a pill, the sheet) over its middle. */
async function expectCaretUncovered(page: Page) {
  const caret = page.locator('[data-slot="canvas-stage-caret"]');
  await expect(caret).toBeInViewport({ ratio: 1 });
  const covered = await caret.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !top || !!top.closest("button, [data-slot=canvas-phone-sheet]");
  });
  expect(covered).toBe(false);
}

/** A screen point *(x, y)* content pixels into the logo canvas, from its outline on the stage. */
async function inLogo(page: Page, x: number, y: number) {
  const outline = (await box(page, '[data-stage-outline="logo"]'))!;
  const z = Number(await zoom(page));
  return { x: outline.x + (x + 0.5) * z, y: outline.y + (y + 0.5) * z };
}

const readout = (page: Page) => page.locator('[data-slot="canvas-stage-readout"]');

/**
 * *locator*'s box once layout has settled: the same over six frames in a row and at
 * least 250 ms (a page transition easing over several frames can repeat one value
 * for two frames; CI caught a 0.6 px ease with motion allowed).
 */
async function settledBox(locator: Locator) {
  const page = locator.page();
  let last = await locator.boundingBox();
  let same = 0;
  const started = Date.now();
  for (let i = 0; i < 120 && (same < 6 || Date.now() - started < 250); i++) {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
    const next = await locator.boundingBox();
    same = next && last && next.x === last.x && next.y === last.y && next.width === last.width ? same + 1 : 0;
    last = next;
  }
  return last;
}

/** A touch held, moved and lifted through CDP (Playwright's tap lifts at once). */
async function touchPath(
  page: Page,
  points: { x: number; y: number }[],
  { hold }: { hold?: () => Promise<void> } = {},
) {
  const cdp = await page.context().newCDPSession(page);
  const at = (p: { x: number; y: number }) => [{ x: p.x, y: p.y, id: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(points[0]) });
  for (const p of points.slice(1))
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(p) });
  if (hold) await hold();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

for (const [width, height] of [
  [1440, 900],
  [1280, 800],
]) {
  test(`${width}px: the toolbar is Select · Rectangle · Ellipse · Line · Text · Brush · Eraser · Fill · Pick colour · Pan`, async ({
    page,
  }) => {
    await openStage(page, width, height);
    const tools = page.locator('[data-slot="canvas-stage-toolbar"] [data-stage-tool]');
    await expect(tools).toHaveText([
      "Select",
      "Rectangle",
      "Ellipse",
      "Line",
      "Text",
      "Brush",
      "Eraser",
      "Fill",
      "Pick colour",
      "Pan",
    ]);
  });

  test(`${width}px: a mouse stroke with Brush paints six pixels`, async ({ page }) => {
    await openStage(page, width, height);
    await page.locator('[data-stage-tool="brush"]').click();
    const from = await inLogo(page, 4, 3);
    const to = await inLogo(page, 9, 3);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 3 });
    await page.mouse.up();
    await expect(page.locator('[data-slot="canvas-paint-panel"]')).toContainText("6 painted");
  });

  test(`${width}px: the paint panel takes the selection's place, in view`, async ({ page }) => {
    await openStage(page, width, height);
    await page.locator('[data-stage-tool="brush"]').click();
    await expect(page.locator('[data-slot="canvas-paint-panel"]')).toBeInViewport();
  });

  test(`${width}px: the hovered pixel's readout is on screen`, async ({ page }) => {
    await openStage(page, width, height);
    await page.locator('[data-stage-tool="brush"]').click();
    const at = await inLogo(page, 7, 3);
    await page.mouse.move(at.x, at.y);
    await expect(readout(page)).toHaveText(/^x 7 y 3 · /);
    await expect(readout(page)).toBeInViewport();
  });

  // FABLE-2712 must-fix 2: the view follows the keyboard pixel cursor (never zooming).
  test(`${width}px: the stage scrolls to keep the keyboard pixel cursor in view`, async ({ page }) => {
    await openStage(page, width, height);
    const viewport = page.locator('[data-slot="canvas-stage-viewport"]');
    await viewport.focus();
    for (let i = 0; i < 4; i++) await page.keyboard.press("+");
    const z = await zoom(page);
    await viewport.evaluate((el) => el.scrollTo(el.scrollWidth, el.scrollHeight));
    await page.keyboard.press("b");
    for (let i = 0; i < 60; i++) await page.keyboard.press("ArrowLeft");
    for (let i = 0; i < 30; i++) await page.keyboard.press("ArrowUp");
    const cursor = page.locator('[data-slot="canvas-stage-paint-cursor"]');
    await expect(cursor).toHaveAttribute("data-pixel", "0,0");
    const frame = (await page.locator('[data-slot="canvas-stage-frame"]').boundingBox())!;
    const c = (await cursor.boundingBox())!;
    expect(c.x).toBeGreaterThanOrEqual(frame.x);
    expect(c.y).toBeGreaterThanOrEqual(frame.y);
    expect(c.x + c.width).toBeLessThanOrEqual(frame.x + frame.width);
    expect(c.y + c.height).toBeLessThanOrEqual(frame.y + frame.height);
    expect(await zoom(page)).toBe(z);
  });

  // FABLE-2712 must-fix 3: Space+drag pans; it never paints, and Space never scrolls the stage.
  test(`${width}px: Space held with a drag paints nothing`, async ({ page }) => {
    await openStage(page, width, height);
    await page.locator('[data-stage-tool="brush"]').click();
    const from = await inLogo(page, 20, 20);
    const to = await inLogo(page, 40, 30);
    await page.keyboard.down(" ");
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up(" ");
    await expect(page.locator('[data-slot="canvas-paint-panel"]')).toContainText("0 painted");
  });

  test(`${width}px: Space alone doesn't scroll the stage`, async ({ page }) => {
    await openStage(page, width, height);
    const viewport = page.locator('[data-slot="canvas-stage-viewport"]');
    await viewport.focus();
    for (let i = 0; i < 4; i++) await page.keyboard.press("+");
    await page.keyboard.press("b");
    // From the top, with room below: a browser pages a focused scroller down on Space.
    await viewport.evaluate((el) => el.scrollTo(0, 0));
    expect(await viewport.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(40);
    const before = await viewport.evaluate((el) => el.scrollTop);
    await page.keyboard.press(" ");
    await page.waitForTimeout(300);
    expect(await viewport.evaluate((el) => el.scrollTop)).toBe(before);
  });

  for (const motion of ["reduce", "no-preference"] as const) {
    test(`${width}px, ${motion} motion: arming Brush and painting move neither the board nor the zoom`, async ({
      page,
    }) => {
      await openStage(page, width, height);
      await page.emulateMedia({ reducedMotion: motion });
      const board = page.locator('[data-slot="canvas-stage-board"]');
      const before = await settledBox(board);
      const z = await zoom(page);
      await page.locator('[data-stage-tool="brush"]').click();
      const at = await inLogo(page, 5, 5);
      await page.mouse.click(at.x, at.y);
      const after = await settledBox(board);
      expect(after!.x).toBe(before!.x);
      expect(after!.y).toBe(before!.y);
      expect(await zoom(page)).toBe(z);
    });
  }
}

for (const [width, height] of [
  [390, 664],
  [390, 844],
]) {
  test.describe(`phone ${width} × ${height}`, () => {
    test.use({ hasTouch: true, isMobile: true });

    test(`${width} × ${height}: Brush opens the 120 px palette under the board`, async ({ page }) => {
      await openStage(page, width, height);
      await page.getByRole("toolbar", { name: "Canvas tools" }).getByRole("button", { name: "Brush" }).tap();
      const palette = page.locator('[data-slot="canvas-paint-palette"]');
      await expect(palette).toBeInViewport();
      const sheet = await settledBox(page.locator('[data-slot="canvas-phone-sheet"]'));
      expect(sheet!.height).toBeLessThanOrEqual(121);
      const stage = await settledBox(page.locator('[data-slot="canvas-stage"]'));
      expect(stage!.height).toBeGreaterThanOrEqual(240);
      expect(stage!.y + stage!.height).toBeLessThanOrEqual(sheet!.y + 1);
      await expect(page.locator('[data-stage-outline="logo"]')).toBeInViewport();
    });

    test(`${width} × ${height}: every swatch, the eraser swatch included, is 44 px and takes a tap`, async ({
      page,
    }) => {
      await openStage(page, width, height);
      await page.getByRole("toolbar", { name: "Canvas tools" }).getByRole("button", { name: "Brush" }).tap();
      const swatches = page.locator('[data-slot="canvas-paint-palette"] [data-swatch]');
      expect(await swatches.count()).toBeGreaterThanOrEqual(4);
      for (const swatch of [swatches.first(), page.locator('[data-swatch="none"]')]) {
        const b = (await swatch.boundingBox())!;
        expect(b.width).toBeGreaterThanOrEqual(44);
        expect(b.height).toBeGreaterThanOrEqual(44);
        await expectUncovered(swatch);
      }
      await page.locator('[data-swatch="none"]').tap();
      await expect(page.locator('[data-swatch="none"]')).toHaveAttribute("aria-pressed", "true");
    });

    test(`${width} × ${height}: the palette row fits the screen, # included`, async ({ page }) => {
      await openStage(page, width, height);
      await page.getByRole("toolbar", { name: "Canvas tools" }).getByRole("button", { name: "Brush" }).tap();
      const hex = page.locator('[data-slot="canvas-paint-palette"]').getByRole("button", { name: "Hex colour" });
      await expect(hex).toBeInViewport({ ratio: 1 });
      await expectUncovered(hex);
    });

    test(`${width} × ${height}: one finger paints the board`, async ({ page }) => {
      await openStage(page, width, height);
      const bar = page.getByRole("toolbar", { name: "Canvas tools" });
      await bar.getByRole("button", { name: "Brush" }).tap();
      await touchPath(page, [await inLogo(page, 4, 3), await inLogo(page, 8, 3)]);
      await bar.getByRole("button", { name: "Brush" }).tap();
      await bar.getByRole("button", { name: "Layers" }).tap();
      await expect(page.locator('[data-slot="canvas-pixels-row"]')).toContainText(/\d+ painted/);
    });

    test(`${width} × ${height}: a stroke that becomes a pinch paints nothing`, async ({ page }) => {
      await openStage(page, width, height);
      const bar = page.getByRole("toolbar", { name: "Canvas tools" });
      await bar.getByRole("button", { name: "Brush" }).tap();
      const a = await inLogo(page, 4, 3);
      const b = await inLogo(page, 20, 20);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...a, id: 1 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: a.x + 12, y: a.y, id: 1 }] });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [
          { x: a.x + 12, y: a.y, id: 1 },
          { ...b, id: 2 },
        ],
      });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await cdp.detach();
      await bar.getByRole("button", { name: "Brush" }).tap();
      await bar.getByRole("button", { name: "Layers" }).tap();
      await expect(page.locator('[data-slot="canvas-layers-list"]')).toBeVisible();
      await expect(page.locator('[data-slot="canvas-pixels-row"]')).toHaveCount(0);
    });

    for (const edge of ["left", "right", "top"] as const) {
      test(`${width} × ${height}: at the canvas's ${edge} edge the loupe and its label stay 24 px inside the stage`, async ({
        page,
      }) => {
        await openStage(page, width, height);
        await page.getByRole("toolbar", { name: "Canvas tools" }).getByRole("button", { name: "Brush" }).tap();
        const stage = (await settledBox(page.locator('[data-slot="canvas-stage-frame"]')))!;
        const canvas = (await page.locator('[data-stage-outline="logo"]').boundingBox())!;
        // Where the canvas and the stage overlap: every probe point is on both.
        const x0 = Math.max(canvas.x, stage.x) + 3;
        const x1 = Math.min(canvas.x + canvas.width, stage.x + stage.width) - 3;
        const y0 = Math.max(canvas.y, stage.y) + 3;
        const y1 = Math.min(canvas.y + canvas.height, stage.y + stage.height) - 3;
        const at =
          edge === "left"
            ? { x: x0, y: (y0 + y1) / 2 }
            : edge === "right"
              ? { x: x1, y: (y0 + y1) / 2 }
              : { x: (x0 + x1) / 2, y: y0 };
        await touchPath(page, [at], {
          hold: async () => {
            for (const part of ['[data-slot="canvas-stage-loupe"]', '[data-slot="canvas-stage-loupe-label"]']) {
              const el = page.locator(part);
              await expect(el).toBeInViewport({ ratio: 1 });
              const b = (await el.boundingBox())!;
              expect(b.x, part).toBeGreaterThanOrEqual(stage.x + 24);
              expect(b.x + b.width, part).toBeLessThanOrEqual(stage.x + stage.width - 24);
              expect(b.y, part).toBeGreaterThanOrEqual(stage.y + 24);
              expect(b.y + b.height, part).toBeLessThanOrEqual(stage.y + stage.height - 24);
            }
          },
        });
        await expect(page.locator('[data-slot="canvas-stage-loupe"]')).toHaveCount(0);
      });
    }

    // FABLE-2712 must-fix 4.
    test(`${width} × ${height}: Layers opens while the brush is armed`, async ({ page }) => {
      await openStage(page, width, height);
      const bar = page.getByRole("toolbar", { name: "Canvas tools" });
      await bar.getByRole("button", { name: "Brush" }).tap();
      await bar.getByRole("button", { name: "Layers" }).tap();
      await expect(page.locator('[data-slot="canvas-phone-sheet"] [data-slot="canvas-layers-list"]')).toBeInViewport();
    });
  });
}
