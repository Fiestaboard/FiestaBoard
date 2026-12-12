import { mkdir } from "node:fs/promises";
import path from "node:path";

import { expect, type Locator, type Page, test } from "@playwright/test";

import { kitchenMorning, mockHub } from "./creator-ide-hub";

// Z-6 (FABLE-WALK-5, Figma 453:74799): an editor toast with one action is one
// line with the action inline. On the phone the 374 × 106 card with a block
// Undo covered the overflow card and its Wrap button; the frame draws one 48 px
// line. Toasts with two actions ("Saved to Pages · Show now · Add to schedule")
// keep their second row.

const LONG = "THIS LINE IS MUCH TOO LONG FOR THE KITCHEN"; // 42 columns
const ALSO_LONG = "AND THIS ONE RUNS PAST THE RIGHT EDGE TOO"; // 41 columns

async function openPage(page: Page, width: number, height: number) {
  await mockHub(page, { notScheduled: true });
  const template = [LONG, "", "", ALSO_LONG, "", ""];
  const saved = {
    ...kitchenMorning,
    template,
    line_metadata: template.map(() => ({ alignment: "left", wrap: false })),
  };
  await page.route(
    (url) => url.pathname === `/api/v1/pages/${kitchenMorning.id}`,
    (route) => route.fulfill({ json: saved }),
  );
  await page.route(
    (url) => url.pathname === "/api/templates/validate",
    (route) => {
      const body = route.request().postDataJSON() as { template: string[]; line_metadata?: { wrap?: boolean }[] };
      const errors = body.template.flatMap((line, i) =>
        line.length > 22 && !body.line_metadata?.[i]?.wrap
          ? [{ line: i + 1, column: 22, code: "line_too_long", message: "Line too long", max_length: line.length }]
          : [],
      );
      route.fulfill({ json: { valid: errors.length === 0, rows: 6, cols: 22, errors } });
    },
  );
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");
}

const cards = (page: Page) => page.locator('[data-slot="line-overflow-warnings"] [data-slot="editor-warning"]');

function overlaps(a: { x: number; y: number; width: number; height: number }, b: typeof a) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

async function wrapLineOne(page: Page): Promise<Locator> {
  await cards(page).getByRole("button", { name: "Wrap line 1" }).click();
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Line 1 wrapped" });
  await expect(toast).toBeVisible();
  return toast;
}

for (const [width, height] of [
  [390, 844],
  [1440, 900],
] as const) {
  test(`${width}px: a toast with one action is one line, the action inline (Z-6)`, async ({ page }, testInfo) => {
    await openPage(page, width, height);
    const toast = await wrapLineOne(page);
    const undo = toast.getByRole("button", { name: "Undo" });
    await expect
      .poll(async () => (await toast.boundingBox())!.height, { message: "toast height" })
      .toBeLessThanOrEqual(56);
    const box = (await toast.boundingBox())!;
    const button = (await undo.boundingBox())!;
    // A touch target still, beside the words rather than under them.
    expect(button.height).toBeGreaterThanOrEqual(44);
    expect(Math.abs(button.y + button.height / 2 - (box.y + box.height / 2))).toBeLessThanOrEqual(4);
    // The close button sits in the row too, never on the action.
    const close = (await toast.locator("[data-close-button]").boundingBox())!;
    expect(overlaps(close, button)).toBe(false);
    const shots = process.env.W7B_SHOTS || testInfo.outputPath("shots");
    await mkdir(shots, { recursive: true });
    await page.screenshot({ path: path.join(shots, `toast-one-line-${width}.png`) });
  });
}

test("390px: at the end of the page the toast covers no action of the editor's, the toolbar's or a card's (Z-6)", async ({
  page,
}) => {
  await openPage(page, 390, 844);
  const toast = await wrapLineOne(page);
  // Line 4's card is still there; the end of the page brings it and the status row to the bottom.
  await expect(cards(page).getByRole("button", { name: "Wrap line 4" })).toBeVisible();
  // The end of the page, whichever element scrolls it.
  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    for (const el of document.querySelectorAll<HTMLElement>("*")) {
      const { overflowY } = getComputedStyle(el);
      if ((overflowY === "auto" || overflowY === "scroll") && el.scrollHeight > el.clientHeight)
        el.scrollTop = el.scrollHeight;
    }
  });
  await page.waitForTimeout(100);
  const box = (await toast.boundingBox())!;
  const covered: string[] = [];
  for (const action of await page
    .locator("main")
    .getByRole("button")
    .or(page.locator("main").getByRole("link"))
    .all()) {
    if (!(await action.isVisible())) continue;
    const b = await action.boundingBox();
    if (b && overlaps(box, b)) covered.push((await action.getAttribute("aria-label")) ?? (await action.innerText()));
  }
  expect(covered).toEqual([]);
});

// FABLE-2690 must-fix 1: the one-line layout made the close button static, so
// its 44 px touch target anchored to the toast and lay over the action: a click
// or tap on Undo closed the toast and undid nothing. Only the keyboard worked.
for (const [width, height, touch] of [
  [1440, 900, false],
  [390, 844, true],
] as const) {
  test.describe(`${width}px ${touch ? "touch" : "mouse"}`, () => {
    test.use({ hasTouch: touch });
    test(`a ${touch ? "tap" : "click"} on a toast's action runs it`, async ({ page }) => {
      await openPage(page, width, height);
      const toast = await wrapLineOne(page);
      await expect(cards(page).getByRole("button", { name: "Wrap line 1" })).toHaveCount(0);
      const undo = toast.getByRole("button", { name: "Undo" });
      const box = (await undo.boundingBox())!;
      const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      // The action is what is under its own centre, not the close button's target.
      expect(
        await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("button")?.textContent, centre),
      ).toBe("Undo");
      if (touch) await page.touchscreen.tap(centre.x, centre.y);
      else await page.mouse.click(centre.x, centre.y);
      // Undo ran: line 1 is long again and its card offers Wrap.
      await expect(cards(page).getByRole("button", { name: "Wrap line 1" })).toBeVisible();
    });
  });
}

// FABLE-2690 should-fix 5: a toast with the only way to recover lasted 4.3 s.
test("1440px: a Pages toast with an action stays up long enough to reach it (≥ 8 s)", async ({ page }) => {
  await openPage(page, 1440, 900);
  const toast = await wrapLineOne(page);
  await page.waitForTimeout(7_000);
  await expect(toast).toBeVisible();
});
