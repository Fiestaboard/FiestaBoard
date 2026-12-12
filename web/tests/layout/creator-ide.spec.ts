import { mkdir } from "node:fs/promises";
import path from "node:path";

import { expect, test } from "@playwright/test";
import { checkA11y, injectAxe } from "axe-playwright";

import { mockHub } from "./creator-ide-hub";

// Web 2.11 Creator IDE (Figma 04d 4.3 `184:159319`). Desktop (>= 1024 px):
// Explorer, five Inspector tabs, Problems | Warnings | Sent docked console,
// week timeline. Below 1024 px: Problems is the sixth tab (Jev
// desktop_console_two_option). Every hub response is mocked here.

for (const theme of ["light", "dark"] as const) {
  for (const width of [390, 900, 1440]) {
    test.describe(`${width}px in ${theme}`, () => {
      test("Creator IDE regions follow the 04d breakpoints and pass axe", async ({ page }, testInfo) => {
        page.on("pageerror", (error) => console.error("Creator IDE fixture page error:", error.message));
        const shots = process.env.CREATOR_IDE_SHOTS || testInfo.outputPath("creator-ide-shots");
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ reducedMotion: "reduce" });
        await mockHub(page);
        await page.goto(`/tests/layout/creator-ide.html?theme=${theme}`);
        await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");
        const ide = page.locator('[data-slot="creator-ide"]');
        await expect(ide).toBeVisible();
        const desktop = width >= 1024;
        await expect(ide).toHaveAttribute("data-layout", desktop ? "desktop" : "compact");

        const inspector = page.getByRole("tablist", { name: "Inspector" });
        await expect(inspector.getByRole("tab")).toHaveCount(desktop ? 5 : 6);
        await expect(page.getByText(/Showing on Kitchen board now · until 8:30/)).toBeVisible();
        // Live: the header offers Save draft beside Save & update board (04d decision 4);
        // on a phone the primary is alone and Save draft is a row in More (DD-W166).
        if (width < 640) await expect(page.getByRole("button", { name: "Save draft" })).toHaveCount(0);
        else await expect(page.getByRole("button", { name: "Save draft" })).toBeVisible();
        await expect(page.getByRole("button", { name: "Save & update board" })).toBeVisible();
        // The page name keeps usable room beside the header actions, and they stay on screen
        // (on a phone the freed Save draft width goes to it, DD-W166: 124 px on the
        // bug-bash instance at 390; this fixture's fonts draw the primary wider, 109).
        const nameBox = await page.locator('[data-slot="page-editor-name"]').boundingBox();
        expect(nameBox!.width).toBeGreaterThanOrEqual(width < 640 ? 100 : 200);
        const publishBox = await page.getByRole("button", { name: "Save & update board" }).boundingBox();
        expect(publishBox!.x + publishBox!.width).toBeLessThanOrEqual(width);

        if (desktop) {
          // A Flagship page opens with the Explorer closed (D2); it opens on request.
          await expect(page.getByRole("navigation", { name: "Explorer" })).toHaveCount(0);
          await page.getByRole("button", { name: "Explorer", exact: true, pressed: false }).click();
          await expect(page.getByRole("navigation", { name: "Explorer" })).toBeVisible();
          const console = page.getByRole("region", { name: "Console" });
          // Z-1: line 3 fits today (8 of 22) and can only grow, so it is a warning, not a
          // problem: the Console opens collapsed on its summary and lists it under Warnings.
          await console.getByRole("button", { name: /^No problems · 1 warning/ }).click();
          await expect(console.getByRole("tab", { name: "Problems 0" })).toBeVisible();
          await console.getByRole("tab", { name: "Warnings 1" }).click();
          await expect(console.getByText("Fits now · can grow · Line 3")).toBeVisible();
          // X-13: no Timeline card until the kit's WeekStrip; the status line carries the week.
          await expect(page.locator('[data-slot="ide-timeline"]')).toHaveCount(0);
        } else {
          await expect(page.getByRole("navigation", { name: "Explorer" })).toHaveCount(0);
          await expect(page.getByRole("region", { name: "Console" })).toHaveCount(0);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

        await page.evaluate(() => document.fonts.ready);
        await injectAxe(page);
        await checkA11y(page, '[data-slot="creator-ide"]');
        await mkdir(shots, { recursive: true });
        await ide.scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(shots, `impl-${width}-${theme}.png`), fullPage: true });

        // History: versions with Compare / Restore (RevisionRow), and the diff.
        await inspector.getByRole("tab", { name: "History" }).click();
        await expect(page.locator('[data-slot="ide-history"]')).toBeVisible();
        await page
          .getByRole("button", { name: /Compare/ })
          // Y-13: the live version has no Compare without a draft; the older one does.
          .first()
          .click();
        await expect(page.getByRole("group", { name: "Version comparison" })).toBeVisible();
        await checkA11y(page, '[data-slot="creator-ide"]');
        await page.screenshot({ path: path.join(shots, `impl-${width}-${theme}-history.png`), fullPage: true });

        // Shows on: the hub's Now beside the schedule entry.
        await inspector.getByRole("tab", { name: "Shows on" }).click();
        await expect(page.locator('[data-slot="ide-shows-on"]').getByText("Now", { exact: true })).toBeVisible();
        await checkA11y(page, '[data-slot="creator-ide"]');
        await page.screenshot({ path: path.join(shots, `impl-${width}-${theme}-shows-on.png`), fullPage: true });

        if (!desktop) {
          await inspector.getByRole("tab", { name: /Problems/ }).click();
          await expect(page.getByText("Fits now · can grow · Line 3")).toBeVisible();
          await checkA11y(page, '[data-slot="creator-ide"]');
        }
      });
    });
  }
}
