import { expect, type Locator, type Page, test } from "@playwright/test";

import { mockHub } from "./creator-ide-hub";

// Editor UX W5-A2, X-6 (FABLE-WALK-3; Figma 437:72076 Draw, 437:72279 Plain):
// Draw and Plain are held in place. Entering either changes no rect: the
// template card keeps its size (dimmed and read-only while drawing, the board
// is where you paint), and the toolbar box keeps its place and width. Plain
// keeps a toolbar whose rich-only tools say why they are off, and its syntax
// notes are behind a "?" instead of four bullet lines under the card.

async function open(page: Page, options: { deviceType?: "panel"; width?: number; motion?: boolean } = {}) {
  await mockHub(page, options.deviceType ? { deviceType: options.deviceType } : {});
  if (options.motion)
    await page.route(
      (url) => url.pathname === "/api/settings/all",
      (route) => route.fulfill({ json: { display: { board_animations: "on", board_flap_speed: "standard" } } }),
    );
  await page.setViewportSize({ width: options.width ?? 1440, height: (options.width ?? 1440) >= 1440 ? 900 : 768 });
  // Replay exists only where the board animates (FABLE-2682 checks it is kept).
  await page.emulateMedia({ reducedMotion: options.motion ? "no-preference" : "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");
  await expect(page.getByRole("tablist", { name: "Inspector" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Template editor" })).toBeVisible();
  await settled(page);
}

/**
 * The workspace has its final layout: the Console's problem list and the
 * Inspector arrive a few hundred ms after the textbox, moving the Console by
 * 14 px on Den TV (FABLE-2685 re-review: a load settling, not a Draw jump).
 * The baseline is taken once the editor's rects hold still for 400 ms.
 */
async function settled(page: Page) {
  const key = () =>
    page.evaluate(() =>
      ["#ide-console", "#ide-inspector", '[data-slot="page-editor-template-card"]', '[data-slot="page-editor-toolbar"]']
        .map((selector) => {
          const r = document.querySelector(selector)?.getBoundingClientRect();
          return r ? [r.x, r.y, r.width, r.height].map(Math.round).join(",") : "-";
        })
        .join("|"),
    );
  let previous = await key();
  await expect
    .poll(
      async () => {
        await page.waitForTimeout(400);
        const now = await key();
        const still = now === previous;
        previous = now;
        return still;
      },
      { timeout: 10_000, intervals: [0] },
    )
    .toBe(true);
}

const rect = async (locator: Locator) => {
  const b = (await locator.boundingBox())!;
  return { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) };
};
const card = (page: Page) => page.locator('[data-slot="page-editor-template-card"]');
const toolbar = (page: Page) => page.locator('[data-slot="page-editor-toolbar"]');
const near = (a: Awaited<ReturnType<typeof rect>>, b: Awaited<ReturnType<typeof rect>>) => {
  for (const key of ["x", "y", "width", "height"] as const)
    expect(Math.abs(a[key] - b[key]), key).toBeLessThanOrEqual(1);
};

test("1440px: Draw keeps the template card and the toolbar box where they were (X-6)", async ({ page }) => {
  await open(page);
  const before = { card: await rect(card(page)), toolbar: await rect(toolbar(page)) };

  await page.getByRole("button", { name: "Draw on board", exact: true }).click();
  await expect(page.getByText("Draw · click or drag on the preview to paint tiles · Esc to exit")).toBeVisible();
  near(await rect(card(page)), before.card);
  near(await rect(toolbar(page)), before.toolbar);
  // Dimmed and read-only: the text is still there to read, but not to edit.
  const editorCard = page.locator('[data-slot="template-card"]');
  await expect(editorCard).toBeVisible();
  const frameOpacity = await editorCard.evaluate(
    (el) => getComputedStyle(el.closest('[data-slot="template-card-frame"]')!).opacity,
  );
  expect(Number(frameOpacity)).toBeCloseTo(0.5, 1);
  expect(await editorCard.evaluate((el) => !!el.closest("[inert]"))).toBe(true);
  // The palette is in the same toolbar box.
  const swatch = page.getByTestId("draw-color-red");
  await expect(swatch).toBeVisible();
  const tools = await rect(toolbar(page));
  const swatchBox = await rect(swatch);
  expect(swatchBox.x + swatchBox.width).toBeLessThanOrEqual(tools.x + tools.width + 1);

  await page.keyboard.press("Escape");
  await expect(page.getByText("Draw · click or drag on the preview to paint tiles · Esc to exit")).toHaveCount(0);
  near(await rect(card(page)), before.card);
  expect(await editorCard.evaluate((el) => !!el.closest("[inert]"))).toBe(false);
});

test("1440px: Plain keeps the toolbar and the card, says why rich tools are off, and puts syntax behind ? (X-6)", async ({
  page,
}) => {
  await open(page);
  const before = { card: await rect(card(page)), toolbar: await rect(toolbar(page)) };

  await page.getByRole("button", { name: "Plain", exact: true }).click();
  await expect(page.locator("#page-template-plain")).toBeVisible();
  near(await rect(toolbar(page)), before.toolbar);
  // FABLE-2677: the plain card fills its column to the preview card's bottom, as the rich one does.
  near(await rect(card(page)), before.card);

  // The tools that insert syntax stay live; the rich-only ones say why they are off.
  // Y-5: by the Rich toolbar's names (FABLE-WALK-4).
  const tools = toolbar(page);
  for (const name of ["Undo", "Variable", "Insert formula (Ctrl+E)", "Cut", "Copy", "Paste"])
    await expect(tools.getByRole("button", { name, exact: true })).toBeAttached();
  await expect(tools.getByRole("button", { name: "Variable", exact: true })).toBeEnabled();
  const colors = tools.getByRole("button", { name: "Color", exact: true });
  await expect(colors).toHaveAttribute("aria-disabled", "true");
  await colors.hover();
  await expect(page.locator('[data-slot="tooltip-content"]')).toHaveText("Color works in Rich");

  // No bullet list under the card; the syntax is one "?" away.
  await expect(page.getByText(/Use template syntax/)).toHaveCount(0);
  const syntax = page.getByRole("button", { name: "Plain syntax" });
  await syntax.focus();
  await page.keyboard.press("Enter");
  const help = page.getByRole("dialog", { name: "Plain syntax" });
  await expect(help).toContainText("{{variable}}");
  await expect(help).toContainText("{center}");
});

// FABLE-2682 must-fix 2: on a 34 × 14 panel page the band gutter stays while
// drawing (inert and dimmed like the card), so the text card neither moves nor
// re-wraps, and the Console and Inspector stay put. FABLE-WALK-4 Y-4: the
// gutter is now inside the card (template-band-lane).
test("1440px: Draw on a 34 × 14 panel page moves nothing, band gutter included (X-6)", async ({ page }) => {
  await open(page, { deviceType: "panel" });
  // The IDE has settled: line 3 fits today and can only grow, so the Console
  // reports it as its one warning, not a problem (Z-1).
  await expect(
    page.getByRole("region", { name: "Console" }).getByRole("button", { name: /^No problems · 1 warning/ }),
  ).toBeVisible();
  const gutter = page.locator('[data-slot="template-card"] [data-slot="template-band-lane"]');
  await expect(gutter).toBeVisible();
  const targets = {
    text: page.locator('[data-slot="template-card"]'),
    card: card(page),
    console: page.locator("#ide-console"),
    inspector: page.locator("#ide-inspector"),
  };
  const before = Object.fromEntries(
    await Promise.all(Object.entries(targets).map(async ([key, locator]) => [key, await rect(locator)] as const)),
  );
  await page.getByRole("button", { name: "Draw on board", exact: true }).click();
  await expect(page.getByText("Draw · click or drag on the preview to paint tiles · Esc to exit")).toBeVisible();
  await expect(gutter).toBeVisible();
  expect(await gutter.evaluate((el) => !!el.closest("[inert]"))).toBe(true);
  for (const [key, locator] of Object.entries(targets)) {
    const after = await rect(locator);
    for (const side of ["x", "y", "width", "height"] as const)
      expect(Math.abs(after[side] - before[key][side]), `${key}.${side}`).toBeLessThanOrEqual(1);
  }
});

// FABLE-2682 should-fixes: Replay stays (disabled, with a reason) so the preview
// card keeps its height; the meta keeps the board name with the paint hint; Esc
// after a mouse pick puts focus back on the Draw toggle.
test("1440px: Draw keeps Replay and the board name, and Esc returns focus to the toggle (X-6)", async ({ page }) => {
  await open(page, { motion: true });
  const preview = page.locator('[data-slot="editor-preview"]');
  const before = await rect(preview);
  await page.getByRole("button", { name: "Draw on board", exact: true }).click();
  const replay = page.getByTestId("preview-replay");
  await expect(replay).toBeVisible();
  await expect(replay).toBeDisabled();
  near(await rect(preview), before);
  await replay.hover();
  await expect(page.locator('[data-slot="tooltip-content"]')).toHaveText("Finish drawing to replay");
  const meta = page.getByTestId("preview-target-meta");
  await expect(meta.getByTestId("preview-target-board")).toHaveText("Kitchen board");
  await page.getByTestId("draw-color-red").click();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Draw · click or drag on the preview to paint tiles · Esc to exit")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Draw on board", exact: true })).toBeFocused();
});

