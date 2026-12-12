import { expect, type Page, test } from "@playwright/test";

import { kitchenMorning, mockHub } from "./creator-ide-hub";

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
  ).toEqual(["Open", "Show now…", "Add to Schedule", "Duplicate", "Rename…", "Export…", "Delete…"]);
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
