import { expect, type Page, test } from "@playwright/test";
import { getViolations, injectAxe } from "axe-playwright";

import { mockHub } from "./creator-ide-hub";

// Canvas stage A1 (spec rev 3; Figma 07c 3.11, 4.11, 4.17, 4.19, 4.20):
// on the Canvases surface the live LED board is the stage. At 1440 Fit shows
// the whole 32 × 13 board at 4×; on a phone the layout follows the rule —
// header 52 · stage ≥ 240 · sheet ≤ 40% · bar 64 — with Undo / Redo on the
// stage, touch handles ≥ 24 px from the screen's edges and every target ≥ 44 px.

/** A FiestaPanel LED matrix: 32 × 13 cells of 5×7 (192 × 108 pixels). */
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
  content: { background: "#000000", palette: {}, shapes: [], pixels: [] },
};

async function openStage(page: Page, width: number, height: number, canvases: unknown[] = [LOGO]) {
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
    canvases,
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

/** Fails on critical and serious axe findings inside *scope*. */
async function expectNoSeriousAxe(page: Page, scope: string) {
  await injectAxe(page);
  const violations = await getViolations(page, scope, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
  });
  const serious = violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

test("1440px: Fit shows all 32 columns (at least 4×), the stage beside the canvas panel", async ({ page }) => {
  await openStage(page, 1440, 900);
  const stage = page.locator('[data-slot="canvas-stage"]');
  const viewport = await box(page, '[data-slot="canvas-stage-viewport"]');
  // Fit: the largest whole zoom that shows the whole board with 24 px around it
  // (4× in the app at 1440; this window has no nav rail, so a little more room).
  const fit = Math.floor(Math.min((viewport.width - 48) / 192, (viewport.height - 48) / 108));
  expect(fit).toBeGreaterThanOrEqual(4);
  await expect(stage).toHaveAttribute("data-zoom", String(fit));
  const board = await box(page, '[data-slot="canvas-stage-board"]');
  expect(board.width).toBe(192 * fit);
  expect(board.x).toBeGreaterThanOrEqual(viewport.x);
  expect(board.x + board.width).toBeLessThanOrEqual(viewport.x + viewport.width);
  expect(board.y + board.height).toBeLessThanOrEqual(viewport.y + viewport.height);
  expect(viewport.height).toBeGreaterThanOrEqual(240);
  // The panel is beside it, not under it.
  const panel = await box(page, '[data-testid="canvases-panel"]');
  expect(panel.x + panel.width).toBeLessThanOrEqual(viewport.x);
  // Only what works on the stage: Select, B's Rectangle, Ellipse, Line and Text, Pan, Undo, Redo, zoom.
  const toolbar = page.getByRole("toolbar", { name: "Canvas stage tools" });
  await expect(toolbar.getByRole("button", { name: "Select" })).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "Pan" })).toBeVisible();
  await expect(toolbar.getByRole("button")).toHaveCount(11);
});

for (const [width, height] of [
  [1280, 800],
  [1440, 900],
]) {
  test(`${width}px: the Canvas panel's Row, Column, Rows and Columns read whole, side by side (FABLE-2706 must-fix 2)`, async ({
    page,
  }) => {
    await openStage(page, width, height);
    const panel = await box(page, '[data-testid="canvases-panel"]');
    const fields = page.locator('[data-slot="canvas-area-fields"]');
    await fields.scrollIntoViewIfNeeded();
    const boxes: { x: number; y: number; width: number; height: number }[] = [];
    for (const name of ["Row", "Column", "Rows", "Columns"]) {
      const input = fields.getByLabel(name, { exact: true });
      await expect(input).toHaveValue(/\d+/);
      const b = (await input.boundingBox())!;
      // Room for a two-digit value.
      expect(b.width, name).toBeGreaterThanOrEqual(48);
      boxes.push(b);
    }
    for (const button of await fields.getByRole("button").all()) boxes.push((await button.boundingBox())!);
    for (const b of boxes) expect(b.x + b.width).toBeLessThanOrEqual(panel.x + panel.width + 0.5);
    // Nothing overlaps anything else.
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const [a, b] = [boxes[i], boxes[j]];
        const overlap =
          a.x < b.x + b.width - 0.5 &&
          b.x < a.x + a.width - 0.5 &&
          a.y < b.y + b.height - 0.5 &&
          b.y < a.y + a.height - 0.5;
        expect(overlap, `${i} and ${j}`).toBe(false);
      }
  });
}

