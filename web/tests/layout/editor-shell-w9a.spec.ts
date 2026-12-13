import { expect, type Page, test } from "@playwright/test";

import { mockHub } from "./creator-ide-hub";

// FABLE-WALK-7 pack W9-A (Figma 07c steps 36–38).
// F7-2 (483:79151): a restored new page says so in the state line, with
//   "Start fresh"; no banner row, so nothing moves.
// F7-3 (481:79121): the line count lives in the card's last row; at 1280 one
//   test decides both view switches.
// F7-5 (482:79136): under 1024 the preview header is the board's name and size,
//   and the size pills show only where Actual size changes anything.

const KEY = "fiestaboard-page-draft-new";
const heightFor = (width: number) => (width >= 1440 ? 900 : width >= 1024 ? 768 : width >= 768 ? 1100 : 844);

async function openNew(page: Page, width: number, kept: string | null) {
  await mockHub(page, { noProblems: true });
  await page.addInitScript(
    ([key, line]) => {
      if (sessionStorage.getItem("w9a-seeded")) return;
      sessionStorage.setItem("w9a-seeded", "1");
      localStorage.removeItem(key as string);
      if (line === null) return;
      localStorage.setItem(
        key as string,
        JSON.stringify({
          name: "",
          templateLines: ["", "", "", line, "", ""],
          lineAlignments: Array.from({ length: 6 }, () => "left"),
          lineWrapEnabled: Array.from({ length: 6 }, () => false),
          timestamp: Date.now(),
        }),
      );
    },
    [KEY, kept],
  );
  await page.setViewportSize({ width, height: heightFor(width) });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/new" })}`);
  await expect(page.locator(".ProseMirror").first()).toBeVisible();
}

const stateLine = (page: Page) => page.getByTestId("page-editor-save-state").locator("visible=true");
/** The line as drawn: the desktop meta line, or the phone's state row (its hidden fallback words left out). */
const drawnLine = (page: Page, width: number) =>
  (width >= 1024 ? page.getByTestId("page-editor-meta") : stateLine(page)).evaluate((el) =>
    (el as HTMLElement).innerText.replace(/\s+/g, " ").trim(),
  );
const cardTop = async (page: Page) => (await page.locator('[data-slot="template-card"]').first().boundingBox())!.y;

for (const width of [1440, 390]) {
  test(`${width}px: a restored new page's card sits where a fresh one's does (F7-2)`, async ({ page, browser }) => {
    const fresh = await browser.newPage();
    await openNew(fresh, width, null);
    await expect(stateLine(fresh)).toHaveText("Unsaved");
    const freshTop = await cardTop(fresh);
    await fresh.close();

    await openNew(page, width, "SECOND TRY");
    await expect(page.locator(".ProseMirror").first()).toContainText("SECOND TRY");
    await expect.poll(() => drawnLine(page, width)).toMatch(/Restored what you were typing · Start fresh$/);
    await expect(page.getByText(/It isn.t saved yet/)).toHaveCount(0);
    expect(await cardTop(page)).toBe(freshTop);
  });
}

test("390px: the notice and Start fresh fit the phone's state line on one line (F7-2)", async ({ page }) => {
  await openNew(page, 390, "SECOND TRY");
  const line = stateLine(page);
  await expect.poll(() => drawnLine(page, 390)).toBe("Restored what you were typing · Start fresh");
  const fits = await line.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return el.scrollWidth <= el.clientWidth && box.height <= 20 && box.right <= innerWidth;
  });
  expect(fits).toBe(true);
  const button = page.getByRole("button", { name: "Start fresh" });
  await expect(button).toBeVisible();
});

test("1440px: the meta reads size, board, then the notice (F7-2, F7-4)", async ({ page }) => {
  await openNew(page, 1440, "SECOND TRY");
  await expect
    .poll(() => drawnLine(page, 1440))
    .toBe("Flagship 22 × 6 · Kitchen board · Restored what you were typing · Start fresh");
});

