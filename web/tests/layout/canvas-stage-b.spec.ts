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

for (const [width, height] of [
  [1440, 900],
  [1280, 800],
]) {
  test(`${width}px: the toolbar is Select · Rectangle · Ellipse · Line · Text, then C's paint tools, then Pan`, async ({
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

  test(`${width}px: a mouse drag with Rectangle stores a 12 by 6 rectangle`, async ({ page }) => {
    await openStage(page, width, height);
    await page.locator('[data-stage-tool="rect"]').click();
    const from = await inLogo(page, 4, 2);
    const to = await inLogo(page, 15, 7);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.up();
    // The new shape is selected: its fields give what was stored.
    await expect(page.getByLabel("Width *", { exact: true })).toHaveValue("12");
    await expect(page.getByLabel("Height *", { exact: true })).toHaveValue("6");
  });

  test(`${width}px: the empty canvas offers four quick starts`, async ({ page }) => {
    await openStage(page, width, height);
    await expect(page.getByRole("group", { name: "Start with" }).getByRole("button")).toHaveCount(4);
  });

  test(`${width}px: the quick starts are uncovered in view without scrolling`, async ({ page }) => {
    await openStage(page, width, height);
    const starts = page.getByRole("group", { name: "Start with" }).getByRole("button");
    for (let i = 0; i < 4; i++) await expectUncovered(starts.nth(i));
  });

  test(`${width}px: a click on the Rectangle quick start arms Rectangle`, async ({ page }) => {
    await openStage(page, width, height);
    await page.getByRole("button", { name: "Rectangle, quick start" }).click();
    await expect(page.locator('[data-stage-tool="rect"]')).toHaveAttribute("aria-pressed", "true");
  });

  test(`${width}px: a click in the middle of the empty canvas selects it (the quick starts sit beside it)`, async ({
    page,
  }) => {
    await openStage(page, width, height);
    const active = await box(page, '[data-slot="canvas-stage-active"]');
    await page.mouse.click(active.x + active.width / 2, active.y + active.height / 2);
    await expect(page.locator("[data-stage-handle]")).toHaveCount(8);
  });

  test(`${width}px: the Text tool's click focuses the Text field`, async ({ page }) => {
    await openStage(page, width, height);
    await page.locator('[data-stage-tool="text"]').click();
    const at = await inLogo(page, 6, 4);
    await page.mouse.click(at.x, at.y);
    await expect(page.getByRole("textbox", { name: "Text", exact: true })).toBeFocused();
  });

  test(`${width}px: the caret shows uncovered as text is typed`, async ({ page }) => {
    await openStage(page, width, height);
    await page.locator('[data-stage-tool="text"]').click();
    const at = await inLogo(page, 6, 4);
    await page.mouse.click(at.x, at.y);
    await page.keyboard.type("Sunny");
    await expectCaretUncovered(page);
  });

  test(`${width}px: axe finds nothing serious in the stage's toolbar`, async ({ page }) => {
    await openStage(page, width, height);
    await expectNoSeriousAxe(page, '[data-slot="canvas-stage-toolbar"]');
  });
}

test.describe("phone", () => {
  test.use({ hasTouch: true, isMobile: true });
  const bar = (page: Page) => page.getByRole("toolbar", { name: "Canvas tools" });
  const shell = (page: Page) => page.locator('[data-slot="canvas-phone-shell"]');
  async function armShape(page: Page, name: string) {
    await bar(page).getByRole("button", { name: "Shapes" }).tap();
    await page.getByRole("group", { name: "Draw a shape" }).getByRole("button", { name }).tap();
  }
  async function touchDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
    const touch = await page.context().newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from.x, y: from.y }] });
    for (let i = 1; i <= 6; i++)
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: from.x + ((to.x - from.x) * i) / 6, y: from.y + ((to.y - from.y) * i) / 6 }],
      });
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }

  for (const [width, height] of [
    [390, 664],
    [390, 844],
  ]) {
    test(`${width} × ${height}: the Shapes row offers Rectangle, Ellipse and Line`, async ({ page }) => {
      await openStage(page, width, height);
      await bar(page).getByRole("button", { name: "Shapes" }).tap();
      const kinds = page.getByRole("group", { name: "Draw a shape" }).getByRole("button");
      await expect(kinds).toHaveText(["Rectangle", "Ellipse", "Line"]);
    });

    test(`${width} × ${height}: the Shapes row's buttons are at least 44 px`, async ({ page }) => {
      await openStage(page, width, height);
      await bar(page).getByRole("button", { name: "Shapes" }).tap();
      const kinds = page.getByRole("group", { name: "Draw a shape" }).getByRole("button");
      for (let i = 0; i < 3; i++) {
        const b = (await kinds.nth(i).boundingBox())!;
        expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(44);
      }
    });

    test(`${width} × ${height}: a tap on Ellipse in the Shapes row arms it`, async ({ page }) => {
      await openStage(page, width, height);
      await armShape(page, "Ellipse");
      await expect(bar(page).getByRole("button", { name: "Shapes" })).toHaveAttribute("aria-pressed", "true");
    });

    test(`${width} × ${height}: a touch drag with Rectangle armed stores the dragged pixels`, async ({ page }) => {
      await openStage(page, width, height);
      await armShape(page, "Rectangle");
      await touchDrag(page, await inLogo(page, 20, 6), await inLogo(page, 27, 9));
      await expect(readout(page)).toHaveText("x 20 y 6 · 8 × 4");
    });

    test(`${width} × ${height}: a touch tap with Rectangle armed places the 10 × 6 default`, async ({ page }) => {
      await openStage(page, width, height);
      await armShape(page, "Rectangle");
      const at = await inLogo(page, 20, 6);
      await page.touchscreen.tap(at.x, at.y);
      await expect(readout(page)).toHaveText("x 20 y 6 · 10 × 6");
    });

    test(`${width} × ${height}: a second finger during a draw cancels it`, async ({ page }) => {
      await openStage(page, width, height);
      await armShape(page, "Rectangle");
      const from = await inLogo(page, 20, 6);
      const touch = await page.context().newCDPSession(page);
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ id: 1, x: from.x, y: from.y }],
      });
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ id: 1, x: from.x + 30, y: from.y + 20 }],
      });
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [
          { id: 1, x: from.x + 30, y: from.y + 20 },
          { id: 2, x: from.x + 120, y: from.y + 60 },
        ],
      });
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await bar(page).getByRole("button", { name: "Layers" }).tap();
      await expect(page.getByText("No shapes yet. Add one to draw on this canvas.")).toBeVisible();
    });

    test(`${width} × ${height}: the empty canvas's quick starts are uncovered and on screen`, async ({ page }) => {
      await openStage(page, width, height);
      const starts = page.getByRole("group", { name: "Start with" }).getByRole("button");
      await expect(starts).toHaveCount(4);
      for (let i = 0; i < 4; i++) await expectUncovered(starts.nth(i));
    });
  }

  /** On 390 × 664, the Text tool placed at content *(x, y)*, then the keyboard up (the visual viewport 328 tall). */
  async function typing(page: Page, x = 4, y = 4) {
    await openStage(page, 390, 664);
    await bar(page).getByRole("button", { name: "Text" }).tap();
    const at = await inLogo(page, x, y);
    await page.touchscreen.tap(at.x, at.y);
    await expect(page.getByRole("textbox", { name: "Text" })).toBeFocused();
    // The keyboard: the visual viewport drops to what 4.13 leaves above it.
    await page.setViewportSize({ width: 390, height: 328 });
  }

  // The tap that places a text changes the layout under the finger (the input row comes up),
  // then the browser sends that tap's compatibility mousedown. Whether the input row has taken
  // focus by then is a race with the next frame; when it has, the mousedown's default action
  // took the focus to whatever was under the finger (the stage, or a canvas chip that moved
  // there) and the keyboard dropped as it came up. That mousedown is swallowed with its click.
  test("390 × 664: the tap that places a text can't take the focus off the input row", async ({ page }) => {
    await openStage(page, 390, 664);
    await bar(page).getByRole("button", { name: "Text" }).tap();
    // Every mousedown, read once its dispatch is over: whether its default action was cancelled.
    await page.evaluate(() => {
      const seen: boolean[] = ((window as unknown as { __mousedowns: boolean[] }).__mousedowns = []);
      window.addEventListener("mousedown", (e) => setTimeout(() => seen.push(e.defaultPrevented)), true);
    });
    const at = await inLogo(page, 4, 4);
    await page.touchscreen.tap(at.x, at.y);
    await expect(page.getByRole("textbox", { name: "Text" })).toBeFocused();
    const mousedowns = () => page.evaluate(() => (window as unknown as { __mousedowns: boolean[] }).__mousedowns);
    await expect.poll(mousedowns).toEqual([true]);
    // Past the swallow window: nothing took the focus late.
    await page.waitForTimeout(800);
    await expect(page.getByRole("textbox", { name: "Text" })).toBeFocused();
  });

  test("390 × 328, typing: the input row's field is uncovered", async ({ page }) => {
    await typing(page);
    await expectUncovered(page.getByRole("textbox", { name: "Text" }));
  });

  test("390 × 328, typing: a tap on { } opens the variable list", async ({ page }) => {
    await typing(page);
    await expectUncovered(page.getByRole("button", { name: "Insert a variable" }));
    await page.getByRole("button", { name: "Insert a variable" }).tap();
    await expect(shell(page)).toHaveAttribute("data-text-mode", "list");
  });

  test("390 × 328, typing: a tap on Done ends typing", async ({ page }) => {
    await typing(page);
    await page.keyboard.type("Hi");
    await expectUncovered(page.getByRole("button", { name: "Done" }));
    await page.getByRole("button", { name: "Done" }).tap();
    await expect(shell(page)).not.toHaveAttribute("data-text-mode");
  });

  test("390 × 328, typing: the stage keeps 272 over the input row", async ({ page }) => {
    await typing(page);
    await expect.poll(async () => (await box(page, '[data-slot="canvas-phone-stage"]')).height).toBe(272);
  });

  test("390 × 328, typing: the input row is 56 px", async ({ page }) => {
    await typing(page);
    expect((await box(page, '[data-slot="canvas-text-input-row"]')).height).toBe(56);
  });

  test("390 × 328, typing: the caret is uncovered", async ({ page }) => {
    await typing(page);
    await page.keyboard.type("Sunny");
    await expectCaretUncovered(page);
  });

  test("390 × 328, typing past the stage's right edge: the stage follows the caret", async ({ page }) => {
    await typing(page, 70, 20);
    await page.keyboard.type("Feels like");
    await expectCaretUncovered(page);
  });

  test("390 × 328, typing with the line under the stage's pills: the stage brings it out", async ({ page }) => {
    await typing(page, 4, 4);
    await page.keyboard.type("Hi");
    // Scroll the stage until the caret sits 25 px from its top, under the pills.
    await page.evaluate(() => {
      const viewport = document.querySelector<HTMLElement>('[data-slot="canvas-stage-viewport"]')!;
      const caret = document.querySelector<HTMLElement>('[data-slot="canvas-stage-caret"]')!;
      viewport.scrollTop += caret.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 25;
    });
    await page.keyboard.type("!");
    await expectCaretUncovered(page);
  });

  test("390 × 328, typing: the keyboard coming up doesn't change the zoom", async ({ page }) => {
    await openStage(page, 390, 664);
    const before = await zoom(page);
    await bar(page).getByRole("button", { name: "Text" }).tap();
    const at = await inLogo(page, 4, 4);
    await page.touchscreen.tap(at.x, at.y);
    await page.setViewportSize({ width: 390, height: 328 });
    await expect(shell(page)).toHaveAttribute("data-text-mode", "typing");
    expect(await zoom(page)).toBe(before);
  });

  // FABLE-2711 must-fix 1: the layout changes between this tap's press and its click.
  test("390 × 328: a tap on the board's top strip to finish saves nothing", async ({ page }) => {
    const saves: string[] = [];
    page.on("request", (r) => {
      if (["POST", "PUT", "PATCH"].includes(r.method()) && /\/api\/(v1\/)?pages\b/.test(r.url())) saves.push(r.url());
    });
    await typing(page);
    await page.keyboard.type("C");
    await page.touchscreen.tap(262, 30);
    await expect(shell(page)).not.toHaveAttribute("data-text-mode");
    await page.waitForTimeout(400);
    expect(saves).toEqual([]);
  });

  test("390 × 328: a tap on the board to finish keeps the typed text", async ({ page }) => {
    await typing(page);
    await page.keyboard.type("C");
    await page.touchscreen.tap(262, 30);
    await expect(readout(page)).toHaveText("x 4 y 4 · 5 × 7");
  });

  // FABLE-2711 must-fix 2.
  test("390 × 328: after a variable from the list, the caret is uncovered", async ({ page }) => {
    await typing(page);
    await page.keyboard.type("Feels like ");
    await page.getByRole("button", { name: "Insert a variable" }).tap();
    await page.setViewportSize({ width: 390, height: 664 });
    await page.locator('[data-slot="canvas-text-variable-list"] [role="option"]').first().tap();
    await page.setViewportSize({ width: 390, height: 328 });
    await expect(shell(page)).toHaveAttribute("data-text-mode", "typing");
    await expectCaretUncovered(page);
  });

  test("390 × 328, search: the stage keeps 160", async ({ page }) => {
    await typing(page);
    await page.getByRole("button", { name: "Insert a variable" }).tap();
    await page.setViewportSize({ width: 390, height: 664 });
    await page.locator('[data-slot="canvas-text-variable-list"] input').first().tap();
    await page.setViewportSize({ width: 390, height: 328 });
    await expect(shell(page)).toHaveAttribute("data-text-mode", "search");
    await expect.poll(async () => (await box(page, '[data-slot="canvas-phone-stage"]')).height).toBe(160);
  });

  test("390 × 328, search: the first result is whole above the keyboard", async ({ page }) => {
    await typing(page);
    await page.getByRole("button", { name: "Insert a variable" }).tap();
    await page.setViewportSize({ width: 390, height: 664 });
    await page.locator('[data-slot="canvas-text-variable-list"] input').first().tap();
    await page.setViewportSize({ width: 390, height: 328 });
    // The shared picker's group heading takes part of the second's row (the picker isn't forked here).
    await expect(page.locator('[data-slot="canvas-text-variable-list"] [role="option"]').first()).toBeInViewport({
      ratio: 1,
    });
  });

  // FABLE-2711 must-fix 8: a way back from the search.
  test("390 × 328, search: a tap on Cancel goes back to typing", async ({ page }) => {
    await typing(page);
    await page.getByRole("button", { name: "Insert a variable" }).tap();
    await page.setViewportSize({ width: 390, height: 664 });
    await page.locator('[data-slot="canvas-text-variable-list"] input').first().tap();
    await page.setViewportSize({ width: 390, height: 328 });
    await page.keyboard.type("zzzz");
    await page.getByRole("button", { name: "Cancel" }).tap();
    await expect(shell(page)).toHaveAttribute("data-text-mode", "typing");
  });

  test("390 × 664: the variable list takes the keyboard's place", async ({ page }) => {
    await typing(page);
    await page.getByRole("button", { name: "Insert a variable" }).tap();
    await page.setViewportSize({ width: 390, height: 664 });
    await expect(page.locator('[data-slot="canvas-text-variable-list"]')).toBeInViewport();
  });

  test("390 × 664: the variable list's rows are at least 56 px", async ({ page }) => {
    await typing(page);
    await page.getByRole("button", { name: "Insert a variable" }).tap();
    await page.setViewportSize({ width: 390, height: 664 });
    const option = page.locator('[data-slot="canvas-text-variable-list"]').getByRole("option").first();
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
