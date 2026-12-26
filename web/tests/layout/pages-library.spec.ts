import { expect, type Page, test } from "@playwright/test";

import { board, kitchenMorning, mockHub } from "./creator-ide-hub";

// X-10 / X-15 (FABLE-WALK-3): Back from the editor finds the library where the
// reader left it, focus on the card they opened; the tab says where they are.

// Thirty pages that sort before Kitchen morning, so its card is far down.
const fillers = Array.from({ length: 30 }, (_, i) => ({
  ...kitchenMorning,
  id: `filler-${i}`,
  name: `A page ${String(i + 1).padStart(2, "0")}`,
}));

async function openLibrary(page: Page) {
  await mockHub(page, { notScheduled: true });
  // Registered after the hub, so it answers the library's list first.
  await page.route(
    (url) => url.pathname === "/api/v1/pages",
    (route) =>
      route.request().method() === "GET"
        ? route.fulfill({ json: { pages: [...fillers, kitchenMorning], total: fillers.length + 1 } })
        : route.fallback(),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/tests/layout/pages-library.html");
  await expect(page.getByRole("button", { name: /^Kitchen morning/ }).first()).toBeAttached();
}

const card = (page: Page) => page.locator(`[data-section-item="${kitchenMorning.id}"]`);

test("Back from the editor restores the scroll position and focuses the card (X-10)", async ({ page }) => {
  await openLibrary(page);
  await card(page).scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(300);
  await card(page).click();
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");

  await page.getByRole("button", { name: "Back to Pages" }).first().click();
  await expect(card(page)).toBeFocused();
  // Not back at the top: the saved position, or the card centred when the cards
  // above it have changed height since (their previews redraw on the way back).
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before - 450);
  await expect(card(page)).toBeInViewport({ ratio: 1 });
});

test("the tab is titled for the library, a new page and the page being edited (X-15)", async ({ page }) => {
  await openLibrary(page);
  await expect(page).toHaveTitle("Pages · FiestaBoard");
  await card(page).click();
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");
  await expect(page).toHaveTitle("Kitchen morning · FiestaBoard");
  await page.getByRole("button", { name: "Back to Pages" }).first().click();
  await expect(page).toHaveTitle("Pages · FiestaBoard");
  await page.getByRole("button", { name: "New Page" }).click();
  await expect(page).toHaveTitle("New page · FiestaBoard");
});

test("the card menu is about the page (X-10)", async ({ page }) => {
  await openLibrary(page);
  await page.getByRole("button", { name: "Actions for Kitchen morning" }).click();
  await expect(page.getByRole("menuitem").first()).toBeVisible();
  const items = await page.getByRole("menuitem").allInnerTexts();
  expect(
    items.map((item) =>
      item
        .replace(/\s+/g, " ")
        .replace(/ (E|⌘D|Ctrl\+D)$/, "")
        .trim(),
    ),
  ).toEqual(["Edit", "Show now…", "Add to Schedule", "Duplicate", "Rename…", "Export share string", "Delete page…"]);
});

// Review M1 (FABLE-2678): from the context menu the dialog keeps the keys.
test("right-click → Rename… types into the field and stays on Pages", async ({ page }) => {
  await openLibrary(page);
  await card(page).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  const field = page.getByRole("textbox", { name: "Page name" });
  await expect(field).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Weekly");
  await expect(field).toHaveValue("Weekly");
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveCount(1);
  await expect(page).toHaveTitle("Pages · FiestaBoard");
});

// Review S4 (FABLE-2678): a rename that re-sorts the card brings it into view.
test("a renamed card that re-sorts off screen is brought into view and focused", async ({ page }) => {
  let pages = [...fillers, kitchenMorning];
  await openLibrary(page);
  await page.route(
    (url) => url.pathname === "/api/v1/pages",
    (route) =>
      route.request().method() === "GET" ? route.fulfill({ json: { pages, total: pages.length } }) : route.fallback(),
  );
  await page.route(
    (url) => url.pathname === "/api/v1/pages/filler-0",
    async (route) => {
      const { name } = route.request().postDataJSON() as { name: string };
      pages = pages.map((p) => (p.id === "filler-0" ? { ...p, name } : p));
      await route.fulfill({ json: { page: pages.find((p) => p.id === "filler-0"), incompatible_references: [] } });
    },
  );
  await page.getByRole("button", { name: "Actions for A page 01" }).click();
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  await page.getByRole("textbox", { name: "Page name" }).fill("Zz last page");
  await page.keyboard.press("Enter");
  const renamed = page.locator('[data-section-item="filler-0"]');
  await expect(renamed).toContainText("Zz last page");
  await expect(renamed).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Actions for Zz last page" })).toBeFocused();
});

