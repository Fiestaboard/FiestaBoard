import { mkdir } from "node:fs/promises";
import path from "node:path";

import { expect, type Locator, type Page, test } from "@playwright/test";

import { mockHub } from "./creator-ide-hub";

// FP-1a (editor UX pass, UX-AUDIT-1 + FABLE-AUDIT-REVIEW-1): a steady
// workspace. Each column is its own stack, so nothing that opens in one column
// moves the other (UX-8-3); the rich toolbar's host keeps its height while the
// editor chunk loads (BB-E-32); the toolbar hugs its tools with "? All
// shortcuts" at the right (UX-2-1); "Template" heads its card at every width
// (UX-3-3, UX-10-1); at 900 the template and the preview sit side by side
// (UX-4-5, Figma 61:17544).

const heights: Record<number, number> = { 1440: 900, 1280: 800, 1024: 768, 900: 1180, 390: 844 };

async function open(page: Page, width: number, options: { theme?: "light" | "dark"; path?: string } = {}) {
  await page.setViewportSize({ width, height: heights[width] ?? 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const query = new URLSearchParams({
    theme: options.theme ?? "light",
    path: options.path ?? "/pages/edit/kitchen-morning",
  });
  await page.goto(`/tests/layout/editor-window.html?${query}`);
}

const box = async (locator: Locator) => (await locator.boundingBox())!;
const templateColumn = (page: Page) => page.locator('[data-slot="page-editor-template-column"]');
const previewColumn = (page: Page) => page.locator('[data-slot="page-editor-preview-column"]');
const templateCard = (page: Page) => page.locator('[data-slot="page-editor-template-card"]');

/** The tops of the template column, its card and the Console (no Timeline card until the WeekStrip, X-13). */
async function leftColumnTops(page: Page) {
  return page.evaluate(() =>
    ['[data-slot="page-editor-template-column"]', '[data-slot="template-card"]', "#ide-console"].map((selector) =>
      Math.round(document.querySelector(selector)!.getBoundingClientRect().top),
    ),
  );
}

/**
 * The load has settled: the hub check's line-overflow card mounts under the
 * template card a beat after the Console, moving the Console down 40 px. The
 * baseline is taken once the left column holds still for 400 ms.
 */
async function settledTops(page: Page) {
  let previous = (await leftColumnTops(page)).join(",");
  await expect
    .poll(
      async () => {
        await page.waitForTimeout(400);
        const now = (await leftColumnTops(page)).join(",");
        const still = now === previous;
        previous = now;
        return still;
      },
      { timeout: 10_000, intervals: [0] },
    )
    .toBe(true);
  return leftColumnTops(page);
}

for (const width of [1440, 1024]) {
  test(`${width}px: growth in the preview column never moves the template column (UX-8-3)`, async ({ page }) => {
    await mockHub(page);
    await open(page, width);
    await expect(page.getByRole("region", { name: "Console" })).toBeVisible();
    await expect(page.getByRole("tablist", { name: "Inspector" })).toBeVisible();
    const before = await settledTops(page);
    // What the formula editor, Inspect's hint or the Missing card do: grow the
    // preview column under the preview card (the workbench's right half).
    await page.locator('[data-slot="editor-preview"]').evaluate((preview) => {
      const grow = document.createElement("div");
      grow.dataset.testid = "grow";
      grow.style.height = "175px";
      preview.after(grow);
    });
    await expect(page.getByTestId("grow")).toBeAttached();
    expect(await leftColumnTops(page)).toEqual(before);
  });

  test(`${width}px: growth under the template never moves the preview column (UX-8-3)`, async ({ page }) => {
    await mockHub(page);
    await open(page, width);
    const inspector = page.locator("#ide-inspector");
    await expect(inspector).toBeVisible();
    const before = {
      preview: (await box(page.locator('[data-slot="editor-preview"]'))).y,
      inspector: (await box(inspector)).y,
    };
    // The formula workbench's left half ("Line N produces") opens under the template card.
    await templateCard(page).evaluate((card) => {
      const grow = document.createElement("div");
      grow.dataset.testid = "grow";
      grow.style.height = "175px";
      card.after(grow);
    });
    await expect(page.getByTestId("grow")).toBeAttached();
    expect({
      preview: (await box(page.locator('[data-slot="editor-preview"]'))).y,
      inspector: (await box(inspector)).y,
    }).toEqual(before);
  });
}

test("1440px: the Console starts right under the template card, no dead band (UX-3-1)", async ({ page }) => {
  await mockHub(page);
  await open(page, 1440);
  const consoleRegion = page.locator("#ide-console").first();
  await expect(consoleRegion).toBeVisible();
  // The last thing the template column says before the IDE: the card, or the warnings under it.
  const above = await page.locator('[data-slot="ide-template-regions"]').evaluate((regions) => {
    const column = regions.closest('[data-slot="page-editor-template-column"]')!;
    const stack = column.querySelector('[data-slot="page-editor-template-card"]')!.parentElement!;
    return [...stack.children].reduce((max, el) => Math.max(max, el.getBoundingClientRect().bottom), 0);
  });
  const consoleBox = await box(page.locator('[data-slot="ide-template-regions"]'));
  expect(consoleBox.y - above).toBeLessThanOrEqual(24);
  expect(consoleBox.y).toBeGreaterThanOrEqual(above - 1);
});

test("a panel page loads without moving the workspace (BB-E-32, UX-8-3: CLS < 0.05)", async ({ page }) => {
  await page.addInitScript(() => {
    // A load straight into the editor starts on the icon rail (D1); the harness's
    // own URL is not an editor path, so it says so the way a stored choice does.
    localStorage.setItem("fiestaboard_sidebar_collapsed", "true");
    (window as unknown as { __cls: number }).__cls = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) {
        if (!entry.hadRecentInput) (window as unknown as { __cls: number }).__cls += entry.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  await mockHub(page, { deviceType: "panel" });
  await open(page, 1440);
  await expect(page.locator('[data-slot="page-editor-toolbar"] > *').first()).toBeVisible();
  await expect(page.getByRole("tablist", { name: "Inspector" })).toBeVisible();
  const board = page.locator('[data-slot="editor-preview-board"]');
  const ys: number[] = [];
  for (const wait of [0, 500, 1500]) {
    await page.waitForTimeout(wait);
    ys.push(Math.round((await box(board)).y));
  }
  expect(new Set(ys).size).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeLessThan(0.05);
});

for (const theme of ["light", "dark"] as const) {
  test(`1440px ${theme}: the toolbar hugs its tools, "All shortcuts" sits at the right (UX-2-1)`, async ({
    page,
  }, testInfo) => {
    await mockHub(page);
    await open(page, 1440, { theme });
    const row = page.locator('[data-slot="page-editor-toolbar-row"]');
    const tools = page.locator('[data-slot="page-editor-toolbar"] > *').first();
    await expect(tools).toBeVisible();
    const hint = row.getByRole("button", { name: /all shortcuts/i });
    await expect(hint).toBeVisible();
    const rowBox = await box(row);
    const toolsBox = await box(tools);
    const hintBox = await box(hint);
    // A hug-width group (Figma 53:137378 ~720 px), not a bar across the window.
    expect(toolsBox.width).toBeLessThan(rowBox.width * 0.75);
    expect(hintBox.x + hintBox.width).toBeGreaterThan(rowBox.x + rowBox.width - 4);
    await hint.click();
    await expect(page.getByRole("dialog", { name: /keyboard shortcuts/i })).toBeVisible();
    const shots = process.env.EDITOR_STEADY_SHOTS || testInfo.outputPath("shots");
    await mkdir(shots, { recursive: true });
    await page.keyboard.press("Escape");
    await page.screenshot({ path: path.join(shots, `toolbar-1440-${theme}.png`) });
  });
}

// FABLE-WALK-3 X-7 (07c 435:58992 at 1440, 437:60460 at 1024): the toolbar
// keeps one order at both widths; from 1280 the insert tools carry their
// label, below it they are icons. Import from board is in Export ▾, not here.
const TOOL_ORDER = [
  "Undo",
  "Redo",
  "Cut",
  "Copy",
  "Paste",
  "Variable",
  "Color",
  "Draw on board",
  "Spacing",
  "Insert formula",
  "Wrap this line onto the rows below",
  "Align left",
  "Align center",
  "Align right",
];
const INSERT_LABELS = { Variable: "Variable", Color: "Color", "Draw on board": "Draw", Spacing: "Spacing" } as const;

for (const width of [1440, 1024]) {
  test(`${width}px: the toolbar is one row in the drawn order, labels on the insert tools from 1280 (X-7)`, async ({
    page,
  }) => {
    await mockHub(page);
    await open(page, width);
    const toolbar = page.getByRole("toolbar", { name: "Editor tools" });
    await expect(toolbar.getByRole("button", { name: "Variable" })).toBeVisible();
    const names = await toolbar
      .getByRole("button")
      .evaluateAll((buttons) => buttons.map((b) => (b.getAttribute("aria-label") ?? "").replace(/ \(.*\)$/, "")));
    expect(names).toEqual(TOOL_ORDER);
    // One row: every tool shares the first tool's vertical centre.
    const centres = await toolbar
      .getByRole("button")
      .evaluateAll((buttons) =>
        buttons.map((b) => Math.round(b.getBoundingClientRect().top + b.getBoundingClientRect().height / 2)),
      );
    expect(Math.max(...centres) - Math.min(...centres)).toBeLessThanOrEqual(1);
    for (const [name, label] of Object.entries(INSERT_LABELS)) {
      const text = toolbar.getByRole("button", { name, exact: true }).getByText(label, { exact: true });
      if (width >= 1280) await expect(text).toBeVisible();
      else await expect(text).toBeHidden();
    }
    await expect(page.getByRole("button", { name: /Import from board/ })).toHaveCount(0);
    // One tab stop for the row (roving tabindex).
    expect(await toolbar.locator('[data-toolbar-item][tabindex="0"]').count()).toBe(1);
  });
}

for (const width of [1440, 1024]) {
  test(`${width}px: Colors is one numbered row that stays above the board's tiles (FABLE-2681 S3)`, async ({
    page,
  }) => {
    await mockHub(page);
    await open(page, width);
    await page.getByRole("toolbar", { name: "Editor tools" }).getByRole("button", { name: "Color" }).click();
    const strip = page.getByRole("listbox", { name: "Color picker" });
    await expect(strip).toBeVisible();
    const swatches = await strip
      .getByRole("option")
      .evaluateAll((options) => options.map((o) => Math.round(o.getBoundingClientRect().top)));
    expect(new Set(swatches).size).toBe(1);
    const panel = await box(page.getByTestId("toolbar-dropdown-panel"));
    const board = await box(page.locator('[data-slot="editor-preview-board"]'));
    expect(panel.y + panel.height).toBeLessThanOrEqual(board.y);
  });
}

// FABLE-2681 R1: `{{`, Esc, delete the braces, move, `{{` again opened the
// list unplaced below the viewport (bottom 1159 of 900) on the old head.
test("1440px: the {{ list opens inside the viewport on every reopen (FABLE-2681 R1)", async ({ page }) => {
  await mockHub(page);
  await open(page, 1440);
  const editor = page.getByRole("textbox", { name: "Template editor" });
  await editor.click();
  await page.keyboard.press("End");
  for (let i = 0; i < 6; i++) {
    await page.keyboard.type("{{");
    const list = page.getByTestId("inline-variable-suggestion");
    await expect(list).toBeVisible();
    const rect = (await list.boundingBox())!;
    expect(rect.y).toBeGreaterThan(0);
    expect(rect.y + rect.height).toBeLessThanOrEqual(900);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await page.keyboard.press(i % 2 ? "ArrowLeft" : "ArrowRight");
  }
});

// FABLE-2681 R2: 5 1 8 gave one tile and then "18" as text on the old head.
test("1440px: a run of digits in Colors picks a tile each and keeps focus on Color (FABLE-2681 R2)", async ({
  page,
}) => {
  await mockHub(page);
  await open(page, 1440);
  const editor = page.getByRole("textbox", { name: "Template editor" });
  await editor.click();
  await page.keyboard.press("End");
  const color = page.getByRole("toolbar", { name: "Editor tools" }).getByRole("button", { name: "Color" });
  await color.focus();
  await page.keyboard.press("Enter");
  const before = await editor.innerText();
  for (const digit of ["5", "1", "8"]) {
    await page.keyboard.press(digit);
    await page.waitForTimeout(40);
  }
  await expect(color).toBeFocused();
  const after = await editor.innerText();
  expect(after).not.toContain("18");
  expect(after).not.toBe(before);
  // Tab from the template, out of toolbar and template, closes the strip.
  await editor.click();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("listbox", { name: "Color picker" })).toHaveCount(0);
});

test("1440px: Export ▾ holds Export page… and Import from board…, which names the board (X-7)", async ({ page }) => {
  await mockHub(page);
  await open(page, 1440);
  await page.getByRole("button", { name: "Export or import" }).click();
  await expect(page.getByRole("menuitem", { name: /^Export page…/ })).toBeVisible();
  const importItem = page.getByRole("menuitem", { name: /^Import from board…/ });
  await expect(importItem).toBeVisible();
  await expect(importItem).toContainText(/Replaces the template with what .+ shows now/);
});

test("the ? key still opens the shortcut list once the header button is gone (UX-1-6, D5)", async ({ page }) => {
  await mockHub(page);
  await open(page, 1440);
  await expect(page.locator('[data-slot="page-editor-toolbar"] > *').first()).toBeVisible();
  await page.locator('[data-slot="page-editor-chrome"]').click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: /keyboard shortcuts/i })).toBeVisible();
});

