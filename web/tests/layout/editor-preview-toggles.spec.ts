import { expect, type Page, test } from "@playwright/test";

import { mockHub } from "./creator-ide-hub";

// Z-4 (FABLE-WALK-5, Figma 463:75965): Live, Sample, Missing, Fit and Actual
// size all draw in the same preview box, with one reserved caption line under
// the board that says which data and how to read it. Switching any of them
// moves nothing below the preview: the Console and the Inspector keep their rects.

async function open(page: Page, width: number, deviceType?: "panel") {
  await mockHub(page, deviceType ? { deviceType } : {});
  await page.setViewportSize({ width, height: width >= 1440 ? 900 : 768 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");
  await expect(page.getByRole("tablist", { name: "Inspector" })).toBeVisible();
  await settled(page);
}

/** The rects of what sits under and beside the preview. */
const rects = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(
      ["#ide-console", "#ide-inspector", '[data-slot="preview-status"]', '[data-slot="page-editor-template-card"]'].map(
        (selector) => {
          const r = document.querySelector(selector)?.getBoundingClientRect();
          return [selector, r ? [r.x, r.y, r.width, r.height].map(Math.round).join(",") : "-"];
        },
      ),
    ),
  );

/** The editor holds still for 400 ms: the late Console and Inspector have arrived. */
async function settled(page: Page) {
  let previous = JSON.stringify(await rects(page));
  await expect
    .poll(
      async () => {
        await page.waitForTimeout(400);
        const now = JSON.stringify(await rects(page));
        const still = now === previous;
        previous = now;
        return still;
      },
      { timeout: 10_000, intervals: [0] },
    )
    .toBe(true);
}

const caption = (page: Page) => page.locator('#page-editor-preview [data-slot="preview-caption"]');

for (const width of [1440, 1024]) {
  test(`${width}px: Live, Sample and Missing move nothing, and the caption line says which (Z-4)`, async ({ page }) => {
    await open(page, width);
    // The Console settles from its quiet line once the first check answers.
    await page.waitForTimeout(2500);
    await settled(page);
    const before = await rects(page);
    await expect(caption(page)).toContainText("Live data");
    const source = page.getByRole("radiogroup", { name: /data/i }).or(page.getByRole("group", { name: /data/i }));
    for (const [mode, words] of [
      ["Sample", "Sample data"],
      ["Missing", "Missing data"],
      ["Live", "Live data"],
    ] as const) {
      await source
        .first()
        .getByRole("radio", { name: mode })
        .or(source.first().getByRole("button", { name: mode }))
        .first()
        .click();
      await expect(caption(page)).toContainText(words);
      await settled(page);
      expect(await rects(page), `after ${mode}`).toEqual(before);
    }
  });

  test(`${width}px: Fit and Actual size on a 34 × 14 panel move nothing, columns said once (Z-4)`, async ({ page }) => {
    await open(page, width, "panel");
    // The Console settles from its quiet line once the first check answers.
    await page.waitForTimeout(2500);
    await settled(page);
    const before = await rects(page);
    await page.keyboard.press("Escape");
    await page.getByTestId("preview-view-menu").click();
    await page.getByRole("menuitemradio", { name: /Actual size/ }).click();
    await expect(caption(page)).toContainText(/columns 1–\d+ of 34/i);
    await settled(page);
    expect(await rects(page), "after Actual size").toEqual(before);
    // "Columns 1–28 of 34" was printed twice: once is enough.
    // Printed: drawn on screen, not a screen reader's live region.
    const said = await page.locator("#page-editor-preview").evaluate((root) => {
      let count = 0;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const el = walker.currentNode.parentElement!;
        if (!/of 34/.test(walker.currentNode.textContent ?? "")) continue;
        if (el.closest(".sr-only") || !el.checkVisibility()) continue;
        count += 1;
      }
      return count;
    });
    expect(said).toBe(1);
    await page.getByTestId("preview-view-menu").click();
    await page.getByRole("menuitemradio", { name: /^Fit/ }).click();
    await settled(page);
    expect(await rects(page), "after Fit").toEqual(before);
  });
}
