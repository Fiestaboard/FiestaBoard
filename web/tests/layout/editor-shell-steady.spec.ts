import { expect, type Locator, type Page, test } from "@playwright/test";

import { mockHub } from "./creator-ide-hub";

// FABLE-WALK-6, pack W8-B (Figma 463:75965, 453:74799). The shell holds still and
// says what is true: the first save moves nothing (F6-5), Draw on a panel page
// with the Explorer open moves nothing (F6-5), the overview caption names the
// control that is on screen at that width (F6-5), the first save's toast is one
// line (F6-7), the caption's Details is a 24 px target and Rich | Plain is one
// Tab stop (F6-8).

const heightFor = (width: number) => (width >= 1440 ? 900 : width >= 1024 ? 768 : width >= 768 ? 1100 : 844);

async function openSaved(page: Page, width: number, deviceType?: "panel") {
  await mockHub(page, deviceType ? { deviceType } : {});
  await page.setViewportSize({ width, height: heightFor(width) });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");
  await expect(page.getByRole("textbox", { name: "Template editor" })).toBeVisible();
  if (width >= 768) await expect(page.getByRole("tablist", { name: "Inspector" })).toBeVisible();
  await settled(page);
}

async function openNew(page: Page, width: number) {
  await mockHub(page, { noProblems: true });
  await page.setViewportSize({ width, height: heightFor(width) });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/new" })}`);
  const editor = page.locator(".ProseMirror").first();
  await expect(editor).toBeVisible();
  await page.getByRole("textbox", { name: /page name/i }).fill("Kitchen morning");
  await editor.click();
  await page.keyboard.type("HELLO");
  await settled(page);
}

const SELECTORS = [
  '[data-slot="page-editor-template-card"]',
  '[data-slot="page-editor-status-slot"]',
  "#ide-inspector",
  "#ide-console",
];

const rects = (page: Page) =>
  page.evaluate(
    (selectors) =>
      Object.fromEntries(
        selectors.map((selector) => {
          const r = document.querySelector(selector)?.getBoundingClientRect();
          return [selector, r ? [r.x, r.y, r.width, r.height].map(Math.round).join(",") : "-"];
        }),
      ),
    SELECTORS,
  );

/** The editor's rects hold still for 400 ms. */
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

const box = async (locator: Locator) => {
  const b = (await locator.boundingBox())!;
  return { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) };
};

const caption = (page: Page) => page.locator('#page-editor-preview [data-slot="preview-caption"]');

