/**
 * Multi-board + Schedule E2E tests
 *
 * Validates that the Schedule page and schedule APIs work correctly when
 * multiple boards are configured (per-board schedule support).
 */
import {
  API_URL,
  configureBoard,
  createNotePage,
  createPage,
  createSchedule,
  deleteAllSchedules,
  ensureTwoBoards,
  expect,
  resetToSingleBoard,
  suppressWizard,
  test,
} from "./helpers";

test.beforeEach(async ({ page }) => {
  await configureBoard();
  await resetToSingleBoard();
  await suppressWizard(page);
  await deleteAllSchedules();
});

test.afterEach(async () => {
  // Remove owned references while both board identities still exist.
  await deleteAllSchedules({ strict: true });
  await resetToSingleBoard();
});

test.describe("Multi-Board and Schedule", () => {
  test("schedule page works with single board (no multi-board selector)", async ({ page }) => {
    // beforeEach already did resetToSingleBoard() – one board only
    await page.goto("/schedule");
    await expect(page.getByRole("heading", { name: "Schedule", exact: true })).toBeVisible({ timeout: 15_000 });
    // Schedule toggle is always visible (replaces the old Schedule Mode card)
    await expect(page.getByTestId("schedule-enabled-toggle")).toBeVisible({
      timeout: 5_000,
    });
  });

  test("schedule page loads with two boards and shows board selector", async ({ page }) => {
    await ensureTwoBoards();
    await page.goto("/schedule");
    await expect(page.getByRole("heading", { name: "Schedule", exact: true })).toBeVisible({ timeout: 15_000 });
    // Board switching now lives in the shared sidebar selector (#1248); the
    // Schedule toolbar shows a read-only indicator of the active board.
    await expect(page.getByTestId("active-board-indicator")).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByRole("combobox", { name: /board/i }).first()).toBeVisible({
      timeout: 10_000,
    });
    // The schedule enabled toggle should also be visible
    await expect(page.getByTestId("schedule-enabled-toggle")).toBeVisible({
      timeout: 5_000,
    });
  });

  test("schedule mode toggle works with two boards", async ({ page }) => {
    await ensureTwoBoards();
    await page.goto("/schedule");
    await expect(page.getByRole("heading", { name: "Schedule", exact: true })).toBeVisible({ timeout: 15_000 });

    const switchEl = page.locator("section, div").filter({ hasText: "Schedule Mode" }).getByRole("switch").first();
    if (await switchEl.isVisible({ timeout: 5_000 }).catch(() => false)) {
      // `PUT /schedules/enabled` is now `PATCH /v1/boards/{board}`.
      const apiResponse = page.waitForResponse(
        (r) => r.url().includes("/api/v1/boards/") && r.request().method() === "PATCH" && r.status() === 200,
      );
      await switchEl.click();
      await apiResponse;
      const revertResponse = page.waitForResponse(
        (r) => r.url().includes("/api/v1/boards/") && r.request().method() === "PATCH" && r.status() === 200,
      );
      await switchEl.click();
      await revertResponse;
    }
    const res = await fetch(`${API_URL}/schedules/enabled`);
    expect(res.ok).toBe(true);
    const data = await res.json();
    expect(typeof data.enabled).toBe("boolean");
  });

  test("schedule CRUD with two boards: create and list", async ({ page }) => {
    const { board1Id } = await ensureTwoBoards();
    const pageId = await createPage("Schedule Multi-Board Page");
    await createSchedule(pageId, "09:00", "12:00", "weekdays", board1Id);

    await page.goto("/schedule");
    await expect(page.getByRole("heading", { name: "Schedule", exact: true })).toBeVisible({ timeout: 15_000 });
    await page.getByRole("radio", { name: "List", exact: true }).click();
    await expect(page.getByRole("button", { name: /Schedule Multi-Board Page/ }).first()).toContainText(
      /9:00\s*AM – 12:00\s*PM/,
    );
  });

  test("schedules API returns data with two boards", async () => {
    await ensureTwoBoards();
    const pageId = await createPage("Schedule API Test Page");
    await createSchedule(pageId, "10:00", "14:00", "weekdays");

    const listRes = await fetch(`${API_URL}/v1/schedules`);
    expect(listRes.ok).toBe(true);
    const listData = await listRes.json();
    expect(Array.isArray(listData.schedules)).toBe(true);
    expect(listData.schedules.length).toBeGreaterThanOrEqual(1);
    expect(listData.total).toBeGreaterThanOrEqual(1);

    const activeRes = await fetch(`${API_URL}/schedules/active/page`);
    expect(activeRes.ok).toBe(true);
    const activeData = await activeRes.json();
    expect(activeData).toHaveProperty("page_id");
    expect(activeData).toHaveProperty("schedule_enabled");
  });

  test("schedules API filtered by board_id returns only that board's schedules", async () => {
    const { board1Id, board2Id } = await ensureTwoBoards();
    const pageA = await createPage("Board A Page");
    // Board 2 is a Note board (see ensureTwoBoards) — since #1245 the backend
    // rejects size-incompatible pages on write, so its page must be note-sized.
    const pageB = await createNotePage("Board B Page");
    await createSchedule(pageA, "09:00", "12:00", "weekdays", board1Id);
    await createSchedule(pageB, "14:00", "18:00", "weekdays", board2Id);

    const list1 = await fetch(`${API_URL}/v1/schedules?board_id=${encodeURIComponent(board1Id)}`);
    expect(list1.ok).toBe(true);
    const data1 = await list1.json();
    expect(data1.schedules).toHaveLength(1);
    expect(data1.schedules[0].start_time).toBe("09:00");
    expect(data1.schedules[0].end_time).toBe("12:00");

    const list2 = await fetch(`${API_URL}/v1/schedules?board_id=${encodeURIComponent(board2Id)}`);
    expect(list2.ok).toBe(true);
    const data2 = await list2.json();
    expect(data2.schedules).toHaveLength(1);
    expect(data2.schedules[0].start_time).toBe("14:00");
    expect(data2.schedules[0].end_time).toBe("18:00");
  });

  test("switching boards in UI shows each board's schedules only", async ({ page }) => {
    const { board1Id, board2Id } = await ensureTwoBoards();
    const pageA = await createPage("Board One Page");
    // Board 2 is a Note board (see ensureTwoBoards) — since #1245 the backend
    // rejects size-incompatible pages on write, so its page must be note-sized.
    const pageB = await createNotePage("Board Two Page");
    await createSchedule(pageA, "09:00", "12:00", "weekdays", board1Id);
    await createSchedule(pageB, "14:00", "18:00", "weekdays", board2Id);

    await page.goto("/schedule");
    await expect(page.getByRole("heading", { name: "Schedule", exact: true })).toBeVisible({ timeout: 15_000 });
    await page.getByRole("radio", { name: "List", exact: true }).click();
    await expect(page.getByRole("button", { name: /Board One Page/ }).first()).toContainText(/9:00\s*AM – 12:00\s*PM/);
    await expect(page.getByRole("button", { name: /Board Two Page/ })).toHaveCount(0);
    // Switch to the second board using the shared sidebar board selector (#1248).
    const boardSelector = page.getByRole("combobox", { name: /board/i }).first();
    await boardSelector.click();
    // Pick the second option in the dropdown
    await page.getByRole("option").nth(1).click();
    await expect(page.getByRole("button", { name: /Board Two Page/ }).first()).toContainText(/2:00\s*PM – 6:00\s*PM/);
    await expect(page.getByRole("button", { name: /Board One Page/ })).toHaveCount(0);
    await boardSelector.click();
    await page.getByRole("option").nth(0).click();
    await expect(page.getByRole("button", { name: /Board One Page/ }).first()).toContainText(/9:00\s*AM – 12:00\s*PM/);
    await expect(page.getByRole("button", { name: /Board Two Page/ })).toHaveCount(0);
  });
});
