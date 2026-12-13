import { expect, test } from "@playwright/test";

import { mockHub } from "./creator-ide-hub";

// The Console drew its problem list about 0.6 s after every load (38 → 104 px,
// 14 px right and down), then folded back to its one line 0.4 s later: the hub's
// check reported a too-long line before the editor's cards had said it fits
// today and can grow (a warning, not a problem). The Console now draws its
// settled state from the first paint.
for (const width of [1440, 1024]) {
  test(`${width}px: the Console's rect never changes in the 1.5 s after the editor loads`, async ({ page }) => {
    await mockHub(page);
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
  });
}