test("1440px: the first save keeps the template card's height and the state line's (F6-5)", async ({ page }) => {
  await openNew(page, 1440);
  const card = page.locator('[data-slot="page-editor-template-card"]');
  const slot = page.locator('[data-slot="page-editor-status-slot"]');
  const before = { card: await box(card), slot: await box(slot) };
  await page.getByRole("button", { name: /save page/i }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Saved to Pages" })).toBeVisible();
  // The IDE's state line lands in the slot.
  await expect(slot.locator('[data-slot="preview-status"]')).toBeVisible();
  await settled(page);
  expect((await box(slot)).height, "state line").toBe(before.slot.height);
  expect((await box(card)).height, "template card").toBe(before.card.height);
});

test("1440px: Draw on a panel page with the Explorer open moves neither the card nor the Inspector (F6-5)", async ({
  page,
}) => {
  await openSaved(page, 1440, "panel");
  const toggle = page.getByRole("button", { name: "Explorer", exact: true });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(page.getByRole("navigation", { name: "Explorer" })).toBeVisible();
  await settled(page);
  const before = await rects(page);
  await page.getByRole("button", { name: "Draw on board", exact: true }).click();
  await expect(page.getByText("Draw · click or drag on the preview to paint tiles · Esc to exit")).toBeVisible();
  await page.waitForTimeout(300);
  expect(await rects(page), "while drawing").toEqual(before);
  // Figma 474:78212: the Draw caption takes the ruler row's box.
  await expect(page.locator('[data-slot="page-editor-drawing-caption"]')).toHaveAttribute("data-in-ruler", "");
  await page.keyboard.press("Escape");
  await settled(page);
  expect(await rects(page), "after Esc").toEqual(before);
});

test("900px, fine pointer: the overview caption names the Actual size pill, not a View menu (F6-5)", async ({
  page,
}) => {
  await openSaved(page, 900, "panel");
  // The pills are what is on screen at this width.
  await expect(
    page.locator('[data-slot="board-preview-mode-toggle"]').getByRole("button", { name: "Actual size" }),
  ).toBeVisible();
  // F6-6: View is here too, but holds only the two view switches, not the zoom.
  await expect(caption(page)).toContainText("Live data · as of");
  await expect(caption(page)).toContainText("overview, 34 columns · Actual size to read");
  await expect(caption(page)).not.toContainText("View ›");
  await expect(caption(page)).not.toContainText("tap ");
});

// F8-4 (505:81849): only where Fit is smaller than actual size. At 1440 Den TV's
// Fit is its actual size, so the caption says nothing about size there; 1024 is
// the width where the View menu holds the zoom and Fit shrinks the board.
test("1024px: the overview caption sends the reader to View › Actual size, where the control is (F6-5)", async ({
  page,
}) => {
  await openSaved(page, 1024, "panel");
  await expect(page.getByTestId("preview-view-menu")).toBeVisible();
  await expect(caption(page)).toContainText("overview, 34 columns · View › Actual size to read");
});

// F7-6: the zoom line opens with a space before its dot, as rendered (`as of 10:35 PM· overview`
// was drawn: a flex item's leading space collapses). F8-4: the caption is one line with a
// zoom note at 1440 only at Actual size (Tile lg cuts Den TV's rows there).
test("1440px: the caption's zoom line opens with a space before its dot (F7-6)", async ({ page }) => {
  await openSaved(page, 1440, "panel");
  await page.getByTestId("preview-view-menu").click();
  await page.getByRole("menuitemradio", { name: /Actual size/ }).click();
  await page.getByTestId("preview-view-menu").click();
  await page.getByRole("menuitemradio", { name: "Tile lg" }).click();
  await expect(caption(page)).toContainText("actual size");
  const zoomLine = caption(page).locator("[data-caption-line]").nth(1);
  expect(await zoomLine.evaluate((el) => (el as HTMLElement).innerText)).toMatch(/^ · actual size/);
});

for (const width of [1440, 390]) {
  test(`${width}px: the first save's toast is one line, Saved to Pages · Show now (F6-7)`, async ({ page }) => {
    await openNew(page, width);
    await page.getByRole("button", { name: /save page/i }).click();
    const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Saved to Pages" });
    await expect(toast).toBeVisible();
    await expect(toast.getByRole("button", { name: "Show now" })).toBeVisible();
    await expect(toast.getByRole("button", { name: /add to schedule/i })).toHaveCount(0);
    await expect.poll(async () => (await box(toast)).height, { message: "toast height" }).toBeLessThan(60);
  });
}

test("390px: the end of the editor scrolls clear of the dock and one toast (F6-7)", async ({ page }) => {
  await openNew(page, 390);
  const scroll = page.locator('[data-slot="page-editor-scroll"]');
  const padding = await scroll.evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom));
  // The 64 px dock, a 48 px toast and the 16 px between them.
  expect(padding).toBeGreaterThanOrEqual(64 + 48 + 16);
});

test("1440px: the caption's Details is a 24 px target (F6-8)", async ({ page }) => {
  await openSaved(page, 1440);
  await page.getByRole("radiogroup", { name: "Preview data" }).getByRole("radio", { name: "Missing" }).click();
  const details = caption(page).getByRole("button", { name: "Details" });
  await expect(details).toBeVisible();
  expect((await box(details)).height).toBeGreaterThanOrEqual(24);
  // The caption line keeps its 18 px.
  expect((await box(caption(page))).height).toBe(18);
});

test("1440px: Rich | Plain is one Tab stop, the arrows move inside it (F6-8)", async ({ page }) => {
  await openSaved(page, 1440);
  const group = page.getByRole("group", { name: /editor mode/i });
  const rich = group.getByRole("button", { name: "Rich", exact: true });
  const plain = group.getByRole("button", { name: "Plain", exact: true });
  await rich.focus();
  await page.keyboard.press("Tab");
  // Tab leaves the group rather than stopping on Plain.
  await expect(plain).not.toBeFocused();
  await expect(rich).not.toBeFocused();
  await rich.focus();
  await page.keyboard.press("ArrowRight");
  await expect(plain).toBeFocused();
  // Arrows move; they do not switch the editor.
  await expect(rich).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(rich).toBeFocused();
});

