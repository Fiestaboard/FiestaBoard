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

/** Desktop: the shape named *name* selected from Layers. */
async function selectInLayers(page: Page, name: string) {
  await page.locator('[data-slot="canvas-layers-listbox"]').getByText(name).click();
}

/** The bound bar's right handle dragged 30 px left with a mouse. */
async function dragBoundHandle(page: Page) {
  const h = (await page.locator('[data-shape-handle="e"]').boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x - 30, h.y + h.height / 2, { steps: 6 });
  await page.mouse.up();
}

for (const [width, height] of [
  [1440, 900],
  [1280, 800],
]) {
  test(`${width}px: the panel has no Shapes tab`, async ({ page }) => {
    await openStage(page, width, height);
    await expect(page.getByRole("tab", { name: "Shapes" })).toHaveCount(0);
  });

  test(`${width}px: Layers lists both shapes`, async ({ page }) => {
    await openStage(page, width, height);
    await expect(page.locator('[data-slot="canvas-layers-listbox"]').getByRole("option")).toHaveCount(2);
  });

  test(`${width}px: a shape selected in Layers shows 8 handles, all on the stage`, async ({ page }) => {
    await openStage(page, width, height);
    await selectInLayers(page, "Progress track");
    const viewport = await box(page, '[data-slot="canvas-stage-viewport"]');
    const handles = page.locator("[data-shape-handle]");
    await expect(handles).toHaveCount(8);
    for (const handle of await handles.all()) {
      const b = (await handle.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(viewport.x);
      expect(b.x + b.width).toBeLessThanOrEqual(viewport.x + viewport.width);
      expect(b.y).toBeGreaterThanOrEqual(viewport.y);
      expect(b.y + b.height).toBeLessThanOrEqual(viewport.y + viewport.height);
    }
  });

  test(`${width}px: a shape clicked on the stage brings its inspector into view (FABLE-2708 must-fix 7)`, async ({
    page,
  }) => {
    await openStage(page, width, height);
    const track = await box(page, '[data-slot="canvas-stage-board"]');
    const zoom = Number(await page.locator('[data-slot="canvas-stage"]').getAttribute("data-zoom"));
    // The track at content (20, 20)-(80, 30) on a canvas at panel (12, 24).
    await page.mouse.click(track.x + (12 + 50) * zoom, track.y + (24 + 25) * zoom);
    await expect(page.locator('[data-slot="canvas-shape-inspector"]')).toBeInViewport();
  });

  test(`${width}px: axe finds nothing serious in the canvas panel with a shape selected`, async ({ page }) => {
    await openStage(page, width, height);
    await selectInLayers(page, "Progress track");
    await expectNoSeriousAxe(page, '[data-testid="canvases-panel"]');
  });

  test(`${width}px: the bound bar's handle drag asks first, with both answers in view`, async ({ page }) => {
    await openStage(page, width, height);
    await selectInLayers(page, "Rectangle · {{progress.width}}");
    await dragBoundHandle(page);
    const prompt = page.getByRole("alertdialog");
    await expect(prompt.getByRole("button", { name: /^Unbind and set to/ })).toBeInViewport({ ratio: 1 });
    await expect(prompt.getByRole("button", { name: "Keep the formula" })).toBeInViewport({ ratio: 1 });
  });

  test(`${width}px: the prompt takes focus on Unbind and set`, async ({ page }) => {
    await openStage(page, width, height);
    await selectInLayers(page, "Rectangle · {{progress.width}}");
    await dragBoundHandle(page);
    await expect(page.getByRole("alertdialog").getByRole("button", { name: /^Unbind and set to/ })).toBeFocused();
  });

  test(`${width}px: a long formula stays inside its field (FABLE-2708 must-fix 10)`, async ({ page }) => {
    await openStage(page, width, height);
    await selectInLayers(page, "Rectangle · {{progress.width}}");
    const cell = await box(page, '[data-field="w"]');
    const chip = await box(page, '[data-field="w"] [data-slot="canvas-bound-field"] .font-mono');
    expect(chip.x + chip.width).toBeLessThanOrEqual(cell.x + cell.width + 0.5);
  });
}

// FABLE-2708 must-fix 11: the inspector's place is kept on deselect, so the column
// beside the sticky stage never shrinks and the stage never moves under a gesture.
for (const [width, height] of [
  [1440, 900],
  [1280, 800],
]) {
  test(`${width}px: select, Esc, then a sideways drag moves the shape in x only, the stage still`, async ({ page }) => {
    await openStage(page, width, height);
    const stageTop = async () => (await box(page, '[data-slot="canvas-stage-viewport"]')).y;
    const before = await stageTop();
    const zoom = Number(await page.locator('[data-slot="canvas-stage"]').getAttribute("data-zoom"));
    const at = async (x: number, y: number) => {
      const b = await box(page, '[data-slot="canvas-stage-board"]');
      return [b.x + (12 + x) * zoom, b.y + (24 + y) * zoom] as const;
    };
    // Select the track (content 20..80 × 20..30) on the stage: its inspector comes into view.
    const [sx, sy] = await at(50, 25);
    await page.mouse.click(sx, sy);
    await expect(page.locator('[data-slot="canvas-shape-inspector"]')).toBeInViewport();
    expect(await stageTop()).toBe(before);
    const selectedTop = await stageTop();
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-slot="canvas-shape-inspector"]')).toHaveCount(0);
    expect(await stageTop()).toBe(selectedTop);
    // Press-and-drag the track 5 content pixels to the right.
    const [dx, dy] = await at(50, 25);
    await page.mouse.move(dx, dy);
    await page.mouse.down();
    await page.mouse.move(dx + 5 * zoom, dy, { steps: 6 });
    await page.mouse.up();
    expect(await stageTop()).toBe(selectedTop);
    await expect(page.locator('[data-field="x"] textarea')).toHaveValue("25");
    await expect(page.locator('[data-field="y"] textarea')).toHaveValue("20");
  });
}