test("1440px: a drag held at the stage's edge scrolls the stage (auto-inset)", async ({ page }) => {
  await openStage(page, 1440, 900);
  const stage = page.locator('[data-slot="canvas-stage-viewport"]');
  // Select (which settles on Fit), then zoom in so the board is wider than the stage.
  const firstZoom = Number(await page.locator('[data-slot="canvas-stage"]').getAttribute("data-zoom"));
  const first = await box(page, '[data-slot="canvas-stage-active"]');
  await page.mouse.click(first.x + 20, first.y + 20);
  await stage.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("+");
  await expect(page.locator('[data-slot="canvas-stage"]')).toHaveAttribute("data-zoom", "8");
  // `data-zoom` changes with the key; the board's new size lands a frame or two later
  // (reduced motion turns every size change into a 0.01 ms transition). Measure where
  // to press only once the canvas is drawn at its 8× width.
  await expect
    .poll(async () => (await box(page, '[data-slot="canvas-stage-active"]')).width)
    .toBeGreaterThanOrEqual((first.width * 8) / firstZoom - 1);
  const active = await box(page, '[data-slot="canvas-stage-active"]');
  const view = await box(page, '[data-slot="canvas-stage-viewport"]');
  const startX = Math.max(view.x + 40, active.x + 20);
  const startY = Math.max(view.y + 40, active.y + 20);
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(view.x + view.width - 6, startY, { steps: 8 });
  // The press caught the canvas: its drag is under way (the ghost marks where it began).
  await expect(page.locator('[data-slot="canvas-stage-ghost"]')).toBeVisible();
  const before = await stage.evaluate((el) => el.scrollLeft);
  // The stage steps every 40 ms while the drag is held: hold until it has scrolled.
  await expect.poll(() => stage.evaluate((el) => el.scrollLeft)).toBeGreaterThan(before);
  await page.mouse.up();
});

test("1440px: a selected canvas shows its handles, grid and readout; axe finds nothing serious on the stage", async ({
  page,
}) => {
  await openStage(page, 1440, 900);
  const active = await box(page, '[data-slot="canvas-stage-active"]');
  await page.mouse.click(active.x + active.width / 2, active.y + active.height / 2);
  await expect(page.locator("[data-stage-handle]")).toHaveCount(8);
  await expect(page.locator('[data-slot="canvas-stage-cell-grid"]')).toHaveCount(1);
  await expect(page.locator('[data-slot="canvas-stage-readout"]')).toHaveText("Row 4, Column 3 · 7 rows × 20 columns");
  await expectNoSeriousAxe(page, '[data-slot="canvas-stage"]');
});

