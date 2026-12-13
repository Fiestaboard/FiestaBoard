import { expect, type Page, test } from "@playwright/test";

import { mockHub } from "./creator-ide-hub";

// Z-4 (FABLE-WALK-5, Figma 463:75965): Live, Sample, Missing, Fit and Actual
// size all draw in the same preview box, with one reserved caption line under
// the board that says which data and how to read it. Switching any of them
// moves nothing below the preview: the Console and the Inspector keep their rects.

async function open(page: Page, width: number, deviceType?: "panel", template?: string[], loadTimeout = 5_000) {
  await mockHub(page, { ...(deviceType && { deviceType }), ...(template && { template }) });
  // The hub measures the given template: its long lines are cut at 34 columns.
  if (template)
    await page.route(
      (url) => url.pathname === "/api/templates/validate",
      (route) =>
        route.fulfill({
          json: {
            valid: false,
            rows: 14,
            cols: 34,
            errors: template.flatMap((line, i) =>
              line.length > 34
                ? [{ line: i + 1, column: 34, code: "line_too_long", message: "Too long", max_length: line.length }]
                : [],
            ),
          },
        }),
    );
  await page.setViewportSize({ width, height: width >= 1440 ? 900 : width >= 1024 ? 768 : 1100 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning", {
    timeout: loadTimeout,
  });
  await expect(page.getByRole("tablist", { name: "Inspector" })).toBeVisible({ timeout: loadTimeout });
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

/** Below 1024 the data sources are in the dock's ⋯ More (UX-10-2). */
/** F6-6 (473:78197): in the header from 1280, in View's "Preview data" under it. */
async function pickSource(page: Page, width: number, mode: "Live" | "Sample" | "Missing") {
  if (width >= 1280) {
    await page.getByRole("radiogroup", { name: "Preview data" }).getByRole("radio", { name: mode }).click();
    return;
  }
  await page.getByTestId("preview-view-menu").click();
  await page
    .getByRole("menu")
    .getByRole("menuitemradio", { name: new RegExp(`^${mode}`) })
    .click();
}

/** The View menu from 1024, the Fit | Actual size pills under it. */
async function pickZoom(page: Page, width: number, zoom: "Fit" | "Actual size", cropped = false) {
  if (width >= 1024) {
    await page.getByTestId("preview-view-menu").click();
    await page.getByRole("menuitemradio", { name: zoom === "Fit" ? /^Fit/ : /Actual size/ }).click();
    // F8-4 (505:81849): the caption names an axis only where Actual size cuts it;
    // the largest tiles cut the board from 1024 up (at 1440 Den TV's Actual size is
    // its Fit and says nothing about size; Tile lg cuts its rows there, not its columns).
    if (cropped && zoom === "Actual size") {
      await page.getByTestId("preview-view-menu").click();
      await page.getByRole("menuitemradio", { name: "Tile lg" }).click();
    }
  } else {
    await page.locator('[data-slot="board-preview-mode-toggle"]').getByRole("button", { name: zoom }).click();
  }
}

/** F8-4 (505:81849): Actual size names the axis it cuts: the columns, the rows, or both. */
const CUT_AXIS = /columns 1–\d+ of 34|rows 1–\d+ of 14/;

// A 34 × 14 panel whose bottom line is cut: the badge hangs under the board.
const CUT_LAST = [...Array.from({ length: 13 }, () => ""), "A REALLY LONG LINE AT THE BOTTOM THAT RUNS PAST THE EDGE"];

const overlaps = (a: DOMRect | null, b: DOMRect | null) =>
  !!a && !!b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

for (const width of [1440, 1024, 900]) {
  test(`${width}px: Live, Sample and Missing move nothing, and the caption line says which (Z-4)`, async ({ page }) => {
    await open(page, width);
    // The Console settles from its quiet line once the first check answers.
    await page.waitForTimeout(2500);
    await settled(page);
    const before = await rects(page);
    await expect(caption(page)).toContainText("Live data");
    for (const [mode, words] of [
      ["Sample", "Sample data"],
      ["Missing", "Missing data"],
      ["Live", "Live data"],
    ] as const) {
      await pickSource(page, width, mode);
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
    await pickZoom(page, width, "Actual size", true);
    await expect(caption(page)).toContainText(CUT_AXIS);
    await settled(page);
    expect(await rects(page), "after Actual size").toEqual(before);
    // "Columns 1–28 of 34" was printed twice: once is enough.
    // Printed: drawn on screen, not a screen reader's live region.
    const said = await page.locator("#page-editor-preview").evaluate((root) => {
      let count = 0;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const el = walker.currentNode.parentElement!;
        if (!/of 34|of 14/.test(walker.currentNode.textContent ?? "")) continue;
        if (el.closest(".sr-only") || !el.checkVisibility()) continue;
        count += 1;
      }
      return count;
    });
    expect(said).toBe(1);
    await pickZoom(page, width, "Fit");
    await settled(page);
    expect(await rects(page), "after Fit").toEqual(before);
  });

  // Review of #2688 M3: the "+51 cut off" badge hangs 9 px under the board; the
  // box keeps room for it, so it never lies on the caption or is clipped.
  test(`${width}px: the cut-off badge stays in the board box, off the caption, at Fit and Actual size`, async ({
    page,
  }) => {
    await open(page, width, "panel", CUT_LAST);
    for (const zoom of ["Fit", "Actual size"] as const) {
      await pickZoom(page, width, zoom);
      const badge = page.getByTestId("preview-cut-marker").locator("span").first();
      await expect(badge).toBeVisible();
      await settled(page);
      const [badgeBox, captionBox, box] = await Promise.all([
        badge.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect),
        caption(page).evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect),
        page
          .locator('[data-slot="preview-board-box"]')
          .evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect),
      ]);
      expect(overlaps(badgeBox, captionBox), `${zoom}: badge on the caption`).toBe(false);
      // The caption starts under the badge, whatever its words' width.
      expect(badgeBox.y + badgeBox.height, `${zoom}: caption under the badge`).toBeLessThanOrEqual(captionBox.y + 0.5);
      expect(badgeBox.y + badgeBox.height, `${zoom}: badge inside the box`).toBeLessThanOrEqual(
        box.y + box.height + 0.5,
      );
    }
  });

  // Review of #2688 M5: under 480 px of preview the caption is two lines, 34 px in
  // every mode: the data, then the zoom note. Nothing is cut; the title holds both.
  test(`${width}px: the caption keeps every word, on two lines when the preview is narrow`, async ({ page }) => {
    await open(page, width, "panel");
    await pickZoom(page, width, "Actual size", true);
    await expect(caption(page)).toContainText(CUT_AXIS);
    const report = await caption(page).evaluate((el) => {
      const preview = el.closest<HTMLElement>("#page-editor-preview")!;
      const narrow = preview.getBoundingClientRect().width < 480;
      const lines = [...el.querySelectorAll<HTMLElement>("[data-caption-line]")];
      return {
        narrow,
        height: Math.round(el.getBoundingClientRect().height),
        cut: lines.filter((line) => line.scrollWidth > line.clientWidth + 1).map((line) => line.textContent),
        titleHasZoom: /columns 1–\d+ of 34|rows 1–\d+ of 14/.test(el.getAttribute("title") ?? ""),
      };
    });
    expect(report.cut).toEqual([]);
    expect(report.titleHasZoom).toBe(true);
    expect(report.height).toBe(report.narrow ? 34 : 18);
  });

  // Review of #2688 M4: at Actual size the map is the map, 110 × 50, not a card of text over the board.
  test(`${width}px: the Actual-size map is 110 × 50 and nothing else`, async ({ page }) => {
    await open(page, width, "panel");
    await pickZoom(page, width, "Actual size");
    if (width >= 1024) {
      // The largest tiles crop the board, so there is something to pan.
      await page.getByTestId("preview-view-menu").click();
      await page.getByRole("menuitemradio", { name: "Tile lg" }).click();
      await expect(caption(page)).toContainText(CUT_AXIS);
    }
    const map = page.locator('[data-slot="preview-minimap-overlay"] [data-slot="board-minimap"]');
    // Columns cut (the caption names them), there is a map to measure. F8-4
    // (505:81849): an axis that fits is not named; no map under 1024; at 1440
    // Tile lg cuts only rows (the caption said "columns 1–34" from a stale measure).
    await expect(caption(page)).toContainText(CUT_AXIS);
    // The tile size eases in: read the caption once it holds still.
    let words = "";
    await expect
      .poll(
        async () => {
          const now = (await caption(page).textContent()) ?? "";
          const still = now === words;
          words = now;
          return still;
        },
        { intervals: [400] },
      )
      .toBe(true);
    const columns = words.match(/columns 1–(\d+) of 34/);
    if (!columns || width < 1024) return;
    await expect(map).toBeVisible();
    // 110 wide; a 34 × 14 board at that width, with the map's own 8 px frame, is 61 tall.
    await expect.poll(async () => (await map.boundingBox())!.height, { message: "map height" }).toBeLessThanOrEqual(64);
    expect((await map.boundingBox())!.width).toBeLessThanOrEqual(112);
    // Drawn words only: the caption says the title, the range and the hint.
    expect(await map.evaluate((el) => (el as HTMLElement).innerText)).not.toMatch(/Drag|Overview|Cols/i);
  });

  // Re-review of #2688: the caption's Details is a 39 × 16 word; its hit area is
  // at least 24 px tall (44 on a coarse pointer) without growing the caption.
  test(`${width}px: Details takes a press 10 px above and below its word`, async ({ page }) => {
    await open(page, width);
    await pickSource(page, width, "Missing");
    const details = caption(page).getByRole("button", { name: "Details" });
    await expect(details).toBeVisible();
    const box = (await details.boundingBox())!;
    const hits = await page.evaluate(
      ({ x, y }) =>
        [y - 10, y + 10].map(
          (at) => !!document.elementFromPoint(x, at)?.closest('[data-slot="preview-caption"] button'),
        ),
      { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    );
    expect(hits).toEqual([true, true]);
  });
}