for (const width of [1440, 900, 390]) {
  test(`${width}px: "Template" heads its card in one row with the count, above the rows (UX-3-3, UX-10-1, FABLE-2648)`, async ({
    page,
  }) => {
    await mockHub(page);
    await open(page, width);
    const card = page.locator('[data-slot="template-card"]');
    await expect(card).toBeVisible();
    // One header row, the editor's own: no second strip above the card.
    await expect(page.locator('[data-slot="page-editor-template-card-header"]')).toHaveCount(0);
    const header = card.locator('[data-slot="template-card-header"]');
    await expect(header).toContainText("Template");
    await expect(header.getByRole("group", { name: /editor mode/i })).toBeVisible();
    const title = await box(header.locator('[data-slot="page-editor-template-title"]'));
    const meta = await box(header.getByTestId("template-card-meta"));
    expect(Math.abs(title.y + title.height / 2 - (meta.y + meta.height / 2))).toBeLessThanOrEqual(2);
    expect(meta.x).toBeGreaterThan(title.x + title.width);
    const cardBox = await box(card);
    const rows = await box(card.locator('[data-slot="template-rows"]'));
    expect(title.y).toBeGreaterThanOrEqual(cardBox.y);
    expect(title.y + title.height).toBeLessThanOrEqual(rows.y);
  });
}