// Z-3 (FABLE-WALK-5, Figma 466:76032): the card says what the editor says,
// draws every board whole with its bezel, and its menu rows are touch-sized.
const denPanel = {
  ...kitchenMorning,
  id: "den-family",
  name: "Den TV Family Board",
  device_type: "panel",
  grid_rows: 14,
  grid_cols: 34,
};

async function openStates(page: Page, width: number) {
  // Kitchen morning: scheduled 7:30–8:30 and on the board at 7:41 (live), with a hub draft.
  await mockHub(page);
  await page.route(
    (url) => url.pathname === "/api/v1/pages",
    (route) =>
      route.request().method() === "GET"
        ? route.fulfill({ json: { pages: [kitchenMorning, denPanel], total: 2 } })
        : route.fallback(),
  );
  await page.route(
    (url) => url.pathname === "/api/pages/drafts",
    (route) =>
      route.fulfill({
        json: { drafts: [{ page_id: kitchenMorning.id, saved_at: "2026-11-18T09:00:00Z", stale: false }] },
      }),
  );
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/tests/layout/pages-library.html");
  await expect(card(page).locator("[data-card-state-chip]")).toBeVisible();
}

for (const width of [1440, 390]) {
  test(`at ${width} the card reads Live on its board, its window end and Draft, inside the card (Z-3)`, async ({
    page,
  }) => {
    await openStates(page, width);
    const meta = card(page).locator("[data-card-meta]");
    await expect(meta.locator("[data-card-line-one]")).toHaveText("Kitchen board · 22 × 6");
    await expect(meta.locator("[data-card-state-chip]")).toHaveText("Live on Kitchen board");
    await expect(meta.locator("[data-card-state-detail]")).toHaveText("until 8:30 AM");
    await expect(meta.locator("[data-card-draft-chip]")).toHaveText("Draft");
    const cardBox = (await card(page).boundingBox())!;
    for (const chip of ["[data-card-state-chip]", "[data-card-draft-chip]"]) {
      const box = (await meta.locator(chip).boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
    }
    // The other card is not scheduled and has no draft.
    const den = page.locator(`[data-section-item="${denPanel.id}"] [data-card-meta]`);
    await expect(den.locator("[data-card-state-chip]")).toHaveText("Not scheduled");
    await expect(den.locator("[data-card-draft-chip]")).toHaveCount(0);
    await expect(den.locator("[data-card-line-one]")).toHaveText("34 × 14");
  });
}

// #2686 follow-up (FABLE-2686 S3): a list row carries the grid card's chips,
// whole and inside the row, with the ··· at the row's top right.
for (const width of [1440, 390]) {
  test(`at ${width} a list row reads Live on its board and Draft, inside the row`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("fiestaboard_pages_view_mode", "list"));
    await openStates(page, width);
    const row = card(page);
    const chip = row.locator("[data-card-state-chip]");
    await expect(chip).toHaveText("Live on Kitchen board");
    await expect(row.locator("[data-card-draft-chip]")).toHaveText("Draft");
    expect(
      await chip
        .locator("span")
        .last()
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(0);
    const rowBox = (await row.boundingBox())!;
    const actions = (await page
      .locator("[data-page-card-menu]", { has: row })
      .locator("[data-page-card-actions]")
      .boundingBox())!;
    for (const selector of ["[data-card-state-chip]", "[data-card-draft-chip]"]) {
      const box = (await row.locator(selector).boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(actions.x);
      expect(box.y + box.height).toBeLessThanOrEqual(rowBox.y + rowBox.height);
    }
    expect(actions.y - rowBox.y).toBeLessThan(12);
    await expect(page.locator(`[data-section-item="${denPanel.id}"] [data-card-state-chip]`)).toHaveText(
      "Not scheduled",
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}

// F6-4 (Figma 475:78227): deleting a page Show now holds names the board and
// offers the fix; at 390 the buttons stack, the red one on top, 48 px each.
for (const width of [1440, 390]) {
  test(`at ${width} the delete confirm of a held page names the board and offers Stop showing and delete`, async ({
    page,
  }) => {
    await openStates(page, width);
    // After the hub mock, so it answers first: Show now holds Kitchen morning until 9:00 PM.
    await page.route(
      (url) => url.pathname === "/api/schedules/active/page",
      (route) =>
        route.fulfill({
          json: {
            page_id: "evening",
            source: "schedule",
            schedule_enabled: true,
            current_time: "07:41",
            current_day: "friday",
            default_page_id: null,
            temporary_override: {
              active: true,
              page_id: kitchenMorning.id,
              expires_at: "2026-11-20T21:00:00",
              remaining_seconds: 3600,
            },
          },
        }),
    );
    // Held only: no schedule entry uses it. The confirm reads every schedule
    // as it opens and lists what still uses the page instead (B9), so a
    // scheduled page would read "in use", not "showing on".
    await page.route(
      (url) => url.pathname === "/api/v1/schedules",
      (route) => route.fulfill({ json: { schedules: [], total: 0, default_page_id: null, enabled: null } }),
    );
    await page.reload();
    await expect(card(page).locator("[data-card-state-detail]")).toHaveText("until 9:00 PM");
    await card(page).click({ button: "right" });
    const usagesRead = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/schedules");
    await page.getByRole("menuitem", { name: "Delete page…" }).click();
    await usagesRead;
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("It’s showing on Kitchen board until 9:00 PM.");
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    const stop = dialog.getByRole("button", { name: "Stop showing and delete" });
    await expect(cancel).toBeFocused();
    const [cancelBox, stopBox] = [(await cancel.boundingBox())!, (await stop.boundingBox())!];
    if (width === 390) {
      expect(stopBox.y + stopBox.height).toBeLessThanOrEqual(cancelBox.y);
      expect(stopBox.height).toBeGreaterThanOrEqual(48);
      expect(cancelBox.height).toBeGreaterThanOrEqual(48);
    } else {
      expect(Math.abs(stopBox.y - cancelBox.y)).toBeLessThan(2);
      expect(cancelBox.x + cancelBox.width).toBeLessThanOrEqual(stopBox.x);
    }
  });
}

// FABLE-2690 S6: Stop from a held card's right-click menu leaves focus on
// the card's ···, not on the card's DIV.
test("Stop from a held card's menu puts focus on its ···", async ({ page }) => {
  await openStates(page, 1440);
  let held = true;
  await page.route(
    (url) => url.pathname === "/api/schedules/active/page",
    (route) =>
      route.fulfill({
        json: {
          page_id: "evening",
          source: "schedule",
          schedule_enabled: true,
          current_time: "07:41",
          current_day: "friday",
          default_page_id: null,
          temporary_override: held
            ? { active: true, page_id: kitchenMorning.id, expires_at: "2026-11-20T21:00:00", remaining_seconds: 3600 }
            : { active: false },
        },
      }),
  );
  await page.route(
    (url) => url.pathname === "/api/settings/temporary-override",
    (route) => {
      held = false;
      return route.fulfill({ json: { revert_mode: "schedule" } });
    },
  );
  await page.route(
    (url) => /\/api\/v1\/boards\/[^/]+\/restore$/.test(url.pathname),
    (route) => route.fulfill({ json: { status: "ok" } }),
  );
  await page.reload();
  await expect(card(page).locator("[data-card-state-detail]")).toHaveText("until 9:00 PM");
  await card(page).click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Stop showing on / }).click();
  await expect(page.getByText(/^Stopped on /)).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-page-card-actions"))).toBe("");
});

// FABLE-2686 M3: with Live, a detail and Draft on one line, the detail gives
// way first; the state chip's words are never cut.
for (const width of [1440, 1024, 390]) {
  test(`at ${width} a long Live chip with Draft stays whole while the detail gives way (Z-3)`, async ({ page }) => {
    await mockHub(page);
    await page.route(
      (url) => url.pathname === "/api/settings/board",
      (route) =>
        route.fulfill({
          json: {
            boards: [{ ...board, name: "Den TV (Panel) living room" }],
            devices: ["flagship", "panel"],
            board_type: "black",
          },
        }),
    );
    await page.route(
      (url) => url.pathname === "/api/v1/pages",
      (route) =>
        route.request().method() === "GET"
          ? route.fulfill({ json: { pages: [kitchenMorning], total: 1 } })
          : route.fallback(),
    );
    await page.route(
      (url) => url.pathname === "/api/pages/drafts",
      (route) =>
        route.fulfill({
          json: { drafts: [{ page_id: kitchenMorning.id, saved_at: "2026-11-18T09:00:00Z", stale: false }] },
        }),
    );
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/tests/layout/pages-library.html");
    const chip = card(page).locator("[data-card-state-chip]");
    await expect(chip).toContainText("Live on Den TV (Panel) living room");
    await expect(card(page).locator("[data-card-draft-chip]")).toBeVisible();
    const label = chip.locator("span").last();
    const cut = await label.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(cut).toBeLessThanOrEqual(0);
    // FABLE-2686 S1: a detail left a few letters (`unti…`) is hidden instead.
    const detail = card(page).locator("[data-card-state-detail]");
    const shown = await detail.evaluateAll((nodes) =>
      nodes
        .filter((node) => getComputedStyle(node).display !== "none")
        .map((node) => node.getBoundingClientRect().width),
    );
    for (const width of shown) expect(width).toBeGreaterThanOrEqual(56);
  });
}

test("a panel thumbnail is drawn whole with its bezel, 12 px or more inside the card (Z-3)", async ({ page }) => {
  await openStates(page, 1440);
  const slot = page.locator(`[data-section-item="${denPanel.id}"] [data-card-preview]`);
  const bezel = slot.locator('[data-slot="board-display"]').first();
  await expect(bezel).toBeVisible();
  const clip = slot.locator('[data-slot="scaled-board-clip"]');
  // The fit settles over a few frames; then every margin holds, and the kit's
  // own clip does not cut the bezel either (the whole bezel is painted).
  await expect
    .poll(
      async () => {
        const outer = (await slot.boundingBox())!;
        const inner = (await bezel.boundingBox())!;
        const cut = (await clip.boundingBox())!;
        return Math.min(
          inner.x - outer.x,
          outer.x + outer.width - (inner.x + inner.width),
          inner.y - outer.y,
          outer.y + outer.height - (inner.y + inner.height),
          // Painted: 12 or more once the bezel sits inside the clip.
          inner.x - cut.x + 12,
          cut.x + cut.width + 0.5 - (inner.x + inner.width) + 12,
        );
      },
      { timeout: 3000 },
    )
    .toBeGreaterThanOrEqual(12);
});

// FABLE-2686 S4: every thumbnail sits centred in its slot, not high.
test("thumbnails are centred vertically in the slot (Z-3)", async ({ page }) => {
  await openStates(page, 1440);
  for (const id of [kitchenMorning.id, denPanel.id]) {
    const slot = page.locator(`[data-section-item="${id}"] [data-card-preview]`);
    const bezel = slot.locator('[data-slot="board-display"]').first();
    await expect(bezel).toBeVisible();
    await expect
      .poll(
        async () => {
          const outer = (await slot.boundingBox())!;
          const inner = (await bezel.boundingBox())!;
          return Math.abs(inner.y - outer.y - (outer.y + outer.height - (inner.y + inner.height)));
        },
        { timeout: 3000 },
      )
      .toBeLessThanOrEqual(2);
  }
});

test.describe("on a coarse pointer", () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const [width, min] of [
    [900, 44],
    [390, 48],
  ] as const) {
    test(`at ${width} every card-menu row is ${min} px or taller (Z-3)`, async ({ page }) => {
      await openStates(page, width);
      await page.getByRole("button", { name: "Actions for Kitchen morning" }).click();
      const items = page.getByRole("menuitem");
      await expect(items.first()).toBeVisible();
      const heights = await items.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height));
      expect(heights.length).toBeGreaterThan(3);
      for (const height of heights) expect(height).toBeGreaterThanOrEqual(min);
    });
  }
});
