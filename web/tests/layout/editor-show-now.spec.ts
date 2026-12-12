import { mkdir } from "node:fs/promises";
import path from "node:path";

import { expect, type Page, test } from "@playwright/test";

import { board, kitchenMorning, mockHub } from "./creator-ide-hub";

// W-2 (DD-W172), FABLE-2662 deferrals 1–3: Show now from the editor is a timed
// override the editor reads back. The state line says Live until it ends,
// Shows on leads with the running hold and its Stop, and a Stop takes the page
// back to Not scheduled — or, when the hub refuses it, says so and stays live.
// A Manual Mode pin ("Until I cancel") has a row too, with Home's Change page.

interface HubState {
  /** The running override on the display, or null. */
  override: { page_id: string; expires_at: string | null } | null;
  /** Manual Mode with this page pinned. */
  pinned: boolean;
  /** The DELETE fails as an unreachable hub would. */
  stopFails: boolean;
  posts: unknown[];
  deletes: string[];
}

/** The editor-window fixture (page on no schedule), with a stateful H1 override and H8 answer. */
async function openEditor(page: Page, state: HubState, width = 1440) {
  await mockHub(page, { notScheduled: true, noProblems: true });
  // Registered after mockHub, so these answer first.
  await page.route(
    (url) => url.pathname === "/api/schedules/active/page",
    (route) =>
      route.fulfill({
        json: {
          page_id: state.pinned ? kitchenMorning.id : "evening",
          source: state.pinned ? "manual" : "schedule",
          schedule_enabled: !state.pinned,
          current_time: state.pinned ? null : "13:10",
          current_day: state.pinned ? null : "friday",
          default_page_id: null,
          temporary_override: state.override
            ? { active: true, board_id: board.id, revert_mode: "schedule", ...state.override }
            : { active: false },
        },
      }),
  );
  await page.route(
    (url) => url.pathname === "/api/settings/temporary-override",
    async (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        const body = request.postDataJSON() as { page_id: string; duration_minutes?: number };
        state.posts.push(body);
        const minutes = body.duration_minutes ?? 60;
        state.override = {
          page_id: body.page_id,
          expires_at: new Date(Date.now() + minutes * 60_000).toISOString(),
        };
        await route.fulfill({ json: { active: true, board_id: board.id, ...state.override } });
        return;
      }
      if (request.method() === "DELETE") {
        state.deletes.push(new URL(request.url()).searchParams.get("board_id") ?? "primary");
        if (state.stopFails) {
          await route.fulfill({ status: 502, json: { detail: "Hub unreachable" } });
          return;
        }
        state.override = null;
        await route.fulfill({ json: { revert_mode: "schedule" } });
        return;
      }
      await route.fallback();
    },
  );
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");
}

const fresh = (): HubState => ({ override: null, pinned: false, stopFails: false, posts: [], deletes: [] });
const status = (page: Page) => page.locator('[data-slot="preview-status"]');
const showingNow = (page: Page) => page.getByRole("group", { name: "Showing now" });

async function openShowsOn(page: Page) {
  await page.getByRole("tab", { name: "Shows on" }).click();
}

async function showNowForAnHour(page: Page) {
  await page.getByRole("button", { name: "Show now" }).click();
  const dialog = page.getByRole("dialog", { name: "Show Kitchen morning on Kitchen board" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("radio", { name: /1 hr/ }).click();
  await dialog.getByRole("button", { name: "Show now" }).click();
  await expect(dialog).toBeHidden();
}

test("Show now from the editor: Live until its end, a Shows on row, and Stop returns to Not scheduled", async ({
  page,
}, testInfo) => {
  const state = fresh();
  await openEditor(page, state);
  await expect(status(page)).toContainText("Not scheduled");

  await showNowForAnHour(page);
  expect(state.posts).toEqual([expect.objectContaining({ page_id: kitchenMorning.id, duration_minutes: 60 })]);
  await expect(status(page)).toContainText("Live");
  await expect(status(page)).toContainText(/Showing on Kitchen board now · until \d/);

  await openShowsOn(page);
  await expect(showingNow(page)).toContainText(/On Kitchen board until \d/);
  const shots = process.env.W4B_SHOTS || testInfo.outputPath("shots");
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, "show-now-live-1440.png") });

  await showingNow(page).getByRole("button", { name: "Stop" }).click();
  expect.soft(state.deletes).toEqual([board.id]);
  await expect(showingNow(page)).toHaveCount(0);
  await expect(status(page)).toContainText("Not scheduled");
  await expect(status(page)).not.toContainText("Showing on");
});

test("a Stop the hub refuses says so, and the page stays live (FABLE-2662 deferral 3)", async ({ page }) => {
  const state = fresh();
  state.override = { page_id: kitchenMorning.id, expires_at: new Date(Date.now() + 3_600_000).toISOString() };
  state.stopFails = true;
  await openEditor(page, state);
  await expect(status(page)).toContainText(/Showing on Kitchen board now · until \d/);

  await openShowsOn(page);
  await showingNow(page).getByRole("button", { name: "Stop" }).click();
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Couldn’t stop it on Kitchen board" });
  await expect(toast).toBeVisible();
  await expect(toast).toHaveAttribute("data-type", "error");
  await expect(showingNow(page)).toContainText(/On Kitchen board until \d/);
  await expect(status(page)).toContainText("Live");
});

test("a Manual Mode pin has a Shows on row that agrees with the state line (FABLE-2662 deferral 1)", async ({
  page,
}, testInfo) => {
  const state = fresh();
  state.pinned = true;
  await openEditor(page, state);
  await expect(status(page)).toContainText("Showing on Kitchen board now · until you change it");

  await openShowsOn(page);
  await expect(showingNow(page)).toContainText("Pinned on Kitchen board · until you change it");
  await expect(showingNow(page).getByRole("button", { name: "Stop" })).toHaveCount(0);
  await showingNow(page).getByRole("button", { name: "Change page…" }).click();
  await expect(page.getByRole("dialog", { name: /Change Page/ })).toBeVisible();
  const shots = process.env.W4B_SHOTS || testInfo.outputPath("shots");
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, "pinned-change-1440.png") });
});
