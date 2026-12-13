import { expect, type Page, test } from "@playwright/test";

import { mockHub } from "./creator-ide-hub";

// F6-6 (FABLE-WALK-6, Figma 473:78197): one home per width for the two view
// switches. From 1280 Live | Sample | Missing stays in the preview header and
// Names | Values in the Template header. From 480 to 1279 both leave the
// headers and live in the preview's View menu as "Preview data" and "Chips
// show", and the button says what differs ("View · Missing, Names"). Under 480
// there is no View button: the same two rows are the View group at the top of
// More. The "{}" chips toggle is gone.

const heightFor = (width: number) => (width >= 1440 ? 900 : width >= 1024 ? 768 : width >= 768 ? 1100 : 844);

async function open(page: Page, width: number, deviceType?: "panel") {
  await mockHub(page, deviceType ? { deviceType } : {});
  await page.addInitScript(() => localStorage.removeItem("fiestaboard.templateEditor.chipsShow"));
  await page.setViewportSize({ width, height: heightFor(width) });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");
  await expect(page.getByRole("textbox", { name: "Template editor" })).toBeVisible();
}

const preview = (page: Page) => page.locator("#page-editor-preview");
const templateHeader = (page: Page) => page.locator('[data-slot="page-editor-template-title"]');
const viewButton = (page: Page) => preview(page).getByTestId("preview-view-menu");
const caption = (page: Page) => preview(page).locator('[data-slot="preview-caption"]');

test("1440px: the switches stay in their headers, and View holds neither (F6-6)", async ({ page }) => {
  await open(page, 1440);
  await expect(preview(page).getByRole("radiogroup", { name: "Preview data" })).toBeVisible();
  await expect(templateHeader(page).getByRole("group", { name: "Chips show" })).toBeVisible();
  await viewButton(page).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitemradio", { name: /^Missing/ })).toHaveCount(0);
  await expect(menu.getByRole("menuitemradio", { name: /^Names/ })).toHaveCount(0);
});

for (const width of [1024, 900]) {
  for (const deviceType of [undefined, "panel"] as const) {
    test(`${width}px${deviceType ? ", Den TV" : ""}: both switches are in View, and Missing is two presses (F6-6)`, async ({
      page,
    }) => {
      await open(page, width, deviceType);
      // Off both headers, and no "{}" toggle.
      await expect(preview(page).getByRole("radiogroup", { name: "Preview data" })).toHaveCount(0);
      await expect(templateHeader(page).getByRole("group", { name: "Chips show" })).toHaveCount(0);
      await expect(page.locator('[data-slot="chips-show-compact"]')).toHaveCount(0);
      await expect(viewButton(page)).toHaveText("View");
      // Two presses: View, then Missing.
      await viewButton(page).click();
      const menu = page.getByRole("menu");
      // In this order: Preview data, then Chips show.
      await expect(menu.getByRole("menuitemradio").first()).toBeVisible();
      const items = await menu.getByRole("menuitemradio").allInnerTexts();
      const names = items.map((text) => text.trim().split(/\s/)[0]);
      expect(names.slice(0, 5)).toEqual(["Live", "Sample", "Missing", "Values", "Names"]);
      await menu.getByRole("menuitemradio", { name: /^Missing/ }).click();
      await expect(caption(page)).toContainText("Missing data");
      await expect(viewButton(page)).toHaveText("View · Missing");
      await expect(viewButton(page)).toBeFocused();
      await viewButton(page).click();
      await page
        .getByRole("menu")
        .getByRole("menuitemradio", { name: /^Names/ })
        .click();
      await expect(viewButton(page)).toHaveAccessibleName("View · Missing, Names");
      // FABLE-2691 M3: under 1024 the drawn label is short, so More keeps its place.
      await expect(viewButton(page)).toHaveText(width >= 1024 ? "View · Missing, Names" : "View · Missing +1");
    });
  }
}

test("390px: no View button; the View group leads More with Preview data and Chips show (F6-6)", async ({ page }) => {
  await open(page, 390);
  await expect(viewButton(page)).toHaveCount(0);
  await expect(templateHeader(page).getByRole("group", { name: "Chips show" })).toHaveCount(0);
  await page.getByRole("button", { name: "More", exact: true }).last().click();
  const more = page.getByTestId("editor-more");
  const first = more.locator('[data-slot="editor-more-section"]').first();
  await expect(first).toContainText("View");
  await expect(first.getByRole("radiogroup", { name: "Preview data" })).toBeVisible();
  await expect(first.getByRole("group", { name: "Chips show" })).toBeVisible();
});

