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
async function openEditor(page: Page, state: HubState, width = 1440, hubZone?: string) {
  await mockHub(page, { notScheduled: true, noProblems: true });
  if (hubZone) {
    await page.route(
      (url) => url.pathname === "/api/settings/all",
      (route) => route.fulfill({ json: { general: { timezone: hubZone } } }),
    );
  }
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

// Z-6 (FABLE-WALK-5): a toast says a state, so it goes when the state ends. Stop
// from Shows on took the page back to Not scheduled while "On Kitchen now ·
// until 4:00 PM · Stop" stayed up for its full 10 s, offering a Stop already done.
test("Stop from Shows on takes the Show now toast down with the state it described (Z-6)", async ({ page }) => {
  const state = fresh();
  await openEditor(page, state);
  await showNowForAnHour(page);
  const shown = page.locator("[data-sonner-toast]").filter({ hasText: "On Kitchen board now" });
  await expect(shown).toBeVisible();

  await openShowsOn(page);
  await showingNow(page).getByRole("button", { name: "Stop" }).click();
  await expect(status(page)).toContainText("Not scheduled");
  // The toast would stay 10 s; it goes with the state instead (an exit animation, not seconds).
  await expect(shown).toHaveCount(0, { timeout: 1_000 });
});

// Z-7 (FABLE-WALK-5): at 1024 and 900 the state line read "Showing on Den TV
// (Panel) now · until you c…". A drop order, as the preview meta has (X-16):
// the "· until …" goes whole onto a clipped second line; the board never cuts.
for (const width of [900, 1024]) {
  test(`the state line drops its until whole at ${width}, never cutting a word (Z-7)`, async ({ page }) => {
    const state = fresh();
    state.pinned = true;
    await openEditor(page, state, width);
    const line = page.locator('[data-slot="ide-status-message"]');
    await expect(line).toContainText("Showing on Kitchen board now");
    const report = await line.evaluate((root) => {
      const leaves = [...root.querySelectorAll<HTMLElement>("span")].filter((el) => el.childElementCount === 0);
      const cut = leaves.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent);
      const box = root.getBoundingClientRect();
      // Each leaf is either all inside the line or all outside it (dropped), never part-shown.
      const partial = leaves
        .filter((el) => {
          const r = el.getBoundingClientRect();
          const inside = r.left >= box.left - 1 && r.right <= box.right + 1 && r.bottom <= box.bottom + 1;
          const outside = r.top >= box.bottom - 1;
          return !inside && !outside;
        })
        .map((el) => el.textContent);
      return { cut, partial };
    });
    expect(report).toEqual({ cut: [], partial: [] });
  });
}

// F7-1 (FABLE-WALK-7): every time that belongs to the board is on the hub's clock. The browser
// here is in UTC and the hub in Los Angeles: the sheet, its toast, the state line and Shows on
// print the hub's hour, the sheet names whose time it is once, and the browser's hour is nowhere.
test.describe("on the hub's clock, from a browser in another zone", () => {
  test.use({ timezoneId: "UTC" });

  test("the sheet, the toast, the state line and Shows on all print the hub's hour", async ({ page }) => {
    const state = fresh();
    await openEditor(page, state, 1440, "America/Los_Angeles");
    const clock = (zone: string) => (at: Date) =>
      new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone }).format(at);
    // The hour, minute-tolerant: the sheet and the hold are read a moment apart.
    const hourOf = (text: string) => text.replace(/:\d\d/, ":\\d\\d");

    await page.getByRole("button", { name: "Show now" }).click();
    const dialog = page.getByRole("dialog", { name: "Show Kitchen morning on Kitchen board" });
    await dialog.getByRole("radio", { name: /1 hr/ }).click();
    const inAnHour = new Date(Date.now() + 3_600_000);
    const hub = hourOf(clock("America/Los_Angeles")(inAnHour));
    const browser = hourOf(clock("UTC")(inAnHour));
    await expect(dialog).toContainText(new RegExp(`Holds until ${hub} \\(Kitchen board’s time\\) · `));
    expect((await dialog.textContent())!.match(/’s time/g)).toHaveLength(1);
    await expect(dialog).not.toContainText(new RegExp(browser));
    await dialog.getByRole("button", { name: "Show now" }).click();
    await expect(dialog).toBeHidden();

    await expect(page.getByText(new RegExp(`^On Kitchen board now · until ${hub}`))).toBeVisible();
    await expect(status(page)).toContainText(new RegExp(`Showing on Kitchen board now · until ${hub}`));
    await openShowsOn(page);
    await expect(showingNow(page)).toContainText(new RegExp(`On Kitchen board until ${hub}`));
    await expect(page.locator("body")).not.toContainText(new RegExp(`until ${browser}`));
  });

  // FABLE-2693 must-fix 1 (480:78674 "One clock"): the preview's `as of` is the hub's hour too,
  // as the board in the same preview prints it, never this browser's.
  test("the preview caption's as of prints the hub's hour", async ({ page }) => {
    await openEditor(page, fresh(), 1440, "America/Los_Angeles");
    const clock = (zone: string) =>
      new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone }).format(new Date());
    const hourOf = (text: string) => text.replace(/:\d\d/, ":\\d\\d");
    const caption = page.locator('#page-editor-preview [data-slot="preview-caption"]');
    await expect(caption).toContainText(new RegExp(`as of ${hourOf(clock("America/Los_Angeles"))}`));
    await expect(caption).not.toContainText(new RegExp(`as of ${hourOf(clock("UTC"))}`));
  });
});
