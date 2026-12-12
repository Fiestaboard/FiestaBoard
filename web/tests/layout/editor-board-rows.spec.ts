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
