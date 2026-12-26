/**
 * FiestaBoard Schedule CRUD Integration Tests
 *
 * Tests schedule management through the UI:
 *   - Create a schedule and verify it is listed
 *   - Delete a schedule
 *
 * NOTE: Tests run sequentially. The wizard must have completed.
 */
import { API_URL, configureBoard, expect, test } from "./helpers";

function API() {
  return API_URL;
}

// Suppress the setup wizard for all tests in this file
test.beforeEach(async ({ page }) => {
  await configureBoard();
  await page.addInitScript(() => {
    localStorage.setItem("fiestaboard_wizard_complete", "true");
  });
});

// ---------------------------------------------------------------------------
// Helper: ensure at least one page exists for schedule references
// ---------------------------------------------------------------------------

async function ensurePage(): Promise<{ id: string; name: string }> {
  const pagesRes = await fetch(`${API()}/v1/pages`);
  const pagesData = await pagesRes.json();
  // The primary board is a flagship (configureBoard) and since #1245 the
  // backend rejects size-incompatible schedule pages, so pick a FLAGSHIP page
  // — pages[0] may be a note/note-array page left behind by another spec.
  const flagshipPage = (pagesData.pages ?? []).find(
    (p: { device_type?: string }) => (p.device_type || "flagship") === "flagship",
  );
  if (flagshipPage) {
    return flagshipPage;
  }
  const createRes = await fetch(`${API()}/v1/pages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Schedule Helper Page",
      type: "template",
      template: ["SCHEDULE", "", "", "", "", ""],
    }),
  });
  const created = await createRes.json();
  return { id: created.id, name: "Schedule Helper Page" };
}

// ---------------------------------------------------------------------------
// Schedule list & delete
// ---------------------------------------------------------------------------

test.describe("Schedule CRUD", () => {
  test("can create a schedule and see it listed", async ({ page }) => {
    const { id: pageId, name: pageName } = await ensurePage();

    // Create a schedule via API
    const createRes = await fetch(`${API()}/v1/schedules`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        page_id: pageId,
        day_pattern: "weekdays",
        start_time: "10:00",
        end_time: "14:00",
      }),
    });
    expect(createRes.ok).toBe(true);

    // Navigate to the schedule page
    await page.goto("/schedule");
    await expect(page.getByRole("heading", { name: "Schedule", exact: true })).toBeVisible({ timeout: 15_000 });

    await page.getByRole("radio", { name: "List", exact: true }).click();
    const row = page
      .getByRole("button")
      .filter({ hasText: pageName })
      .filter({ hasText: /10:00\s*AM – 2:00\s*PM/ })
      .first();
    await expect(row).toBeVisible({ timeout: 10_000 });
  });

  test("can delete a schedule", async ({ page }) => {
    const { id: pageId } = await ensurePage();

    // Create a schedule via API
    const createRes = await fetch(`${API()}/v1/schedules`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        page_id: pageId,
        day_pattern: "weekends",
        start_time: "18:00",
        end_time: "22:00",
      }),
    });
    expect(createRes.ok).toBe(true);
    const created = await createRes.json();
    const scheduleId = created.id;

    // Verify the schedule exists via API
    const listBefore = await fetch(`${API()}/v1/schedules`);
    const dataBefore = await listBefore.json();
    expect(dataBefore.schedules.some((s: { id: string }) => s.id === scheduleId)).toBe(true);

    // Delete via API
    const deleteRes = await fetch(`${API()}/v1/schedules/${scheduleId}`, {
      method: "DELETE",
    });
    expect(deleteRes.ok).toBe(true);

    // Verify the schedule no longer exists via API
    const listAfter = await fetch(`${API()}/v1/schedules`);
    const dataAfter = await listAfter.json();
    expect(dataAfter.schedules.some((s: { id: string }) => s.id === scheduleId)).toBe(false);

    // Navigate to schedule page and verify it loads without errors
    await page.goto("/schedule");
    await expect(page.getByRole("heading", { name: "Schedule", exact: true })).toBeVisible({ timeout: 15_000 });
  });
});
