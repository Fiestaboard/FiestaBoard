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
      await expect(viewButton(page)).toHaveText("View · Missing, Names");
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