test("a narrow template column: the card title keeps Rich | Plain whole, the count truncates first", async ({
  page,
}) => {
  await mockHub(page);
  await open(page, 1024);
  const show = page.getByRole("button", { name: "Explorer", exact: true, pressed: false });
  if (await show.count()) await show.click();
  const header = page.locator('[data-slot="template-card"] [data-slot="template-card-header"]');
  const title = header.locator('[data-slot="page-editor-template-title"]');
  await expect(title).toBeVisible();
  expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const plain = await box(title.getByRole("button", { name: /plain/i }));
  const meta = await box(header.getByTestId("template-card-meta"));
  expect(plain.x + plain.width).toBeLessThanOrEqual(meta.x);
});

for (const [name, deviceType] of [
  ["Flagship", undefined],
  ["band (panel)", "panel"],
] as const) {
  test(`${name}: the shortcut list hangs at the template card's left edge, under its header (DD-W30)`, async ({
    page,
  }) => {
    await mockHub(page, deviceType ? { deviceType } : {});
    await open(page, 1440);
    const card = page.locator('[data-slot="template-card"]');
    await expect(card).toBeVisible();
    await page.locator('[data-slot="page-editor-chrome"]').click({ position: { x: 4, y: 4 } });
    await page.keyboard.press("?");
    const list = page.getByRole("dialog", { name: /keyboard shortcuts/i });
    await expect(list).toBeVisible();
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
    const [listBox, cardBox, column] = await Promise.all([box(list), box(card), box(templateColumn(page))]);
    expect(Math.abs(listBox.x - cardBox.x)).toBeLessThanOrEqual(2);
    // Under the card's header row (not under the whole card, not beside the column), on screen.
    expect(listBox.y).toBeLessThan(cardBox.y + 64);
    expect(listBox.x).toBeGreaterThanOrEqual(column.x);
    expect(listBox.x + listBox.width).toBeLessThanOrEqual(1440);
  });
}