// FABLE-2691 must-fix 2: from 1280 to 1339 Names | Values had no home (the
// Template header was under its 420 px and View only took it under 1280), and
// the preview's own fallback put the modes in a lesser menu. One rule now:
// whatever a header cannot hold is in View, in the 473:78197 group, and the
// button says what differs.
async function openNewPage(page: Page, width: number) {
  await mockHub(page, { noProblems: true });
  await page.addInitScript(() => localStorage.removeItem("fiestaboard.templateEditor.chipsShow"));
  await page.setViewportSize({ width, height: heightFor(width) });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/new" })}`);
  await expect(page.locator(".ProseMirror").first()).toBeVisible();
}

async function homes(page: Page) {
  const chipsHeader = await templateHeader(page)
    .getByRole("group", { name: "Chips show" })
    .locator("visible=true")
    .count();
  const dataHeader = await preview(page)
    .getByRole("radiogroup", { name: "Preview data" })
    .locator("visible=true")
    .count();
  await viewButton(page).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  const chipsMenu = await menu.getByRole("menuitemradio", { name: /^Names/ }).count();
  const dataMenu = await menu.getByRole("menuitemradio", { name: /^Missing/ }).count();
  await page.keyboard.press("Escape");
  return { chips: chipsHeader + chipsMenu, data: dataHeader + dataMenu, dataMenu, chipsMenu };
}

for (const width of [1280, 1300, 1320, 1340]) {
  for (const [label, explorerOpen, isNew] of [
    ["Den TV, Explorer closed", false, false],
    ["Den TV, Explorer open", true, false],
    ["a new page", false, true],
  ] as const) {
    test(`${width}px, ${label}: each switch has exactly one home, and View says what it holds (M2)`, async ({
      page,
    }) => {
      if (isNew) await openNewPage(page, width);
      else {
        await open(page, width, "panel");
        if (explorerOpen) {
          await page.getByRole("button", { name: "Explorer", exact: true }).click();
          await expect(page.getByRole("navigation", { name: "Explorer" })).toBeVisible();
        }
      }
      await page.waitForTimeout(300);
      const where = await homes(page);
      expect(where.chips, "Names | Values").toBe(1);
      expect(where.data, "Live | Sample | Missing").toBe(1);
      if (where.dataMenu) {
        await viewButton(page).click();
        const missing = page.getByRole("menu").getByRole("menuitemradio", { name: /^Missing/ });
        // The drawn group: each mode with its why.
        await expect(missing).toContainText("As when a source is down");
        await missing.click();
        await expect(viewButton(page)).toHaveAccessibleName(/^View · Missing/);
      } else if (where.chipsMenu) {
        await viewButton(page).click();
        await page
          .getByRole("menu")
          .getByRole("menuitemradio", { name: /^Names/ })
          .click();
        await expect(viewButton(page)).toHaveAccessibleName("View · Names");
      }
    });
  }
}

test("1440px, a new page: the picker drops the model before the modes leave the header (M2)", async ({ page }) => {
  await openNewPage(page, 1440);
  await expect(preview(page).getByRole("radiogroup", { name: "Preview data" })).toBeVisible();
});

// FABLE-2691 must-fix 3: under 1024 the off-default label pushed More out of the card.
for (const width of [900, 768]) {
  for (const [label, kind] of [
    ["Den TV", "panel"],
    ["Good Morning", "flagship"],
    ["a new page", "new"],
  ] as const) {
    test(`${width}px, ${label}: with Missing and Names chosen, More stays in the card (M3)`, async ({ page }) => {
      if (kind === "new") await openNewPage(page, width);
      else await open(page, width, kind === "panel" ? "panel" : undefined);
      for (const pick of [/^Missing/, /^Names/]) {
        await viewButton(page).click();
        await page.getByRole("menu").getByRole("menuitemradio", { name: pick }).click();
      }
      await expect(viewButton(page)).toHaveAccessibleName("View · Missing, Names");
      await expect(viewButton(page)).toContainText("View · Missing +1");
      const card = (await preview(page).boundingBox())!;
      const more = (await preview(page).getByRole("button", { name: "More", exact: true }).boundingBox())!;
      const view = (await viewButton(page).boundingBox())!;
      expect(more.x + more.width, "More's right edge").toBeLessThanOrEqual(card.x + card.width + 0.5);
      // F7-5: the pills only where Fit is smaller than actual size: always on Den TV;
      // on Kitchen and a new page at 900 (its 22 columns fit), never; at 768 the
      // half-width card is narrower than 22 columns, so they act there.
      const pillsLocator = preview(page).locator('[data-slot="board-preview-mode-toggle"]');
      await expect(pillsLocator).toHaveCount(kind === "panel" || width === 768 ? 1 : 0);
      if (kind === "panel" || width === 768) {
        const pills = (await pillsLocator.boundingBox())!;
        expect(view.x, "View after the pills").toBeGreaterThanOrEqual(pills.x + pills.width - 0.5);
      }
      // A fine pointer keeps the 1024 size.
      expect(Math.round(view.height)).toBe(32);
    });
  }
}
