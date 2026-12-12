import { expect, test } from "@playwright/test";

import { kitchenMorning, mockHub } from "./creator-ide-hub";

// Editor UX W4-A (FABLE-2660 should-fix): the soft-wrap glyph ↪ marks a row
// that wraps on screen only. On a row that fits the board it says so, in a
// tooltip and to a screen reader; a row longer than the board says that
// instead, so the glyph never reads as "too long" on a row that fits.

// Two value chips: 21 of 22 columns on the board, wider than the card on screen.
const FITS = "{{weather.temperature}} {{weather.condition}}";
const LONG = "LUNCH AT NOON TODAY FOR EVERYONE IN THE OFFICE"; // 46 of 22 columns

test("the wrap glyph says whether the row fits the board", async ({ page }) => {
  await mockHub(page, { notScheduled: true });
  await page.route(
    (url) => url.pathname === `/api/v1/pages/${kitchenMorning.id}`,
    (route) =>
      route.fulfill({
        json: {
          ...kitchenMorning,
          template: [FITS, LONG, "", "", "", ""],
          line_metadata: Array.from({ length: 6 }, () => ({ alignment: "left", wrap: false })),
        },
      }),
  );
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.locator(".ProseMirror .react-renderer")).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath("glyphs.png") });

  const glyphs = page.getByTestId("template-row-wraps");
  await expect(glyphs).toHaveCount(2);
  const fits = "Wraps on screen only. Fits the board's 22 columns.";
  const long = "Wraps on screen. Longer than the board's 22 columns.";
  await expect(glyphs.nth(0)).toHaveAttribute("title", fits);
  await expect(glyphs.nth(1)).toHaveAttribute("title", long);
  // The same words for a screen reader, not a bare arrow.
  await expect(page.getByRole("img", { name: fits })).toHaveCount(1);
  await expect(page.getByRole("img", { name: long })).toHaveCount(1);
});