test("1440px: Start fresh empties the template in one undo step, with no confirm (F7-2)", async ({ page }) => {
  await openNew(page, 1440, "SECOND TRY");
  page.on("dialog", (dialog) => {
    throw new Error(`unexpected dialog: ${dialog.message()}`);
  });
  await page.getByRole("button", { name: "Start fresh" }).click();
  await expect(stateLine(page)).toHaveText("Unsaved");
  await expect(page.getByTestId("template-line-count")).toHaveText(/^0 \/ 6 lines/);
  await expect(page.locator(".ProseMirror").first()).not.toContainText("SECOND TRY");
  // FABLE-2698 M1: dropped once the empty page is kept, not in the click.
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), KEY)).toBeNull();
  // The caret is on line 1, so ⌘Z is the template's.
  await expect(page.getByTestId("template-caret")).toHaveText("Ln 1, Col 1");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".ProseMirror").first()).toContainText("SECOND TRY");
  await expect(page.getByTestId("template-line-count")).toHaveText(/^4 \/ 6 lines/);
  await expect(stateLine(page)).toHaveText("Unsaved");
});

// F7-3
async function openSaved(page: Page, width: number, panel = false) {
  await mockHub(page, panel ? { deviceType: "panel", panelBoard: true } : {});
  await page.addInitScript(() => localStorage.removeItem("fiestaboard.templateEditor.chipsShow"));
  await page.setViewportSize({ width, height: heightFor(width) });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");
  await expect(page.getByRole("textbox", { name: "Template editor" })).toBeVisible();
}

const preview = (page: Page) => page.locator("#page-editor-preview");
const templateHeader = (page: Page) => page.locator('[data-slot="page-editor-template-title"]');

async function homes(page: Page) {
  const chips = await templateHeader(page).getByRole("group", { name: "Chips show" }).locator("visible=true").count();
  const data = await preview(page).getByRole("radiogroup", { name: "Preview data" }).locator("visible=true").count();
  return { chips: chips ? "header" : "view", data: data ? "header" : "view" };
}

test("1280px, Den TV, Explorer closed: both switches in their headers (F7-3)", async ({ page }) => {
  await openSaved(page, 1280, true);
  await page.waitForTimeout(300);
  expect(await homes(page)).toEqual({ chips: "header", data: "header" });
});

test("1280px, Den TV, Explorer open: both switches in View (F7-3)", async ({ page }) => {
  await openSaved(page, 1280, true);
  await page.getByRole("button", { name: "Explorer", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "Explorer" })).toBeVisible();
  await page.waitForTimeout(300);
  expect(await homes(page)).toEqual({ chips: "view", data: "view" });
  await preview(page).getByTestId("preview-view-menu").click();
  await expect(page.getByRole("menu").getByRole("menuitemradio", { name: /^Names/ })).toBeVisible();
  const items = await page.getByRole("menu").getByRole("menuitemradio").allInnerTexts();
  expect(items.map((text) => text.trim().split(/\s/)[0]).slice(0, 5)).toEqual([
    "Live",
    "Sample",
    "Missing",
    "Values",
    "Names",
  ]);
});

for (const width of [1440, 1280, 390]) {
  test(`${width}px: the line count is in the card's last row, before the readout (F7-3)`, async ({ page }) => {
    await openSaved(page, width, true);
    const lastRow = page.locator('[data-slot="chip-readout"]');
    await expect(lastRow.getByTestId("template-line-count")).toHaveText(/^\d+ \/ 14 lines/);
    await expect(page.locator('[data-slot="template-card-header"]').getByTestId("template-line-count")).toHaveCount(0);
    if (width >= 768) await expect(page.getByTestId("template-caret")).toBeVisible();
  });
}

