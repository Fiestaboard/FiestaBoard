import { expect, type Page, test } from "@playwright/test";

import { kitchenMorning, mockHub } from "./creator-ide-hub";

// FABLE-WALK-6 F6-3 (07c 471:78182): a board template is always its rows.
// Blank rows are real lines from the first paint: a click on row 4 is line 4,
// Ctrl+End goes to the last line with text, Enter moves into a blank row and
// adds nothing at the end of row 6, and a pasted line 7 sits under the end of
// the board with one card that can take it off.

const caret = (page: Page) => page.getByTestId("template-caret");
const template = (page: Page) => page.getByRole("textbox", { name: "Template editor" });
const lines = (page: Page) =>
  template(page).evaluate((el) => {
    const out: string[] = [""];
    const p = el.querySelector("p");
    p?.childNodes.forEach((node) => {
      if (node.nodeName === "BR") out.push("");
      else out[out.length - 1] += (node.textContent ?? "").replace(/​/g, "");
    });
    return out;
  });

async function openNew(page: Page) {
  await mockHub(page, { noProblems: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/new" })}`);
  await expect(template(page)).toBeVisible();
}

/** The saved Kitchen page holds these rows; validate reports lines past the board's 6. */
async function openKitchen(page: Page, rows: string[]) {
  await mockHub(page, { notScheduled: true });
  await page.route(
    (url) => url.pathname === `/api/v1/pages/${kitchenMorning.id}`,
    (route) =>
      route.fulfill({
        json: {
          ...kitchenMorning,
          template: rows,
          line_metadata: rows.map(() => ({ alignment: "left", wrap: false })),
        },
      }),
  );
  await page.route(
    (url) => url.pathname === "/api/templates/validate",
    (route) => {
      const body = route.request().postDataJSON() as { template: string[] };
      const errors = body.template.flatMap((line, i) =>
        i >= 6 && line.trim()
          ? [{ line: i + 1, column: 1, code: "beyond_board", message: `Line ${i + 1} is past the board's 6 rows` }]
          : [],
      );
      return route.fulfill({ json: { valid: errors.length === 0, rows: 6, cols: 22, errors } });
    },
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue(kitchenMorning.name);
}

test("an empty page: a click on row 4 is line 4, and X goes on line 4", async ({ page }) => {
  await openNew(page);
  await expect(page.locator('[data-slot="template-line-numbers"] > *')).toHaveCount(6);
  const row4 = (await page.locator('[data-slot="template-line-numbers"] > *').nth(3).boundingBox())!;
  const text = (await template(page).boundingBox())!;
  await page.mouse.click(text.x + 40, row4.y + row4.height / 2);
  await expect(caret(page)).toHaveText("Ln 4, Col 1");
  await page.keyboard.type("X");
  await expect(caret(page)).toHaveText("Ln 4, Col 2");
  expect(await lines(page)).toEqual(["", "", "", "X", "", ""]);
});

test("Ctrl+End goes to the end of the last line with text; Enter moves into blank rows", async ({ page }) => {
  await openNew(page);
  await template(page).click();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.type("A");
  await page.keyboard.press("Enter");
  await page.keyboard.type("B");
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.press("ControlOrMeta+End");
  await expect(caret(page)).toHaveText("Ln 2, Col 2");
  for (const line of [3, 4, 5, 6]) {
    await page.keyboard.press("Enter");
    await expect(caret(page)).toHaveText(`Ln ${line}, Col 1`);
  }
  expect(await lines(page)).toEqual(["A", "B", "", "", "", ""]);
});

test("Enter at the end of row 6 adds nothing and says Row 6 is the last row on Kitchen", async ({ page }) => {
  await openKitchen(page, ["GOOD MORNING", "72 NICE OUT", "N JUDAH 4 MIN", "", "TRASH DAY", "BACK AT 6"]);
  await template(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await expect(caret(page)).toHaveText("Ln 6, Col 10");
  await page.keyboard.press("Enter");
  await expect(caret(page)).toHaveText("Ln 6, Col 10");
  const hint = page.getByTestId("template-last-row-hint");
  await expect(hint).toBeVisible();
  await expect(hint).toContainText("Row 6 is the last row on Kitchen board");
  await expect(page.locator('[data-slot="template-line-numbers"] > *')).toHaveCount(6);
  await expect(page.getByTestId("template-end-of-board")).toHaveCount(0);
});

test("lines past the board sit under End of Kitchen, one card, and Delete takes them off", async ({ page }) => {
  await openKitchen(page, ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN", "MON AGAIN"]);
  const end = page.getByTestId("template-end-of-board");
  await expect(end).toBeVisible();
  await expect(end).toContainText("End of Kitchen board · 6 rows");
  const row7 = (await page.locator('[data-slot="template-line-numbers"] > *').nth(6).boundingBox())!;
  expect((await end.boundingBox())!.y).toBeLessThanOrEqual(row7.y + 1);
  const card = page.locator('[data-slot="line-overflow-warnings"] [data-problem="beyond_board"]');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Lines 7–8");
  await expect(card).toContainText("Past the last row · they won’t show");
  await expect(card).toContainText("Kitchen board has 6 rows.");
  await card.getByRole("button", { name: "Delete lines 7–8" }).click();
  await expect(end).toHaveCount(0);
  await expect(card).toHaveCount(0);
  expect(await lines(page)).toEqual(["MON", "TUE", "WED", "THU", "FRI", "SAT"]);
});

// FABLE-2689 review follow-up.
for (const width of [1440, 1024]) {
  test(`${width}: the last-row hint is drawn whole inside the card (Must-fix 3)`, async ({ page }) => {
    await openKitchen(page, ["GOOD MORNING", "72 NICE OUT", "N JUDAH 4 MIN", "", "TRASH DAY", "BACK AT 6"]);
    await page.setViewportSize({ width, height: width >= 1440 ? 900 : 768 });
    await template(page).click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Enter");
    const hint = page.getByTestId("template-last-row-hint");
    await expect(hint).toBeVisible();
    await expect(hint).toHaveText("Row 6 is the last row on Kitchen board");
    const fits = await hint.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    expect(fits).toBe(true);
    const box = (await hint.boundingBox())!;
    const card = (await page.locator('[data-slot="template-card"]').boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width);
  });
}

test("select all, delete, type: the text goes on row 1 (Must-fix 1)", async ({ page }) => {
  await openNew(page);
  await template(page).click();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.type("ONE");
  await page.keyboard.press("Enter");
  await page.keyboard.type("TWO");
  for (const clear of ["Backspace", "ControlOrMeta+x"]) {
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press(clear);
    await expect(caret(page)).toHaveText("Ln 1, Col 1");
    await page.keyboard.type("A");
    await expect(caret(page)).toHaveText("Ln 1, Col 2");
    expect((await lines(page))[0]).toBe("A");
  }
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("ZY");
  expect(await lines(page)).toEqual(["ZY", "", "", "", "", ""]);
});

test("a paste keeps the board's rows and adds no blank rows past it (Must-fix 4)", async ({ page }) => {
  await openNew(page);
  await template(page).click();
  await page.keyboard.press("ControlOrMeta+Home");
  const paste = (text: string) =>
    template(page).evaluate((el, value) => {
      const data = new DataTransfer();
      data.setData("text/plain", value);
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, text);
  await paste("A\nB\nC");
  await expect(page.locator('[data-slot="template-line-numbers"] > *')).toHaveCount(6);
  await expect(page.getByTestId("template-rows-past-board")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+a");
  await paste("1\n2\n3\n4\n5\n6\n7\n8");
  await expect(page.locator('[data-slot="template-line-numbers"] > *')).toHaveCount(8);
});

test("coarse 900: Delete lines 7–8 by tap leaves six lines, and Undo brings them back (Must-fix 2)", async ({
  page,
}) => {
  await openKitchen(page, ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN", "MON AGAIN"]);
  await template(page).click();
  const card = page.locator('[data-slot="line-overflow-warnings"] [data-problem="beyond_board"]');
  const button = card.getByRole("button", { name: "Delete lines 7–8" });
  // A tap does not move focus off the template, as a mouse click does.
  await button.dispatchEvent("click");
  await expect(page.getByTestId("template-end-of-board")).toHaveCount(0);
  expect(await lines(page)).toEqual(["MON", "TUE", "WED", "THU", "FRI", "SAT"]);
  await template(page).focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => lines(page)).toEqual(["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN", "MON AGAIN"]);
});

// Ctrl/⌘+Home is the editor's, as Ctrl/⌘+End is: the browser's own Home
// lands 15–50 ms later and overwrote an End pressed in that gap. Without
// reduced motion, as a user has it.
test("Ctrl+Home then Ctrl+End lands on the last line with text, every time", async ({ page }) => {
  await mockHub(page, { noProblems: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/new" })}`);
  await expect(template(page)).toBeVisible();
  await template(page).click();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.type("A");
  await page.keyboard.press("Enter");
  await page.keyboard.type("B");
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.press("ControlOrMeta+End");
    await expect(caret(page), `repeat ${i + 1}`).toHaveText("Ln 2, Col 2");
  }
  await page.keyboard.press("ControlOrMeta+Home");
  await expect(caret(page)).toHaveText("Ln 1, Col 1");
  // Shift extends from where the caret was, as End's Shift does.
  await page.keyboard.press("ControlOrMeta+Shift+End");
  await expect(caret(page)).toHaveText("Ln 2, Col 2");
  expect(await template(page).evaluate(() => window.getSelection()?.toString().replace(/​/g, ""))).toMatch(/A\s*B/);
});
