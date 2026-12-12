import { expect, type Page, test } from "@playwright/test";

import { mockHub } from "./creator-ide-hub";

// W-9 (FABLE-WALK-2, UX-3-1): side by side, the template card is at least as
// tall as the preview card, so the template column no longer stops ~430 px
// short of the preview; a click in the card's quiet area under the rows puts
// the caret at the end. A new page's "Or start from" row sits inside the card,
// under the rows (Figma 306:28127), not floating below it.

const heights: Record<number, number> = { 1440: 900, 1024: 768, 900: 1180, 390: 844 };

async function open(page: Page, width: number, path = "/pages/edit/kitchen-morning") {
  await page.setViewportSize({ width, height: heights[width] ?? 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ theme: "light", path })}`);
  await expect(page.locator('[data-slot="template-card"]')).toBeVisible();
}

const height = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => Math.round(el.getBoundingClientRect().height));

for (const width of [1440, 1024, 900]) {
  test(`${width}px: the template card reaches the preview card's bottom (W-9)`, async ({ page }) => {
    await mockHub(page);
    await open(page, width);
    await expect.poll(() => height(page, "#page-editor-preview")).toBeGreaterThan(150);
    const bottom = (selector: string) =>
      page
        .locator(selector)
        .first()
        .evaluate((el) => Math.round(el.getBoundingClientRect().bottom));
    const preview = await bottom("#page-editor-preview");
    await expect.poll(() => bottom('[data-slot="template-card"]')).toBeGreaterThanOrEqual(preview - 1);
  });
}

test("390px: the stacked phone template keeps its own height (W-9 is side by side only)", async ({ page }) => {
  await mockHub(page);
  await open(page, 390);
  const card = await height(page, '[data-slot="template-card"]');
  const preview = await height(page, "#page-editor-preview");
  expect(card).toBeLessThan(preview + 400);
  const rows = await height(page, '[data-slot="template-rows-area"]');
  // Hugs its rows: no stretched quiet area on a phone.
  expect(card - rows).toBeLessThan(80);
});

// F6-3 (471:78182): "the end" is the end of the last line with content, as
// Ctrl+End, not the blank rows a board template always holds.
test("1440px: a click in the quiet area under the rows puts the caret at the end", async ({ page }) => {
  await mockHub(page);
  await open(page, 1440);
  const area = page.locator('[data-slot="template-rows-area"]');
  const rows = await page.locator('[data-slot="template-rows"]').boundingBox();
  const card = await page.locator('[data-slot="template-card"]').boundingBox();
  expect(card!.y + card!.height - (rows!.y + rows!.height)).toBeGreaterThan(40);
  await area.click({ position: { x: 40, y: (await area.boundingBox())!.height - 12 } });
  await expect(page.getByTestId("template-caret")).toContainText("Ln 4,");
  await page.keyboard.type("Z");
  const lines = await page
    .getByRole("textbox", { name: "Template editor" })
    .evaluate((el) => (el.textContent ?? "").replace(/\u200B/g, ""));
  expect(lines).toMatch(/Z$/);
});

test("1440px: a new page's starter row is inside the card, right under the rows", async ({ page }) => {
  await mockHub(page);
  await open(page, 1440, "/pages/new");
  const footer = page.locator('[data-slot="template-card"] [data-slot="template-card-footer"]');
  await expect(footer.getByRole("button", { name: "Insert a variable" })).toBeVisible();
  const rows = (await page.locator('[data-slot="template-rows-area"]').boundingBox())!;
  const start = (await footer.getByText("Or start from").boundingBox())!;
  expect(start.y - (rows.y + rows.height)).toBeLessThan(24);
  // A click in the footer's empty stretch starts typing on row 1.
  const f = (await footer.boundingBox())!;
  await page.mouse.click(f.x + f.width - 20, f.y + f.height - 12);
  await page.keyboard.type("HI");
  await expect(page.locator('[data-slot="template-rows"] p').first()).toHaveText("HI");
});

// FABLE-2677 must-fix: the starter row's label line and the space beside its
// buttons are quiet area too — a click there starts typing on row 1.
for (const [where, point] of [
  ["the label line", (f: { x: number; y: number; width: number }) => ({ x: f.x + f.width - 30, y: f.y + 8 })],
  [
    "the space right of the buttons",
    (f: { x: number; y: number; width: number }) => ({ x: f.x + f.width - 30, y: f.y + 40 }),
  ],
] as const) {
  test(`1440px: a click on ${where} in the starter row starts typing on row 1`, async ({ page }) => {
    await mockHub(page);
    await open(page, 1440, "/pages/new");
    const footer = page.locator('[data-slot="template-card-footer"]');
    await expect(footer.getByRole("button", { name: "Insert a variable" })).toBeVisible();
    const p = point((await footer.boundingBox())!);
    await page.mouse.click(p.x, p.y);
    await page.keyboard.type("HI");
    await expect(page.locator('[data-slot="template-rows"] p').first()).toHaveText("HI");
  });
}

test("900px: the template card's bottom meets the preview card's (FABLE-2677)", async ({ page }) => {
  await mockHub(page);
  await open(page, 900);
  const bottom = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => Math.round(el.getBoundingClientRect().bottom));
  await expect
    .poll(async () => Math.abs((await bottom('[data-slot="template-card"]')) - (await bottom("#page-editor-preview"))))
    .toBeLessThanOrEqual(1);
});
