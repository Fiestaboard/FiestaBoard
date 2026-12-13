import { expect, type Page, test } from "@playwright/test";

import { mockHub } from "./creator-ide-hub";

// FABLE-2684 must-fix 3 (Y-9, Figma 453:74799, header buttons kept per D8): on a
// phone the page's state line has its own full-width row, so every state reads
// in full: the lead and the save state or the time.

async function open(page: Page, options: Parameters<typeof mockHub>[1]) {
  const store = await mockHub(page, options);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");
  return store;
}

const line = (page: Page) => page.getByTestId("page-editor-save-state");
const fits = (page: Page) =>
  line(page).evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth);

test("390px: Not scheduled · Saved, · Unsaved changes and · Draft saved read in full", async ({ page }) => {
  await open(page, { notScheduled: true, noProblems: true, drafts: true });
  await expect(line(page)).toHaveText("Not scheduled · Saved");
  expect(await fits(page)).toBe(true);
  const editor = page.getByRole("textbox", { name: "Template editor" });
  await editor.click();
  await page.keyboard.type("Q");
  await expect(line(page)).toHaveText("Not scheduled · Unsaved changes");
  expect(await fits(page)).toBe(true);
  await expect(line(page)).toHaveText("Not scheduled · Draft saved", { timeout: 5000 });
  expect(await fits(page)).toBe(true);
});

test("390px: a live page's line names the board and the time in full", async ({ page }) => {
  await open(page, {});
  await expect(line(page)).toHaveText(/^Live on Kitchen board · /);
  expect(await fits(page)).toBe(true);
});