for (const [width, height] of [
  [390, 664],
  [390, 844],
]) {
  test.describe(`${width} × ${height} touch`, () => {
    test.use({ hasTouch: true, isMobile: true });

    test(`${width} × ${height}: header 52, stage ≥ 240, sheet ≤ 40%, bar 64, Undo and Redo on the stage`, async ({
      page,
    }) => {
      await openStage(page, width, height);
      const header = await box(page, '[data-slot="canvas-phone-header"]');
      const stage = await box(page, '[data-slot="canvas-stage-viewport"]');
      const bar = await box(page, '[data-slot="canvas-touch-bar"]');
      expect(header.height).toBe(52);
      expect(stage.height).toBeGreaterThanOrEqual(240);
      expect(bar.height).toBe(64);
      expect(bar.y + bar.height).toBeLessThanOrEqual(height);
      await expect(page.getByRole("toolbar", { name: "Canvas tools" }).getByRole("button")).toHaveText([
        "Layers",
        "Select",
        "Brush",
        "Shapes",
        "Text",
        "More",
      ]);
      const shell = page.locator('[data-slot="canvas-phone-shell"]');
      await expect(shell.getByRole("button", { name: "Undo" })).toBeInViewport();
      await expect(shell.getByRole("button", { name: "Redo" })).toBeInViewport();
      // The document itself never scrolls.
      expect(
        await page.evaluate(() => document.scrollingElement!.scrollHeight <= document.scrollingElement!.clientHeight),
      ).toBe(true);

      // Select the canvas: the peek sheet, at most 40% of the screen.
      const active = await box(page, '[data-slot="canvas-stage-active"]');
      await page.touchscreen.tap(active.x + active.width / 2, active.y + active.height / 2);
      await expect(page.locator('[data-slot="canvas-area-stepper"]')).toBeVisible();
      const sheet = await box(page, '[data-slot="canvas-phone-sheet"]');
      expect(sheet.height).toBeLessThanOrEqual(0.4 * height);
      expect((await box(page, '[data-slot="canvas-stage-viewport"]')).height).toBeGreaterThanOrEqual(240);

      // No handle within 24 px of the screen's edges, or under the stage's top overlays.
      const handles = await page.locator("[data-stage-handle]").all();
      expect(handles.length).toBeGreaterThan(0);
      for (const handle of handles) {
        const b = (await handle.boundingBox())!;
        const cx = b.x + b.width / 2;
        const cy = b.y + b.height / 2;
        expect(cx, (await handle.getAttribute("data-stage-handle")) ?? "handle").toBeGreaterThanOrEqual(24);
        expect(cx).toBeLessThanOrEqual(width - 24);
        expect(cy).toBeGreaterThanOrEqual(stage.y + 24);
        expect(cy).toBeLessThanOrEqual(stage.y + stage.height - 24);
      }

      // Every target on the shell is a finger's 44 px.
      for (const target of await shell.locator("button:visible, [data-stage-handle]").all()) {
        const b = (await target.boundingBox())!;
        const name = (await target.getAttribute("aria-label")) ?? (await target.textContent());
        expect(b.width, `${name} width`).toBeGreaterThanOrEqual(44);
        expect(b.height, `${name} height`).toBeGreaterThanOrEqual(44);
      }
      await expectNoSeriousAxe(page, '[data-slot="canvas-phone-shell"]');
    });

    test(`${width} × ${height}: Brush opens the pad as a full-height sheet over the stage, and closes back to it`, async ({
      page,
    }) => {
      await openStage(page, width, height);
      const header = await box(page, '[data-slot="canvas-phone-header"]');
      const bar = await box(page, '[data-slot="canvas-touch-bar"]');
      await page.getByRole("toolbar", { name: "Canvas tools" }).getByRole("button", { name: "Brush" }).tap();
      const sheet = page.locator('[data-slot="canvas-interim-sheet"]');
      await expect(sheet).toBeVisible();
      const b = (await sheet.boundingBox())!;
      expect(b.y).toBeLessThanOrEqual(header.y + header.height + 1);
      expect(b.y + b.height).toBeGreaterThanOrEqual(bar.y - 1);
      // The pad is on screen, not below the sheet's fold (FABLE-2706 must-fix 5).
      await expect(sheet.getByTestId("pixel-pad")).toBeInViewport();
      await expectNoSeriousAxe(page, '[data-slot="canvas-interim-sheet"]');
      await sheet.getByRole("button", { name: "Back to the board" }).tap();
      await expect(sheet).toBeHidden();
      await expect(page.locator('[data-slot="canvas-stage"]')).toBeVisible();
    });

    test(`${width} × ${height}: a page with no canvas shows the true board and a 44 px Add canvas`, async ({
      page,
    }) => {
      await openStage(page, width, height, []);
      const add = page.locator('[data-slot="canvas-stage-empty"]').getByRole("button", { name: "Add canvas" });
      await expect(add).toBeVisible();
      expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await add.tap();
      await expect(page.locator('[data-slot="canvas-stage-active"]')).toBeVisible();
      await expect(page.locator('[data-slot="canvas-menu-pill"]')).toHaveText(/canvas1/);
    });

    test(`${width} × ${height}: with no canvas the board is readable and Undo takes a tap (FABLE-2706 must-fix 1)`, async ({
      page,
    }) => {
      await openStage(page, width, height);
      // Delete the last canvas from the canvas menu: the empty state comes back.
      await page.locator('[data-slot="canvas-menu-pill"]').tap();
      await page.getByRole("menuitem", { name: "Delete canvas" }).tap();
      await expect(page.locator('[data-slot="canvas-stage-empty"]')).toBeVisible();
      await expect(page.locator('[data-slot="canvas-stage"]')).toHaveAttribute("data-zoom", "3");
      // The board's text isn't under the empty state's card.
      const card = await box(page, '[data-slot="canvas-stage-empty"]');
      const board = await box(page, '[data-slot="canvas-stage-board"]');
      expect(card.y).toBeGreaterThan(board.y + 8 * 3);
      // Undo is on top, and a tap on it brings the canvas back.
      const undo = page.locator('[data-slot="canvas-phone-shell"]').getByRole("button", { name: "Undo" });
      const u = (await undo.boundingBox())!;
      const hit = await page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.closest("button")?.getAttribute("aria-label"),
        [u.x + u.width / 2, u.y + u.height / 2],
      );
      expect(hit).toBe("Undo");
      await undo.tap();
      await expect(page.locator('[data-slot="canvas-menu-pill"]')).toHaveText(/logo/);
    });

    test(`${width} × ${height}: the zoom pill names the board and zooms without a pinch`, async ({ page }) => {
      await openStage(page, width, height);
      const pill = page.locator('[data-slot="canvas-stage-zoom-pill"]');
      const zoom = Number(await page.locator('[data-slot="canvas-stage"]').getAttribute("data-zoom"));
      await expect(pill).toHaveText(`LED A · ${zoom}×`);
      await pill.tap();
      await page.getByRole("menuitem", { name: "Zoom out" }).tap();
      await expect(page.locator('[data-slot="canvas-stage"]')).toHaveAttribute("data-zoom", String(zoom - 1));
    });
  });
}
