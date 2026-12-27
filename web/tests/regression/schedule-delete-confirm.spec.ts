/**
 * Regression coverage for the schedule delete confirmation flow.
 * Subarea: schedule.delete-confirm
 */
import type { Page } from "@playwright/test";

import {
  API_URL,
  authHeaders,
  configureBoard,
  createPage,
  createSchedule,
  deleteAllPages,
  deleteAllSchedules,
  ensureAuthForFetch,
  expect,
  loginIfNeeded,
  test,
} from "../helpers";

test.beforeEach(async ({ context, page }) => {
  await ensureAuthForFetch();
  await loginIfNeeded(context);
  await configureBoard();
  await deleteAllSchedules();
  await page.addInitScript(() => {
    localStorage.setItem("fiestaboard_wizard_complete", "true");
    localStorage.setItem("schedule-view-mode", "list");
  });
});

test.afterEach(async () => {
  await deleteAllSchedules();
  await deleteAllPages();
});

async function seedScheduleAndOpen(page: Page) {
  const pageId = await createPage("Sched Page", ["A", "", "", "", "", ""]);
  const schedId = await createSchedule(pageId, "09:00", "10:00", "weekdays");
  await page.goto("/schedule");
  await openDeleteConfirmation(page);
  return { pageId, schedId };
}

const editorOf = (page: Page) => page.getByRole("dialog", { name: "Edit Schedule", exact: true });

/**
 * Opens the delete question. From the list by default; `fromEditor` asks again
 * from the entry sheet, which stays open behind a cancelled or failed delete
 * (#2717: the question on top answers for itself and returns to the form).
 */
async function openDeleteConfirmation(page: Page, { fromEditor = false } = {}) {
  if (!fromEditor)
    await page
      .getByRole("button", { name: /Sched Page/ })
      .first()
      .click();
  const editor = editorOf(page);
  await expect(editor.getByLabel("Start Time", { exact: true })).toContainText("9:00 AM");
  await editor.getByRole("button", { name: "Delete entry…", exact: true }).click();
  await expect(page.getByRole("alertdialog", { name: "Delete Schedule", exact: true })).toBeVisible();
}

async function expectPersisted(schedId: string, exists: boolean) {
  const response = await fetch(`${API_URL}/v1/schedules`, { headers: authHeaders() });
  expect(response.ok).toBe(true);
  const data = await response.json();
  expect(data.schedules.some((entry: { id: string }) => entry.id === schedId)).toBe(exists);
}

test.describe("regression: schedule.delete-confirm", () => {
  test("schedule.delete-confirm.open — dialog has title, Cancel and Esc close", async ({ page }) => {
    let deletes = 0;
    page.on("request", (request) => {
      if (request.method() === "DELETE" && request.url().includes("/api/v1/schedules/")) deletes++;
    });
    const { schedId } = await seedScheduleAndOpen(page);
    const dialog = page.getByRole("alertdialog", { name: "Delete Schedule", exact: true });
    await expect(dialog.getByRole("heading", { name: "Delete Schedule", exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(editorOf(page)).toBeVisible();
    await expectPersisted(schedId, true);

    await openDeleteConfirmation(page, { fromEditor: true });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(editorOf(page)).toBeVisible();
    await expectPersisted(schedId, true);
    expect(deletes).toBe(0);
    // Leaving the untouched entry asks nothing, and the entry is still listed.
    await editorOf(page).getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(editorOf(page)).toBeHidden();
    await expect(page.getByRole("button", { name: /Sched Page/ }).first()).toBeVisible();
  });

  test("schedule.delete-confirm.deleting — confirm deletes the entry and dismisses the dialog", async ({ page }) => {
    const { schedId } = await seedScheduleAndOpen(page);
    const dialog = page.getByRole("alertdialog", { name: "Delete Schedule", exact: true });
    const deleted = page.waitForResponse(
      (response) => response.url().includes(`/api/v1/schedules/${schedId}`) && response.request().method() === "DELETE",
    );
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    expect((await deleted).ok()).toBe(true);
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: /Sched Page/ })).toHaveCount(0);
    await expectPersisted(schedId, false);
  });

  test("schedule.delete-confirm.delete-error — failed delete preserves the entry and permits retry", async ({
    page,
  }) => {
    const { schedId } = await seedScheduleAndOpen(page);
    let attempts = 0;
    let rejectDeletes = true;
    await page.route(`**/api/v1/schedules/${schedId}*`, (route) => {
      if (route.request().method() === "DELETE") {
        attempts++;
        // The delete is not retried automatically (#2717: retry: false, so a
        // late duplicate can't land). Keep the outage active until the user
        // sees the error and explicitly retries below.
        if (rejectDeletes) {
          return route.fulfill({ status: 500, contentType: "application/json", body: '{"detail":"boom"}' });
        }
      }
      return route.continue();
    });
    const dialog = page.getByRole("alertdialog", { name: "Delete Schedule", exact: true });
    const failed = page.waitForResponse(
      (response) => response.url().includes(`/api/v1/schedules/${schedId}`) && response.request().method() === "DELETE",
    );
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    expect((await failed).status()).toBe(500);
    await expect(dialog).toBeHidden();
    await expect(page.getByText("boom", { exact: true }).first()).toBeVisible();
    expect(attempts).toBe(1);
    await expectPersisted(schedId, true);

    rejectDeletes = false;
    await openDeleteConfirmation(page, { fromEditor: true });
    const retried = page.waitForResponse(
      (response) => response.url().includes(`/api/v1/schedules/${schedId}`) && response.request().method() === "DELETE",
    );
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    expect((await retried).ok()).toBe(true);
    await expect(page.getByRole("button", { name: /Sched Page/ })).toHaveCount(0);
    expect(attempts).toBe(2);
    await expectPersisted(schedId, false);
  });

  test("schedule.delete-confirm.open-from-form — edit sheet exposes Delete affordance", async ({ page }) => {
    const pageId = await createPage("Open-from-form Page");
    const schedId = await createSchedule(pageId, "09:00", "10:00", "weekdays");
    await page.goto("/schedule");
    await page
      .getByRole("button", { name: /Open-from-form Page/ })
      .first()
      .click();
    const sheet = page.getByRole("dialog", { name: "Edit Schedule", exact: true });
    await expect(sheet.getByRole("button", { name: "Delete entry…", exact: true })).toBeVisible();
    await expectPersisted(schedId, true);
  });
});