test("draw mode: the template card and its title stay, and the card anchors the shortcut list (OPUS-2653, X-6)", async ({
  page,
}) => {
  await mockHub(page);
  await open(page, 1440);
  await page.getByRole("button", { name: "Draw on board", exact: true }).click();
  // X-6: drawing keeps the card (dimmed, read-only) and its title, rather than hiding them.
  await expect(page.locator('[data-slot="template-card"]')).toBeVisible();
  const title = page.locator('[data-slot="page-editor-template-title"]');
  await expect(title).toBeVisible();
  await page.locator('[data-slot="page-editor-chrome"]').click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("?");
  const list = page.getByRole("dialog", { name: /keyboard shortcuts/i });
  await expect(list).toBeVisible();
  const cardBox = await box(page.locator('[data-slot="page-editor-template-card"]'));
  const listBox = await box(list);
  expect(listBox.x).toBeGreaterThanOrEqual(cardBox.x - 1);
  expect(listBox.y).toBeGreaterThanOrEqual(cardBox.y);
});

test("900px: the template and the preview side by side, the Inspector under both (UX-4-5, Figma 61:17544)", async ({
  page,
}) => {
  await mockHub(page);
  await open(page, 900);
  const inspector = page.locator("#ide-inspector");
  await expect(inspector).toBeVisible();
  const template = await box(templateColumn(page));
  const preview = await box(previewColumn(page));
  expect(preview.x).toBeGreaterThanOrEqual(template.x + template.width - 1);
  expect(Math.abs(preview.y - template.y)).toBeLessThanOrEqual(2);
  const inspectorBox = await box(inspector);
  expect(inspectorBox.y).toBeGreaterThanOrEqual(Math.max(template.y + template.height, preview.y + preview.height) - 1);
  // No status row between the pair and the Inspector (M5): it is in the preview card.
  const status = await box(page.locator('[data-slot="preview-status"]'));
  expect(status.y + status.height).toBeLessThanOrEqual(preview.y + preview.height + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("1440px: the status line sits in the preview card's foot (UX-6-2 placement)", async ({ page }) => {
  await mockHub(page);
  await open(page, 1440);
  const status = page.locator('[data-slot="preview-status"]');
  await expect(status).toBeVisible();
  const card = await box(page.locator('[data-slot="editor-preview"]'));
  const statusBox = await box(status);
  expect(statusBox.y).toBeGreaterThanOrEqual(card.y);
  expect(statusBox.y + statusBox.height).toBeLessThanOrEqual(card.y + card.height + 1);
  // Under the board's tiles (the kit's EditorPreview has no slot under Mirror yet: KIT-ASKS).
  const tilesBottom = await page.evaluate(() =>
    Math.max(
      ...[...document.querySelectorAll('[data-slot="editor-preview"] [data-row]')].map(
        (t) => t.getBoundingClientRect().bottom,
      ),
    ),
  );
  expect(statusBox.y).toBeGreaterThanOrEqual(tilesBottom - 1);
});

test("1440px: the toolbar row holds the Explorer toggle at its left end (UX-5-1)", async ({ page }) => {
  await mockHub(page);
  await open(page, 1440);
  const row = page.locator('[data-slot="page-editor-toolbar-row"]');
  const start = row.locator('[data-slot="page-editor-toolbar-start"]');
  expect(await start.evaluate((el) => el.previousElementSibling === null)).toBe(true);
  const toggle = start.getByRole("button", { name: "Explorer", exact: true });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  // The toggle starts the row; the tools follow it.
  expect(Math.round((await box(toggle)).x)).toBe(Math.round((await box(row)).x));
  const tools = await box(page.locator('[data-slot="page-editor-toolbar"]'));
  expect(tools.x).toBeGreaterThan((await box(toggle)).x);
});

test.describe("a coarse pointer at desktop width (iPad landscape)", () => {
  test.use({ hasTouch: true });
  // Playwright's touch emulation has no fine pointer at all; the kit hides the
  // hint then (`not-any-pointer-fine:hidden`: no keyboard, no shortcuts). With a
  // trackpad or a keyboard case (any-pointer: fine) it shows.
  test("1280px: the toolbar row still carries the shortcut list's entry, and `?` opens it (D5)", async ({ page }) => {
    await mockHub(page);
    await open(page, 1280);
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    const hint = page.locator('[data-slot="page-editor-toolbar-row"] button', { hasText: "All shortcuts" });
    await expect(hint).toBeAttached();
    await page.locator('[data-slot="page-editor-chrome"]').click({ position: { x: 4, y: 4 } });
    await page.keyboard.press("?");
    await expect(page.getByRole("dialog", { name: /keyboard shortcuts/i })).toBeVisible();
  });
});

test("1440px: the sticky preview stops above the formula workbench while the page scrolls (FABLE-2649)", async ({
  page,
}) => {
  // A tall template (a FiestaPanel) gives the sticky preview room to travel.
  await mockHub(page, { deviceType: "panel" });
  await open(page, 1440);
  await expect(page.getByRole("tablist", { name: "Inspector" })).toBeVisible();
  // A double-click opens a chip; a click puts the caret before it (F6-1).
  await templateCard(page).locator('[class*="formula"]').first().dblclick();
  const workbench = page.locator('[data-slot="page-editor-workbench"]');
  await expect(workbench).toBeVisible();
  const scroller = page.locator('[data-slot="page-editor-scroll"]');
  for (const dy of [0, 300, 300, 300]) {
    await scroller.evaluate((el, by) => el.scrollBy(0, by), dy);
    const preview = await box(page.locator('[data-slot="editor-preview"]'));
    const bench = await box(workbench);
    expect(preview.y + preview.height).toBeLessThanOrEqual(bench.y + 1);
  }
});

// FABLE-WALK-4 Y-6 (07c 448:72407): the formula workbench takes the
// Inspector's rect while open, so neither column moves; Esc brings the
// Inspector back.
test("1440px: a chip click opens the workbench in the Inspector's rect; nothing moves (Y-6)", async ({ page }) => {
  await mockHub(page, { deviceType: "panel" });
  await open(page, 1440);
  const inspector = page.getByRole("tablist", { name: "Inspector" });
  await expect(inspector).toBeVisible();
  const foot = page.locator('[data-slot="page-editor-preview-foot"]');
  // The Console's card: its own content may open (a formula's problems), its rect must not move.
  const consoleCard = page.locator('[data-slot="card"]:has(> [data-slot="card-content"] > #ide-console)');
  const tops = async () => [(await box(templateCard(page))).y, (await box(consoleCard)).y];
  const before = { foot: await box(foot), tops: await tops() };
  // A double-click opens a chip; a click puts the caret before it (F6-1).
  await templateCard(page).locator('[class*="formula"]').first().dblclick();
  const workbench = page.locator('[data-slot="page-editor-workbench"]');
  await expect(workbench.getByTestId("formula-code-card")).toBeVisible();
  const bench = await box(workbench);
  expect(Math.round(bench.x)).toBe(Math.round(before.foot.x));
  expect(Math.round(bench.y)).toBe(Math.round(before.foot.y));
  expect(Math.round(bench.width)).toBe(Math.round(before.foot.width));
  expect(await tops()).toEqual(before.tops);
  await expect(inspector).not.toBeVisible();
  await page.keyboard.press("Escape");
  await expect(workbench).toHaveCount(0);
  await expect(inspector).toBeVisible();
});

// FABLE-WALK-4 Y-4 (07c 445:69216 at 1440, 445:72720 at 1024): a panel page's
// template reads like the board. Den TV Frame Art: a 34-column row of tiles
// fits without the ↪ soft-wrap (under columns × 10 px the card scrolls
// sideways instead); each tile fills one cell of the board's pitch; the ruler
// reads 1 · 10 · 20 · 30 · 34; the gutter is inside the card.
const FRAME_EDGE = "{{blue}}".repeat(34);
const FRAME_SIDE = `{{blue}}${" ".repeat(32)}{{blue}}`;
const FRAME_ART = [
  FRAME_EDGE,
  ...Array.from({ length: 6 }, () => FRAME_SIDE),
  `{{blue}}       WELCOME TO THE DEN       {{blue}}`,
  ...Array.from({ length: 5 }, () => FRAME_SIDE),
  FRAME_EDGE,
];
for (const width of [1440, 1024]) {
  test(`${width}px: Frame Art's 34-column rows fit the card cell for cell, no ↪ (Y-4)`, async ({ page }) => {
    await mockHub(page, { deviceType: "panel", template: FRAME_ART });
    await open(page, width);
    const card = page.locator('[data-slot="template-card"]');
    await expect(card.locator('[aria-label$="color tile"]').first()).toBeVisible();
    await expect(card.getByTestId("template-row-wraps")).toHaveCount(0);
    await expect(card.getByTestId("template-ruler")).toHaveText(/^1\s*10\s*20\s*30\s*34$/);
    // Row 1's 34 tiles: one pitch apart, inside the board-edge hairline.
    const lefts = await card.evaluate((el) => {
      const firstRowTop = el.querySelector('[aria-label$="color tile"]')!.getBoundingClientRect().top;
      return [...el.querySelectorAll('[aria-label$="color tile"]')]
        .map((tile) => tile.getBoundingClientRect())
        .filter((rect) => Math.abs(rect.top - firstRowTop) < 2)
        .map((rect) => rect.left);
    });
    expect(lefts).toHaveLength(34);
    const pitch = lefts[1] - lefts[0];
    expect(pitch).toBeGreaterThanOrEqual(10);
    for (let i = 1; i < lefts.length; i++) expect(lefts[i] - lefts[i - 1]).toBeCloseTo(pitch, 0);
    // Text sits on the board's columns too: line 8's W is column 9 (a tile, then 7 spaces).
    const w = await card.evaluate((el) => {
      const walker = document.createTreeWalker(el.querySelector(".ProseMirror")!, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent!.indexOf("WELCOME");
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + 1);
        return range.getBoundingClientRect().left;
      }
      return null;
    });
    expect(w).not.toBeNull();
    expect(Math.abs(w! - (lefts[0] - 1 + 8 * pitch))).toBeLessThan(pitch / 2);
    const edge = await box(card.getByTestId("template-board-edge"));
    expect(lefts[33] + pitch).toBeLessThanOrEqual(edge.x + 1);
    // The gutter is inside the card.
    const gutter = await box(card.locator('[data-slot="template-gutter"]'));
    expect(gutter.x).toBeGreaterThan((await box(card)).x);
  });
}

// FABLE-2685 must-fix 3 (445:72720): from 1024 the panel template is wide
// enough for 34 columns at the 10 px floor, so nothing is hidden; where it
// still scrolls (the phone), the clipped side fades and the ruler pins `34 ›`.
test("1024px: Frame Art fits its card, nothing scrolls (FABLE-2685 M3)", async ({ page }) => {
  await mockHub(page, { deviceType: "panel", template: FRAME_ART });
  await open(page, 1024);
  const rows = page.locator('[data-slot="template-card"] [data-slot="template-rows"]');
  await expect(rows.locator('[aria-label$="color tile"]').first()).toBeVisible();
  const [scroll, client] = await rows.evaluate((el) => [el.scrollWidth, el.clientWidth]);
  expect(scroll).toBeLessThanOrEqual(client);
  await expect(page.getByTestId("template-ruler-end")).toHaveCount(0);
});

test("390px: a clipped panel template fades its edge and pins the last column (FABLE-2685 M3)", async ({ page }) => {
  await mockHub(page, { deviceType: "panel", template: FRAME_ART });
  await open(page, 390);
  const rows = page.locator('[data-slot="template-card"] [data-slot="template-rows"]');
  await expect(rows.locator('[aria-label$="color tile"]').first()).toBeVisible();
  await expect(rows).toHaveAttribute("data-clipped", "right");
  await expect(page.getByTestId("template-ruler-end")).toHaveText("34 ›");
  await rows.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
  await expect(rows).not.toHaveAttribute("data-clipped", /right/);
  await expect(page.getByTestId("template-ruler-end")).toHaveCount(0);
});