for (const [width, height] of [
  [1440, 900],
  [1280, 800],
]) {
  test(`${width}px: deselecting a shape at the editor's scroll end leaves the stage where it was`, async ({ page }) => {
    await openStage(page, width, height);
    await selectInLayers(page, "Progress track");
    await expect(page.locator('[data-slot="canvas-shape-inspector"]')).toBeVisible();
    // Read to the end, as a person does: the editor scrolls to its bottom.
    await page
      .locator('[data-slot="page-editor-scroll"], .page-editor-scroll')
      .first()
      .evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
    await page.waitForTimeout(100);
    await page
      .locator('[data-slot="canvas-stage-viewport"]')
      .evaluate((el) => (el as HTMLElement).focus({ preventScroll: true }));
    const top = (await box(page, '[data-slot="canvas-stage-viewport"]')).y;
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-slot="canvas-shape-inspector"]')).toHaveCount(0);
    expect((await box(page, '[data-slot="canvas-stage-viewport"]')).y).toBe(top);
  });
}

test("1440px: the Pixels row's Clear works right after painting (FABLE-2708 must-fix 3)", async ({ page }) => {
  await openStage(page, 1440, 900);
  // C: painting is on the stage: B arms the brush, an arrow shows the pixel cursor, Space paints.
  const stage = page.locator('[data-slot="canvas-stage-viewport"]');
  await stage.focus();
  await page.keyboard.press("b");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.down(" ");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.up(" ");
  // Back to Select: the Pixels row is in Layers, the paint panel in the selection's place.
  await page.keyboard.press("v");
  const row = page.locator('[data-slot="canvas-pixels-row"]');
  await expect(row).toBeVisible();
  await row.scrollIntoViewIfNeeded();
  const clear = (await row.getByRole("button", { name: "Clear" }).boundingBox())!;
  await page.mouse.click(clear.x + clear.width / 2, clear.y + clear.height / 2);
  await expect(row).toHaveCount(0);
});

