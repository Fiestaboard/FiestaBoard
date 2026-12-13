import { expect, test } from "@playwright/test";

import { mockHub } from "./creator-ide-hub";

// Editor UX W4-A (W-12): hovering a disabled Undo or Redo in the template
// toolbar says why, as Word does, instead of showing nothing.
test("a disabled Undo and Redo say there is nothing to undo or redo", async ({ page }) => {
  await mockHub(page, { notScheduled: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/new" })}`);
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  const redo = page.getByRole("button", { name: "Redo", exact: true });
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  const tooltip = page.locator('[data-slot="tooltip-content"]');

  await undo.hover();
  await expect(tooltip).toHaveText("Nothing to undo");
  // Under the button, as the kit's own tooltips are.
  const button = (await undo.boundingBox())!;
  const tip = (await tooltip.boundingBox())!;
  expect(Math.abs(tip.x + tip.width / 2 - (button.x + button.width / 2))).toBeLessThan(2);

  await redo.hover();
  await expect(tooltip).toHaveText("Nothing to redo");

  await page.mouse.move(700, 600);
  await expect(tooltip).toHaveCount(0);
});
