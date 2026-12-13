import { expect, type Page, test } from "@playwright/test";

import { mockHub } from "./creator-ide-hub";

// FABLE-WALK-8 F8-3 and F8-4 (W10-B): the board's red "+N cut off" badge says
// what the overflow card says, when the card says it, and stays readable.

/** A 34 × 14 panel whose hub calls every line over 34 columns too long. */
async function openPanel(page: Page, template: string[], width: number, holdRenderMs = 0) {
  await mockHub(page, { deviceType: "panel", template });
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
  if (holdRenderMs > 0)
    await page.route(/\/api\/templates\/render(\/live)?(\?|$)/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, holdRenderMs));
      await route.fallback();
    });
  await page.setViewportSize({ width, height: width >= 1440 ? 900 : 768 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
}

/** Cut on row 3: at Tile lg the pane shows rows 1–4, so its badge hangs where the map floats. */
const LINE_3_CUT = ["", "", "THIS LINE IS FAR TOO LONG FOR THE BOARD AND WILL BE CUT OFF 1234567890"];

const LINE_8_CUT = [
  ...Array.from({ length: 7 }, () => ""),
  "THIS LINE IS FAR TOO LONG FOR THE BOARD AND WILL BE CUT OFF 1234567890",
];

// F8-3: on a slow render the card said "Checking line 8…" while the board
// already drew a red "+36 cut off" that the render then changed.
// PreviewCutMarkers takes `measuring` (W10-B); page-builder.tsx (W10-A's file)
// passes it `measuring={overflowMeasuring}`, the card's own flag. Until that
// line lands this runs red (128 frames with both at 1024), so it is fixme here.
for (const width of [1440, 1024]) {
  test.fixme(`${width}px: with the render held, no cut badge is on the board while the card is checking (F8-3)`, async ({
    page,
  }) => {
    // Held under the card's 3 s wait, so the card checks for the whole hold.
    await openPanel(page, LINE_8_CUT, width, 2_200);
    const frames = await page.evaluate(
      () =>
        new Promise<{ checking: number; both: number; marker: number }>((resolve) => {
          const seen = { checking: 0, both: 0, marker: 0 };
          const start = performance.now();
          const frame = () => {
            const checking = !!document.querySelector('[data-slot="line-overflow-checking"]');
            const marker = !!document.querySelector('[data-testid="preview-cut-marker"]');
            if (checking) seen.checking += 1;
            if (marker) seen.marker += 1;
            if (checking && marker) seen.both += 1;
            if (performance.now() - start < 6_000) requestAnimationFrame(frame);
            else resolve(seen);
          };
          requestAnimationFrame(frame);
        }),
    );
    expect(frames.checking, "the card did check (else this proves nothing)").toBeGreaterThan(0);
    expect(frames.both, "frames with a cut badge on the board while the card says Checking").toBe(0);
    // Once the render has measured, the badge comes, with the card's count.
    await expect(page.locator('[data-slot="line-overflow-checking"]')).toHaveCount(0);
    await expect(page.getByTestId("preview-cut-marker")).toHaveCount(1);
  });
}

// F8-4: at 1024 Actual size the map floats in the board's lower-right corner,
// on the very row and edge where a cut row's badge points to its cut. The map
// moving to the top-right for a lower-half cut row is W10-A's (page-builder).
test("1024px Actual size: the cut badge is never under the map (F8-4)", async ({ page }) => {
  await openPanel(page, LINE_3_CUT, 1024);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning", { timeout: 10_000 });
  await page.getByTestId("preview-view-menu").click();
  await page.getByRole("menuitemradio", { name: /Actual size/ }).click();
  // The largest tiles crop the board, as a new Den TV page did in the walk (columns 1–23 of 34).
  await page.getByTestId("preview-view-menu").click();
  await page.getByRole("menuitemradio", { name: "Tile lg" }).click();
  await expect(page.locator('#page-editor-preview [data-slot="preview-caption"]')).toContainText(
    /columns 1–([1-9]|[12]\d|3[0-3]) of 34/,
  );
  const marker = page.getByTestId("preview-cut-marker");
  await expect(marker).toHaveAttribute("data-clamped", "right", { timeout: 10_000 });
  const map = page.locator('[data-slot="preview-minimap-overlay"] [data-slot="board-minimap-surface"]');
  await expect(map).toBeVisible();
  const badge = marker.locator("span").first();
  await expect(badge).toHaveText("+36 cut off →");
  const rect = (locator: typeof map) => locator.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
  await page.waitForTimeout(500);
  // 07c 505:81849: the badge stays pinned to the pane edge on its row…
  const [badgeBox, scroller] = await Promise.all([
    rect(badge),
    rect(page.locator('#page-editor-preview [data-slot="board-viewport-scroller"]')),
  ]);
  expect(badgeBox.x + badgeBox.width).toBeLessThanOrEqual(scroller.x + scroller.width + 0.5);
  expect(badgeBox.x + badgeBox.width).toBeGreaterThan(scroller.x + scroller.width - 12);
  // …and is on the layer above the map: its centre hits the badge. (Markers
  // take no pointer, so the probe lets the badge take one; it changes no layer.)
  const hit = await badge.evaluate((el) => {
    const r = el.getBoundingClientRect();
    (el as HTMLElement).style.pointerEvents = "auto";
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return el.contains(top) ? "badge" : (top?.closest("[data-slot]")?.getAttribute("data-slot") ?? top?.tagName);
  });
  expect(hit, "what the badge's centre hits").toBe("badge");
});