// F7-5
test("900px, Den TV: the header names the board whole, without Live preview (F7-5)", async ({ page }) => {
  await openSaved(page, 900, true);
  const header = preview(page).locator('[data-slot="editor-preview-header"]');
  const title = header.getByTestId("preview-dock-title");
  await expect(title).toHaveText("Kitchen board · 34 × 14");
  // Drawn: the dot and the board, not the words; a screen reader still hears them.
  const drawn = await header.evaluate((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelectorAll(".sr-only").forEach((node) => node.remove());
    return copy.textContent ?? "";
  });
  expect(drawn).not.toContain("Live preview");
  await expect(page.getByRole("region", { name: "Live preview · Kitchen board · 34 × 14" })).toBeVisible();
  // The name is whole: the line may cut the size, never the name.
  const whole = await header.getByTestId("preview-dock-board").evaluate((el) => {
    const line = el.closest("[id]")!.getBoundingClientRect();
    return el.getBoundingClientRect().right <= line.right;
  });
  expect(whole).toBe(true);
  // Fit is smaller than actual size: the pills act, so they show.
  await expect(header.getByRole("group", { name: "Preview size" })).toBeVisible();
});

test("900px, Kitchen: no size pills where Actual size changes nothing (F7-5)", async ({ page }) => {
  await openSaved(page, 900);
  const header = preview(page).locator('[data-slot="editor-preview-header"]');
  await expect(header.getByTestId("preview-dock-title")).toHaveText("Kitchen board · 22 × 6");
  await page.waitForTimeout(300);
  await expect(header.getByRole("group", { name: "Preview size" })).toHaveCount(0);
});

test("900px, a new page: the header has the board's name from the first paint (F7-5)", async ({ page }) => {
  await openNew(page, 900, null);
  const header = preview(page).locator('[data-slot="editor-preview-header"]');
  await expect(header.getByTestId("preview-dock-title")).toHaveText("Kitchen board · 22 × 6");
  await expect(header.getByRole("group", { name: "Preview size" })).toHaveCount(0);
});

// F7-4 (c): the board's live region says the caption's words.
for (const width of [900, 1024]) {
  test(`${width}px, Den TV: the board's live region reads the caption's words (F7-4)`, async ({ page }) => {
    await openSaved(page, width, true);
    const live = preview(page).locator('[data-slot="board-viewport-live"]');
    await expect(live).toHaveText(
      width >= 1024
        ? "overview, 34 columns · View › Actual size to read"
        : "overview, 34 columns · Actual size to read",
    );
  });
}

// F7-6: the caption's second dot has its space ("as of 9:55 AM · overview").
// F8-4 (505:81849): at 1440 Den TV's Fit is its actual size and the caption says
// nothing about size; its one-line zoom note is Actual size's (Tile lg cuts its rows).
test("1440px, Den TV: the caption keeps the space before its second dot (F7-6)", async ({ page }) => {
  await openSaved(page, 1440, true);
  await preview(page).getByTestId("preview-view-menu").click();
  await page.getByRole("menuitemradio", { name: /Actual size/ }).click();
  await preview(page).getByTestId("preview-view-menu").click();
  await page.getByRole("menuitemradio", { name: "Tile lg" }).click();
  const caption = preview(page).locator('[data-slot="preview-caption"]');
  await expect(caption).toContainText("actual size");
  const drawn = await caption.evaluate((el) => (el as HTMLElement).innerText);
  expect(drawn).toMatch(/ · actual size/);
});

// F7-6: the phone's More draws its two switches in one style.
test("390px: More draws Names | Values in Live | Sample | Missing's style (F7-6)", async ({ page }) => {
  await openSaved(page, 390);
  await page.getByRole("button", { name: "More", exact: true }).last().click();
  const more = page.getByTestId("editor-more");
  const data = more.getByRole("radiogroup", { name: "Preview data" });
  const chips = more.getByRole("group", { name: "Chips show" });
  await expect(chips).toBeVisible();
  const look = (track: import("@playwright/test").Locator, on: string) =>
    track.evaluate((el, selector) => {
      const pick = el.querySelector<HTMLElement>(selector)!;
      const style = (node: Element) => getComputedStyle(node);
      return {
        track: style(el).backgroundColor,
        on: style(pick).backgroundColor,
        onText: style(pick).color,
        height: Math.round(pick.getBoundingClientRect().height),
      };
    }, on);
  const dataLook = await look(data, "[data-checked]");
  const chipsLook = await look(chips, '[aria-pressed="true"]');
  expect(chipsLook).toEqual(dataLook);
});