test("1024px: while drawing the meta names the board, never a cut hint (X-6)", async ({ page }) => {
  await open(page, { width: 1024 });
  await page.getByRole("button", { name: "Draw on board", exact: true }).click();
  const meta = page.getByTestId("preview-target-meta");
  const board = meta.getByTestId("preview-target-board");
  await expect(board).toBeVisible();
  const cut = await meta.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return [...el.querySelectorAll<HTMLElement>("[data-testid]")].some((part) => {
      const r = part.getBoundingClientRect();
      return (
        r.top < box.bottom - 1 &&
        r.width > 0 &&
        part.dataset.testid !== "preview-target-board" &&
        r.right > box.right + 1
      );
    });
  });
  expect(cut).toBe(false);
});

// FABLE-2682 should-fix 4: Plain's live tools are named on hover, its disabled
// tools say why on keyboard focus as well as hover, and ? has a tooltip.
test("1440px: Plain tools have tooltips; a disabled tool's reason shows on focus (X-6)", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Plain", exact: true }).click();
  const tools = toolbar(page);
  const tooltip = page.locator('[data-slot="tooltip-content"]');
  // Y-5: the Rich toolbar's tooltips, shortcut included.
  await tools.getByRole("button", { name: "Paste", exact: true }).hover();
  await expect(tooltip).toHaveText("Paste (Ctrl+V)");
  await tools.getByRole("button", { name: "Variable", exact: true }).hover();
  await expect(tooltip).toHaveText("Variable");
  const colors = tools.getByRole("button", { name: "Color", exact: true });
  await expect(colors).toHaveAttribute("aria-disabled", "true");
  await page.mouse.move(700, 700);
  // By keyboard: the arrow from Variable lands on Color, which stays on the toolbar's path.
  await tools.getByRole("button", { name: "Variable", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(colors).toBeFocused();
  await expect(tooltip).toHaveText("Color works in Rich");
  await page.locator("#page-template-plain").focus();
  await page.getByRole("button", { name: "Plain syntax" }).hover();
  await expect(tooltip).toHaveText("Plain syntax");
});

// FABLE-2682 re-review: on a template that fills its card (Den TV), the Draw
// caption has room of its own and never covers the last row.
test("1440px: the Draw caption never covers a template row, even on a full card (X-6)", async ({ page }) => {
  await open(page, { deviceType: "panel" });
  const editor = page.getByRole("textbox", { name: "Template editor" });
  await editor.click();
  await page.keyboard.press("Control+End");
  for (let row = 0; row < 10; row += 1) {
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("A LONG ROW THAT KEEPS GOING SO THE CARD FILLS ALL THE WAY DOWN");
  }
  await page.getByRole("button", { name: "Draw on board", exact: true }).click();
  const caption = await rect(page.getByText("Draw · click or drag on the preview to paint tiles · Esc to exit"));
  // F6-5 (Figma 474:78212): on a panel page it takes the ruler row's box, above
  // the first row, so it covers none of them however full the card is.
  const ruler = await rect(page.getByTestId("template-ruler").locator(".."));
  expect(caption.y).toBe(ruler.y);
  expect(caption.height).toBe(ruler.height);
  // The rows start where the line numbers do.
  const rowsTop = await page
    .locator('[data-slot="template-gutter"]')
    .first()
    .evaluate((el) => Math.round(el.getBoundingClientRect().top));
  expect(caption.y + caption.height).toBeLessThanOrEqual(rowsTop);
});
