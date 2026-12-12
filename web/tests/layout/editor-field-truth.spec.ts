import { expect, type Page, test } from "@playwright/test";

import { kitchenMorning, mockHub } from "./creator-ide-hub";

// FABLE-WALK-5 Z-1 / Z-2 (07c 459:75918, 461:75950) in the real editor.
// Kitchen morning's line 3, `{{weather.temperature}} SUNNY`, renders `72 SUNNY`
// (8 of 22) while the hub measures it at its longest (25 of 22): it fits now
// and can grow. That is one amber row and one warning, never a red card or a
// problem; and the card header carries Names | Values.

async function openKitchen(page: Page, width: number) {
  await mockHub(page, { notScheduled: true });
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue(kitchenMorning.name);
}

test("a line that fits now is one amber row and one warning, not a problem (Z-1)", async ({ page }) => {
  await openKitchen(page, 1440);
  const grow = page.locator('[data-slot="line-overflow-grow"]');
  await expect(grow).toBeVisible();
  await expect(grow).toContainText("Line 3");
  await expect(grow).toContainText("Fits now · can grow");
  await expect(grow).toContainText("8 of 22 columns now");
  await expect(grow.getByRole("button", { name: "Wrap in case it grows" })).toBeEnabled();
  // No red card and no cut marker for it.
  await expect(page.locator('[data-slot="line-overflow-warnings"] [data-slot="editor-warning"]')).toHaveCount(0);
  await expect(page.getByTestId("preview-cut-marker")).toHaveCount(0);
  // The state line counts no problem; the Console says one warning.
  const status = page.locator('[data-slot="preview-status"]');
  await expect(status.getByRole("button", { name: "0 problems" })).toBeVisible();
  const consoleRegion = page.getByRole("region", { name: "Console" });
  await expect(consoleRegion).toContainText("No problems · 1 warning");
});

test("Names | Values sits in the card header right of Rich | Plain (Z-2)", async ({ page }) => {
  await openKitchen(page, 1440);
  const switcher = page.getByRole("group", { name: "Chips show" });
  await expect(switcher.getByRole("button", { name: "Values" })).toHaveAttribute("aria-pressed", "true");
  const mode = await page.getByRole("group", { name: "Editor mode" }).boundingBox();
  const chips = await switcher.boundingBox();
  expect(chips!.x).toBeGreaterThan(mode!.x + mode!.width);
  await switcher.getByRole("button", { name: "Names" }).click();
  await expect(switcher.getByRole("button", { name: "Names" })).toHaveAttribute("aria-pressed", "true");
});

test("under 480 px Names | Values is a More row, not a header switch (Z-2)", async ({ page }) => {
  await openKitchen(page, 390);
  await expect(page.getByRole("group", { name: "Chips show" })).toHaveCount(0);
  await page.getByRole("button", { name: "More" }).first().click();
  await expect(page.locator('[data-slot="chips-show-more-row"]')).toBeVisible();
  await expect(page.locator('[data-slot="chips-show-more-row"]')).toContainText("Chips show");
});