// FABLE-2698 M3: Start fresh is a 44 px target to a finger, clipped by nothing,
// covering neither Show now nor the name; 24 px to a mouse at 900.
async function hitColumn(page: Page) {
  return page.evaluate(() => {
    const button = document.querySelector<HTMLElement>('[data-testid="page-editor-start-fresh"]')!;
    const box = button.getBoundingClientRect();
    const x = box.left + box.width / 2;
    let top = Infinity;
    let bottom = -Infinity;
    for (let y = box.top - 40; y <= box.bottom + 40; y += 1) {
      if (document.elementFromPoint(x, y)?.closest('[data-testid="page-editor-start-fresh"]')) {
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
    const above = document.elementFromPoint(x, top - 2);
    return {
      height: bottom - top + 1,
      above: above?.closest("button, textarea")?.textContent?.trim() || above?.closest("textarea")?.id || null,
      showNow: (() => {
        const show = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Show now");
        if (!show) return null;
        // Every point of Show now's box is Show now's: Start fresh's target takes none of it.
        const r = show.getBoundingClientRect();
        for (let y = Math.ceil(r.top); y < r.bottom; y += 1)
          for (let x = Math.ceil(r.left); x < r.right; x += 2)
            if (document.elementFromPoint(x, y)?.closest('[data-testid="page-editor-start-fresh"]')) return false;
        return true;
      })(),
      name: (() => {
        const field = document.getElementById("page-name")!.getBoundingClientRect();
        const hit = document.elementFromPoint(Math.min(x, field.left + field.width / 2), field.bottom - 1);
        return hit?.id === "page-name" || hit?.closest("#page-name") !== null;
      })(),
    };
  });
}

test.describe("coarse pointer (FABLE-2698 M3)", () => {
  test.use({ hasTouch: true, isMobile: true });
  for (const width of [390, 900]) {
    test(`${width}px: Start fresh is 44 px tall to a finger, and Show now and the name keep their targets`, async ({
      page,
    }) => {
      await openNew(page, width, "SECOND TRY");
      await expect(page.getByRole("button", { name: "Start fresh" })).toBeVisible();
      const hit = await hitColumn(page);
      expect(hit.height).toBeGreaterThanOrEqual(44);
      expect(hit.showNow).toBe(true);
      expect(hit.name).toBe(true);
    });

    test(`${width}px: the notice moves nothing on a touch screen`, async ({ page, browser }) => {
      const fresh = await browser.newPage({ hasTouch: true, isMobile: true });
      await openNew(fresh, width, null);
      const freshTop = await cardTop(fresh);
      await fresh.close();
      await openNew(page, width, "SECOND TRY");
      await expect(page.getByRole("button", { name: "Start fresh" })).toBeVisible();
      expect(await cardTop(page)).toBe(freshTop);
      // BB-B-4 (editor-phone-layout): on a phone the preview still docks under 100 px.
      if (width < 640) expect((await page.locator("#page-editor-preview").boundingBox())!.y).toBeLessThan(100);
    });
  }
});

test("900px, mouse: Start fresh is a 24 px target, as from 1024", async ({ page }) => {
  await openNew(page, 900, "SECOND TRY");
  await expect(page.getByRole("button", { name: "Start fresh" })).toBeVisible();
  const hit = await hitColumn(page);
  expect(hit.height).toBeGreaterThanOrEqual(24);
  expect(hit.name).toBe(true);
});