// PreviewCutMarkers (#2582) on a slow runner: Fit's scale lands after the first
// measure, which saw the cut tile at full size past the edge and drew nothing
// (UI Layout 2/4 on #2699). At Actual size the cut column is past the edge, so
// the badge sits at that edge pointing to it, never on other tiles.
test("1024px at CPU ×4: the badge marks the cut tile at Fit and points to it from the edge at Actual size", async ({
  page,
}) => {
  test.slow();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  // A slow runner at x4 loads the editor in more than open()'s usual 5 s.
  await open(page, 1024, "panel", CUT_LAST, 30_000);
  const marker = page.getByTestId("preview-cut-marker");
  const tile = page.locator('#page-editor-preview [data-row="13"][data-col="33"]');
  const scroller = page.locator('#page-editor-preview [data-slot="board-viewport-scroller"]');
  const rect = (locator: typeof marker) => locator.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);

  await pickZoom(page, 1024, "Fit");
  await expect(marker).toHaveCount(1, { timeout: 10_000 });
  await expect(marker).not.toHaveAttribute("data-clamped", /.+/);
  await expect(marker.locator("span").first()).toBeVisible();
  await settled(page);
  expect(overlaps(await rect(marker), await rect(tile)), "Fit: the outline is on the cut tile").toBe(true);

  await pickZoom(page, 1024, "Actual size");
  await expect(marker).toHaveAttribute("data-clamped", "right", { timeout: 10_000 });
  await settled(page);
  const badge = marker.locator("span").first();
  await expect(badge).toHaveText("+22 cut off →");
  const [badgeBox, viewBox] = await Promise.all([rect(badge), rect(scroller)]);
  expect(badgeBox.x + badgeBox.width, "Actual size: the badge ends at the board's visible edge").toBeLessThanOrEqual(
    viewBox.x + viewBox.width + 0.5,
  );
  expect(badgeBox.x + badgeBox.width).toBeGreaterThan(viewBox.x + viewBox.width - 12);
});