test("1024px, new page: the preview's board picker keeps the board's name and drops the model first (F6-8)", async ({
  page,
}) => {
  await openNew(page, 1024);
  const trigger = page.getByTestId("preview-target-trigger");
  await expect(trigger).toBeVisible();
  const name = trigger.getByTestId("preview-target-board");
  await expect(name).toHaveText("Kitchen board");
  // Whole, not "Kitch…": the model gives way before the name does.
  expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().width > 0)).toBe(
    true,
  );
});

test("390px: a panel page's caption has the same lead and words as 900, no tap (F6-5)", async ({ page }) => {
  await openSaved(page, 390, "panel");
  await expect(caption(page)).toContainText("Live data");
  await expect(caption(page)).toContainText("overview, 34 columns · Actual size to read");
  await expect(caption(page)).not.toContainText("tap ");
  // Said once: the kit's own "Overview · 34 columns" line is not drawn too.
  await expect(page.locator('#page-editor-preview [data-slot="board-viewport-indicator"]')).toBeHidden();
});

// FABLE-2691 must-fix 1: the one-line saved toast's Show now took no click or tap
// (the close button's 44 px target lay over it), and once the close button is in
// the row again its target reaches 2 px into the action.
for (const [width, touch] of [
  [1440, false],
  [390, true],
] as const) {
  test.describe(`${width}px ${touch ? "touch" : "mouse"}`, () => {
    test.use({ hasTouch: touch });
    test(`a ${touch ? "tap" : "click"} on the saved toast's Show now runs it, at every point of it (F6-7)`, async ({
      page,
    }) => {
      await openNew(page, width);
      await page.getByRole("button", { name: /save page/i }).click();
      const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Saved to Pages" });
      const showNow = toast.getByRole("button", { name: "Show now" });
      await expect(showNow).toBeVisible();
      await expect.poll(async () => (await box(toast)).height).toBeLessThan(60);
      const b = (await showNow.boundingBox())!;
      const hits = await page.evaluate(
        ({ x, y, width: w }) =>
          Array.from({ length: 11 }, (_, i) => {
            const px = x + 1 + ((w - 2) * i) / 10;
            return document.elementFromPoint(px, y)?.closest("button")?.textContent ?? null;
          }),
        { x: b.x, y: b.y + b.height / 2, width: b.width },
      );
      expect(hits).toEqual(Array.from({ length: 11 }, () => "Show now"));
      const centre = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      if (touch) await page.touchscreen.tap(centre.x, centre.y);
      else await page.mouse.click(centre.x, centre.y);
      await expect(page.getByRole("dialog").or(page.getByRole("alertdialog")).first()).toBeVisible();
    });
  });
}

// FABLE-2691 should-fix 2: the state line's Add to schedule was 87 × 16 with a mouse.
test("1440px: the state line's Add to schedule is a 24 px target and the line keeps its 32 px", async ({ page }) => {
  await mockHub(page, { notScheduled: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  const link = page.locator('[data-slot="preview-status"]').getByRole("link", { name: "Add to schedule" });
  await expect(link).toBeVisible();
  expect((await box(link)).height).toBeGreaterThanOrEqual(24);
  expect((await box(page.locator('[data-slot="page-editor-status-slot"]'))).height).toBe(32);
});

// FABLE-2691 should-fix 3: on a touch screen the way out of Draw is Done, and you tap.
test.describe("390px touch", () => {
  test.use({ hasTouch: true, isMobile: true });
  test("the Draw caption says tap and Done, not click and Esc", async ({ page }) => {
    await openSaved(page, 390);
    // On the phone Draw is in the toolbar's More.
    await page.getByRole("button", { name: "More", exact: true }).last().click();
    await page.getByRole("dialog").getByRole("button", { name: /^Draw/ }).first().click();
    const caption = page.locator('[data-slot="page-editor-drawing-caption"]');
    await expect(caption).toHaveText("Draw · tap or drag on the preview to paint tiles · Done to exit");
  });
});
