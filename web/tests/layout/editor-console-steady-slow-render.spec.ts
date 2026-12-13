import { expect, test } from "@playwright/test";

import { mockHub } from "./creator-ide-hub";

// The Console moved 40 px about a second after load on a slow runner: until
// the render measured line 3, its card was the hub's red "cut" card (116 px);
// the render then made it "Fits now · can grow" (156 px). A card that is still
// checking holds the slot at the final card's height, so nothing below moves.
for (const width of [1440, 1024]) {
  test(`${width}px: with a slow render the Console's rect never changes in the 1.5 s after load`, async ({ page }) => {
    await mockHub(page);
    await page.route(/\/api\/templates\/render(\/live)?(\?|$)/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 900));
      await route.fallback();
    });
    await page.setViewportSize({ width, height: width >= 1440 ? 900 : 768 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
    await page.locator("#ide-console").waitFor();
    const rects = await page.evaluate(
      () =>
        new Promise<string[]>((resolve) => {
          const seen: string[] = [];
          const start = performance.now();
          const frame = () => {
            const r = document.querySelector("#ide-console")?.getBoundingClientRect();
            const key = r ? [r.x, r.y, r.width, r.height].map(Math.round).join(",") : "-";
            if (seen.at(-1) !== key) seen.push(key);
            if (performance.now() - start < 1500) requestAnimationFrame(frame);
            else resolve(seen);
          };
          requestAnimationFrame(frame);
        }),
    );
    expect(rects, "every distinct Console rect").toHaveLength(1);
    // The render did land in that time: the card is the final one, not still checking.
    await expect(page.locator('[data-slot="line-overflow-checking"]')).toHaveCount(0);
    await expect(page.locator('[data-slot="line-overflow-grow"]')).toHaveCount(1);
  });
}