test.describe("phone", () => {
  test.use({ hasTouch: true, isMobile: true });
  const bar = (page: Page) => page.getByRole("toolbar", { name: "Canvas tools" });
  /** Select *name* from the Layers sheet, then close it back to the peek. */
  async function selectOnPhone(page: Page, name: string) {
    await bar(page).getByRole("button", { name: "Layers" }).tap();
    await page.locator('[data-slot="canvas-layers-listbox"]').getByText(name).tap();
    await bar(page).getByRole("button", { name: "Layers" }).tap();
    // The sheet settles back to the peek before anything on the stage is measured.
    await expect.poll(async () => (await box(page, '[data-slot="canvas-phone-sheet"]')).height).toBe(172);
  }
  for (const [width, height] of [
    [390, 664],
    [390, 844],
  ]) {
    test(`${width} × ${height}: Layers opens under the stage at the 40% cap`, async ({ page }) => {
      await openStage(page, width, height);
      await bar(page).getByRole("button", { name: "Layers" }).tap();
      const sheet = await box(page, '[data-slot="canvas-phone-sheet"]');
      expect(sheet.height).toBeLessThanOrEqual(Math.floor(height * 0.4));
      await expect(page.locator('[data-slot="canvas-interim-sheet"]')).toBeHidden();
    });

    test(`${width} × ${height}: with Layers open the stage keeps 240`, async ({ page }) => {
      await openStage(page, width, height);
      await bar(page).getByRole("button", { name: "Layers" }).tap();
      expect((await box(page, '[data-slot="canvas-phone-stage"]')).height).toBeGreaterThanOrEqual(240);
    });

    test(`${width} × ${height}: a Layers row takes a tap and selects its shape`, async ({ page }) => {
      await openStage(page, width, height);
      await bar(page).getByRole("button", { name: "Layers" }).tap();
      const row = page.locator('[data-slot="canvas-layers-listbox"] [role="option"]').first();
      await expectTappable(row);
      await row.tap();
      await expect(row).toHaveAttribute("aria-selected", "true");
    });

    test(`${width} × ${height}: a selected shape's peek is 172`, async ({ page }) => {
      await openStage(page, width, height);
      await selectOnPhone(page, "Progress track");
      await expect.poll(async () => (await box(page, '[data-slot="canvas-phone-sheet"]')).height).toBe(172);
    });

    test(`${width} × ${height}: the stepper's buttons are on screen and 44 px`, async ({ page }) => {
      await openStage(page, width, height);
      await selectOnPhone(page, "Progress track");
      for (const name of ["Decrease X", "Increase X"]) {
        const button = page.getByRole("button", { name });
        await expect(button).toBeInViewport({ ratio: 1 });
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
    });

    test(`${width} × ${height}: a tap on + moves the shape a pixel`, async ({ page }) => {
      await openStage(page, width, height);
      await selectOnPhone(page, "Progress track");
      await page.getByRole("button", { name: "Increase X" }).tap();
      await expect(page.locator('[data-slot="canvas-stepper-value"]')).toHaveText("21");
    });

    test(`${width} × ${height}: the thin track has its right and bottom handles, 24 px from the edges`, async ({
      page,
    }) => {
      await openStage(page, width, height);
      await selectOnPhone(page, "Progress track");
      const handles = page.locator("[data-shape-handle]");
      await expect(handles).toHaveCount(2);
      for (const handle of await handles.all()) {
        const b = (await handle.boundingBox())!;
        expect(b.width).toBeGreaterThanOrEqual(44);
        const cx = b.x + b.width / 2;
        expect(cx).toBeGreaterThanOrEqual(24);
        expect(cx).toBeLessThanOrEqual(width - 24);
      }
    });

    test(`${width} × ${height}: Undo and Redo on the stage take a tap after an edit`, async ({ page }) => {
      await openStage(page, width, height);
      await selectOnPhone(page, "Progress track");
      await page.getByRole("button", { name: "Increase X" }).tap();
      const shell = page.locator('[data-slot="canvas-phone-shell"]');
      await expectTappable(shell.getByRole("button", { name: "Undo" }));
      await shell.getByRole("button", { name: "Undo" }).tap();
      await expect(page.locator('[data-slot="canvas-stepper-value"]')).toHaveText("20");
      await expectTappable(shell.getByRole("button", { name: "Redo" }));
    });

    test(`${width} × ${height}: the Unbind prompt takes the sheet's place, both answers whole above the bar`, async ({
      page,
    }) => {
      await openStage(page, width, height);
      await selectOnPhone(page, "Rectangle · {{progress.width}}");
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
      const barTop = (await bar(page).boundingBox())!.y;
      for (const name of [/^Unbind and set to/, /^Keep the formula$/]) {
        const button = prompt.getByRole("button", { name });
        // The sheet grows to the cap as the prompt opens: measure once it has.
        await expect
          .poll(async () => {
            const b = (await button.boundingBox())!;
            return b.y + b.height;
          })
          .toBeLessThanOrEqual(barTop);
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
    });
  }
});

// FABLE-2707 re-review: under reduced motion the app's global rule turns every size
// change into a 0.01 ms transition, so the stage's centring ran against the old zoom's
// extents and the browser clamped its scroll to 0, 0.
for (const motion of ["reduce", "no-preference"] as const) {
  test(`1440px, ${motion} motion: 8× from the zoom menu keeps the selected canvas centred`, async ({ page }) => {
    await openStage(page, 1440, 900);
    await page.emulateMedia({ reducedMotion: motion });
    const active = await box(page, '[data-slot="canvas-stage-active"]');
    await page.mouse.click(active.x + 6, active.y + 6);
    await expect(page.locator('[data-slot="canvas-stage"]')).toHaveAttribute("data-selected", "");
    await page
      .getByRole("toolbar", { name: "Canvas stage tools" })
      .getByRole("button", { name: /^Zoom, / })
      .click();
    await page.getByRole("menuitem", { name: "8×", exact: true }).click();
    await expect(page.locator('[data-slot="canvas-stage"]')).toHaveAttribute("data-zoom", "8");
    const v = await box(page, '[data-slot="canvas-stage-viewport"]');
    await expect
      .poll(async () => {
        const c = await box(page, '[data-slot="canvas-stage-active"]');
        return Math.round(Math.abs(c.x + c.width / 2 - (v.x + v.width / 2)));
      })
      .toBeLessThanOrEqual(2);
  });
}

test.describe("phone zoom pill under reduced motion", () => {
  test.use({ hasTouch: true, isMobile: true });
  for (const motion of ["reduce", "no-preference"] as const) {
    test(`390 × 844, ${motion} motion: zooming in from the pill keeps the selected canvas centred across`, async ({
      page,
    }) => {
      await openStage(page, 390, 844);
      await page.emulateMedia({ reducedMotion: motion });
      const active = await box(page, '[data-slot="canvas-stage-active"]');
      await page.touchscreen.tap(active.x + 6, active.y + 6);
      await expect(page.locator('[data-slot="canvas-stage"]')).toHaveAttribute("data-selected", "");
      const zoom = Number(await page.locator('[data-slot="canvas-stage"]').getAttribute("data-zoom"));
      // Up to the top zoom from the pill, a step at a time (the extents grow most there).
      for (let step = zoom + 1; step <= 8; step++) {
        await page.locator('[data-slot="canvas-stage-zoom-pill"]').tap();
        await page.getByRole("menuitem", { name: "Zoom in" }).tap();
        await expect(page.locator('[data-slot="canvas-stage"]')).toHaveAttribute("data-zoom", String(step));
      }
      const v = await box(page, '[data-slot="canvas-stage-viewport"]');
      await expect
        .poll(async () => {
          const c = await box(page, '[data-slot="canvas-stage-active"]');
          return Math.round(Math.abs(c.x + c.width / 2 - (v.x + v.width / 2)));
        })
        .toBeLessThanOrEqual(2);
    });
  }
});

// #2707 CI: the opening zoom was worked out from the stage's first measured height and
// never again (height changes are ignored so the phone's sheet can't re-zoom). A stage
// that settles taller before anyone touches it must still open at Fit.
for (const motion of ["reduce", "no-preference"] as const) {
  test(`1440px, ${motion} motion: a stage that grows taller before any touch opens at Fit`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await openStage(page, 1440, 560);
    await page.setViewportSize({ width: 1440, height: 900 });
    // Fit for the stage as it is once the window's new height has settled: at least 4×.
    const fit = async () => {
      const v = await box(page, '[data-slot="canvas-stage-viewport"]');
      return Math.floor(Math.min((v.width - 48) / 192, (v.height - 48) / 108));
    };
    await expect.poll(fit).toBeGreaterThanOrEqual(4);
    await expect(page.locator('[data-slot="canvas-stage"]')).toHaveAttribute("data-zoom", String(await fit()));
  });
}
