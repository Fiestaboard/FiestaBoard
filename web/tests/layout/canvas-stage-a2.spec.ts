import { expect, type Locator, type Page, test } from "@playwright/test";
import { getViolations, injectAxe } from "axe-playwright";

import { mockHub } from "./creator-ide-hub";

// Canvas stage A2 (spec rev 3; Figma 07c 3.11, 3.15, 4.11, 4.12, 4.16, 4.18):
// shapes are selected and edited on the live board. Desktop: Layers and the
// inspector replace the Shapes tab beside the stage. Phone: Layers is a sheet
// at the 40% cap under the stage, the inspector a 172 px peek with a stepper;
// the stage keeps 240 and every handle and button is on screen and takes a tap.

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

const BAR = { type: "rect", x: 20, y: 20, w: 60, h: 10, fill: "#ff0000", name: "Progress track" };
const BOUND = { type: "rect", x: 20, y: 36, w: "{{progress.width}}", h: 8, fill: "#00ff00" };
const LOGO = {
  id: "logo",
  area: { row: 4, col: 3, rows: 7, cols: 20 },
  bleed: [],
  scale: 1,
  text: "hide",
  content: { background: "#000000", palette: {}, shapes: [BAR, BOUND], pixels: [] },
};

async function openStage(page: Page, width: number, height: number) {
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
    canvases: [LOGO],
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
        const body = request.postDataJSON() as { template: string[]; request_seq?: number };
        // The hub's geometry for the stage (A0): the bound bar is 62 wide today.
        const placement = { x: 12, y: 24, width: 119, height: 55, scale: 1 };
        const entry = (index: number, box: object, values: object) => ({
          index,
          instance: null,
          type: "rect",
          values,
          box,
          clipped: false,
          filled: true,
          stroked: false,
          skipped: null,
        });
        await route.fulfill({
          json: {
            rendered: body.template.join("\n"),
            lines: body.template,
            line_count: body.template.length,
            charset: "led_5x7",
            charset_issues: [],
            layers: [],
            canvas_issues: [],
            ...(body.request_seq != null && {
              request_seq: body.request_seq,
              canvas_geometry: [
                {
                  canvas_id: "logo",
                  bleed: [],
                  placement,
                  content_from: "content",
                  content_size: [119, 55],
                  fit: { x: 0, y: 0, width: 119, height: 55 },
                  factor: { x: 1, y: 1 },
                  shapes: [
                    entry(0, { x: 20, y: 20, w: 60, h: 10 }, { x: 20, y: 20, w: 60, h: 10 }),
                    entry(1, { x: 20, y: 36, w: 62, h: 8 }, { x: 20, y: 36, w: 62, h: 8 }),
                  ],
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
  const hit = await locator.first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !!top && (top === el || el.contains(top));
  });
  expect(hit, String(locator)).toBe(true);
}

for (const [width, height] of [
  [1440, 900],
  [1280, 800],
]) {
  test(`${width}px: no Shapes tab; Layers lists the shapes and a click selects one on the stage with its handles`, async ({
    page,
  }) => {
    await openStage(page, width, height);
    await expect(page.getByRole("tab", { name: "Shapes" })).toHaveCount(0);
    const layers = page.locator('[data-slot="canvas-layers-listbox"]');
    await expect(layers.getByRole("option")).toHaveCount(2);
    await layers.getByText("Progress track").click();
    await expect(page.locator('[data-slot="canvas-shape-inspector"]')).toBeVisible();
    const viewport = await box(page, '[data-slot="canvas-stage-viewport"]');
    const handles = page.locator("[data-shape-handle]");
    await expect(handles).toHaveCount(8);
    for (const handle of await handles.all()) {
      await expect(handle).toBeInViewport();
      const b = (await handle.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(viewport.x);
      expect(b.x + b.width).toBeLessThanOrEqual(viewport.x + viewport.width);
    }
    await expectNoSeriousAxe(page, '[data-testid="canvases-panel"]');
  });
}

test("1440px: a drag on the bound bar's right handle asks first, beside the stage, with both answers in view", async ({
  page,
}) => {
  await openStage(page, 1440, 900);
  await page.locator('[data-slot="canvas-layers-listbox"]').getByText("Rectangle · {{progress.width}}").click();
  const handle = page.locator('[data-shape-handle="e"]');
  await expect(handle).toHaveAttribute("data-bound", "");
  const h = (await handle.boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x - 30, h.y + h.height / 2, { steps: 6 });
  await page.mouse.up();
  const prompt = page.getByRole("alertdialog");
  await expect(prompt).toBeVisible();
  await expect(prompt.getByRole("button", { name: /^Unbind and set to/ })).toBeInViewport();
  await expect(prompt.getByRole("button", { name: "Keep the formula" })).toBeInViewport();
  await expect(prompt.getByRole("button", { name: /^Unbind and set to/ })).toBeFocused();
});

test.describe("phone", () => {
  test.use({ hasTouch: true, isMobile: true });
  for (const [width, height] of [
    [390, 664],
    [390, 844],
  ]) {
    test(`${width} × ${height}: Layers is a sheet at the 40% cap under the stage; its rows take a tap`, async ({
      page,
    }) => {
      await openStage(page, width, height);
      await page.getByRole("toolbar", { name: "Canvas tools" }).getByRole("button", { name: "Layers" }).tap();
      const sheet = await box(page, '[data-slot="canvas-phone-sheet"]');
      expect(sheet.height).toBeLessThanOrEqual(Math.floor(height * 0.4));
      const stage = await box(page, '[data-slot="canvas-phone-stage"]');
      expect(stage.height).toBeGreaterThanOrEqual(240);
      // Not the old full-height sheet over the stage.
      await expect(page.locator('[data-slot="canvas-interim-sheet"]')).toBeHidden();
      const row = page.locator('[data-slot="canvas-layers-listbox"] [role="option"]').first();
      await expect(row).toBeInViewport();
      await expectTappable(row);
      await row.tap();
      await expect(row).toHaveAttribute("aria-selected", "true");
    });

    test(`${width} × ${height}: a selected shape's peek is 172 with the stepper on screen; handles keep 24 px from the edges`, async ({
      page,
    }) => {
      await openStage(page, width, height);
      await page.getByRole("toolbar", { name: "Canvas tools" }).getByRole("button", { name: "Layers" }).tap();
      await page.locator('[data-slot="canvas-layers-listbox"]').getByText("Progress track").tap();
      await page.getByRole("toolbar", { name: "Canvas tools" }).getByRole("button", { name: "Layers" }).tap();
      await expect.poll(async () => (await box(page, '[data-slot="canvas-phone-sheet"]')).height).toBe(172);
      const stage = await box(page, '[data-slot="canvas-phone-stage"]');
      expect(stage.height).toBeGreaterThanOrEqual(240);
      for (const name of ["Decrease X", "Increase X"]) {
        const button = page.getByRole("button", { name });
        await expect(button).toBeInViewport();
        const b = (await button.boundingBox())!;
        expect(b.height).toBeGreaterThanOrEqual(44);
      }
      const handles = page.locator("[data-shape-handle]");
      expect(await handles.count()).toBeGreaterThan(0);
      for (const handle of await handles.all()) {
        await expect(handle).toBeInViewport();
        const b = (await handle.boundingBox())!;
        expect(b.width).toBeGreaterThanOrEqual(44);
        const cx = b.x + b.width / 2;
        expect(cx).toBeGreaterThanOrEqual(24);
        expect(cx).toBeLessThanOrEqual(width - 24);
      }
      // After an edit (the stepper), Undo is on the stage and takes a tap.
      await page.getByRole("button", { name: "Increase X" }).tap();
      const undo = page.locator('[data-slot="canvas-phone-shell"]').getByRole("button", { name: "Undo" });
      await expect(undo).toBeEnabled();
      await expectTappable(undo);
    });

    test(`${width} × ${height}: the Unbind prompt takes the sheet's place with two 44 px buttons`, async ({ page }) => {
      await openStage(page, width, height);
      await page.getByRole("toolbar", { name: "Canvas tools" }).getByRole("button", { name: "Layers" }).tap();
      await page.locator('[data-slot="canvas-layers-listbox"]').getByText("Rectangle · {{progress.width}}").tap();
      await page.getByRole("toolbar", { name: "Canvas tools" }).getByRole("button", { name: "Layers" }).tap();
      // A touch drag of the bound right handle (pointer events, as a finger sends them).
      const handle = page.locator('[data-shape-handle="e"]');
      await expect(handle).toHaveAttribute("data-bound", "");
      const h = (await handle.boundingBox())!;
      const cdp = await page.context().newCDPSession(page);
      const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number) =>
        cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
      const x = h.x + h.width / 2;
      const y = h.y + h.height / 2;
      await touch("touchStart", x, y);
      for (let i = 1; i <= 6; i++) await touch("touchMove", x - i * 8, y);
      await touch("touchEnd", x - 48, y);
      const prompt = page.locator('[data-slot="canvas-phone-sheet"]').getByRole("alertdialog");
      await expect(prompt).toBeVisible();
      for (const name of [/^Unbind and set to/, /^Keep the formula$/]) {
        const button = prompt.getByRole("button", { name });
        await expect(button).toBeInViewport();
        const b = (await button.boundingBox())!;
        expect(b.height).toBeGreaterThanOrEqual(44);
      }
      // A finger's tap (CDP touch), as on a phone.
      // A person reads the prompt first: a touch straight after the drag's end is still
      // part of Chrome's gesture and makes no click.
      await page.waitForTimeout(500);
      const keep = (await prompt.getByRole("button", { name: "Keep the formula" }).boundingBox())!;
      await touch("touchStart", keep.x + keep.width / 2, keep.y + keep.height / 2);
      await touch("touchEnd", keep.x + keep.width / 2, keep.y + keep.height / 2);
      await expect(page.locator('[data-slot="canvas-bound-prompt"]')).toHaveCount(0);
    });
  }
});
