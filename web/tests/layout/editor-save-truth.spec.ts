import { expect, type Page, test } from "@playwright/test";

import { kitchenMorning, mockHub } from "./creator-ide-hub";

// X-2, X-3 (FABLE-WALK-3): the save state tells the truth on a page no display
// shows or schedules, and Discard draft discards what is on screen.

async function openUnscheduled(page: Page, template?: string[]) {
  const store = await mockHub(page, { notScheduled: true, noProblems: true, drafts: true, template });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");
  return store;
}

const saveState = (page: Page) => page.getByTestId("page-editor-save-state");
const template = (page: Page) => page.locator(".ProseMirror").first();

async function typeAnEdit(page: Page) {
  await template(page).click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("QQ");
  await expect(template(page)).toContainText("QQGOOD MORNING");
}

const unloadAsks = (page: Page) =>
  page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });

test("an unscheduled page says Draft saved once autosave lands, and leaving doesn't ask (X-2)", async ({ page }) => {
  const store = await openUnscheduled(page);
  await typeAnEdit(page);
  await expect(saveState(page)).toHaveText(/^Draft saved just now$/, { timeout: 4000 });
  expect(store.draft?.content.template).toEqual(expect.arrayContaining(["QQGOOD MORNING"]));
  expect(await unloadAsks(page)).toBe(false);
  // The header offers the same Discard the restored state has.
  await expect(page.getByTestId("page-editor-meta").getByRole("button", { name: "Discard" })).toBeVisible();
});

test("Discard draft in History puts the published template back and the draft stays gone (X-3)", async ({ page }) => {
  const store = await openUnscheduled(page);
  await typeAnEdit(page);
  await expect(saveState(page)).toHaveText(/^Draft saved/, { timeout: 4000 });
  await page.locator("#ide-inspector").getByRole("tab", { name: "History" }).click();
  await page.locator('[data-slot="ide-draft"]').getByRole("button", { name: "Discard draft" }).click();

  await expect(template(page)).not.toContainText("QQ");
  await expect(template(page)).toContainText(kitchenMorning.template[0]);
  await expect(saveState(page)).toHaveText(/^Saved /);
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Draft discarded" });
  await expect(toast.getByRole("button", { name: "Undo" })).toBeVisible();
  // No autosave writes the discarded edits back.
  const puts = store.puts;
  await page.waitForTimeout(2500);
  expect(store.puts).toBe(puts);
  expect(store.draft).toBeNull();
  await expect(page.locator('[data-slot="ide-draft"]')).toHaveCount(0);
});

test("a rename saves itself, name only, and the header says Saved just now (rename ruling)", async ({ page }) => {
  const store = await openUnscheduled(page);
  const name = page.getByRole("textbox", { name: /page name/i });
  await name.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" plus");
  await page.keyboard.press("Enter");
  await expect(saveState(page)).toHaveText("Saved just now");
  expect(store.pagePuts).toHaveLength(1);
  expect(store.pagePuts[0]).not.toHaveProperty("template");
  expect(store.pagePuts[0].name).toBe("Kitchen morning plus");
  // Nothing else changed, so there is nothing to draft.
  await page.waitForTimeout(2000);
  expect(store.puts).toBe(0);
});

// Escape hands the caret to the template, which blurs the field before React
// re-renders with the name put back: that blur must not save the edited name.
test("Escape puts the name back and saves nothing (rename ruling)", async ({ page }) => {
  const store = await openUnscheduled(page);
  const name = page.getByRole("textbox", { name: /page name/i });
  await name.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" plus");
  await page.keyboard.press("Escape");
  await expect(name).toHaveValue("Kitchen morning");
  await page.waitForTimeout(1000);
  expect(store.pagePuts).toEqual([]);
});

// FABLE-WALK-4 Y-2: a page stored as `{red}` is written `{{red}}` by the rich
// editor on any transaction. Opening the formula workbench and cancelling it
// changes nothing, so the page stays Saved and no draft is written.
test("Ctrl+E then Esc on an untouched page stays Saved and writes no draft (Y-2)", async ({ page }) => {
  const store = await openUnscheduled(page, ["GOOD MORNING", "{red}{blue} HELLO", "", "", "", ""]);
  await expect(saveState(page)).toHaveText(/^Saved /);
  await template(page).click();
  await page.keyboard.press("Control+e");
  await page.waitForTimeout(500);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(3000);
  await expect(saveState(page)).toHaveText(/^Saved /);
  expect(store.puts).toBe(0);
  expect(store.draft).toBeNull();
});

// FABLE-WALK-4 Y-13: the header Discard goes with the draft; focus goes to the template, not <body>.
test("the header Discard hands focus back to the template (Y-13)", async ({ page }) => {
  await openUnscheduled(page);
  await typeAnEdit(page);
  await expect(saveState(page)).toHaveText(/^Draft saved/, { timeout: 4000 });
  const discard = page.getByTestId("page-editor-meta").getByRole("button", { name: "Discard" });
  expect((await discard.boundingBox())!.height).toBeGreaterThanOrEqual(28);
  await discard.click();
  await expect(saveState(page)).toHaveText(/^Saved /);
  await expect(template(page)).toBeFocused();
});
