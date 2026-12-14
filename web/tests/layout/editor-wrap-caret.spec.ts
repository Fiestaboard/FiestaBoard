import { expect, type Page, test } from "@playwright/test";

import { kitchenMorning, mockHub } from "./creator-ide-hub";

// FABLE-WALK-5 Z-5 (07c 464:75980): after a wrap that pushes, the caret only
// ever sits in a drawn row (Ctrl+Home, Down × 3 reads Ln 4, never Ln 3), and
// Alt+F10 goes from the template to its toolbar, Esc back.

const WRAPPED = "HELLO WORLD AND WELCOME TO EVERYONE IN THE OFFICE"; // 3 rows at 22

async function openWrappedPage(page: Page, template = [WRAPPED, "", "", "LUNCH AT NOON", "", ""]) {
  await mockHub(page, { notScheduled: true });
  await page.route(
    (url) => url.pathname === `/api/v1/pages/${kitchenMorning.id}`,
    (route) =>
      route.fulfill({
        json: {
          ...kitchenMorning,
          template,
          line_metadata: template.map((_, index) => ({ alignment: "left", wrap: index === 0 })),
        },
      }),
  );
  await page.route(
    (url) => url.pathname === "/api/templates/validate",
    (route) => route.fulfill({ json: { valid: true, rows: 6, cols: 22, errors: [] } }),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");
  await expect(page.locator('[data-slot="board-break"]').first()).toBeAttached();
}

const meta = (page: Page) => page.getByTestId("template-card-meta");

// prosemirror-view's `handlers.focus` sets a 20 ms timer that checks the DOM
// selection and puts its own back if they differ. A key pressed before that
// timer has run (much later than 20 ms under load) can be lost: the browser
// moves the caret down, then the timer moves it back to where Ctrl+Home left it
// ("Ln 1, Col 1"). A timer set after focus with the same delay fires after
// ProseMirror's, so once it has run the editor is settled.
async function focusTemplate(page: Page) {
  const template = page.locator(".ProseMirror").first();
  await template.focus();
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 20)));
  return template;
}

test("Down from a wrapped line's last row goes to the next numbered line", async ({ page }) => {
  await openWrappedPage(page);
  await focusTemplate(page);
  await page.keyboard.press("ControlOrMeta+Home");
  await expect(meta(page)).toContainText("Ln 1, Col 1");
  // Each Down lands on a drawn row: the wrapped line's second and third, then line 4 (464:75980).
  for (const at of ["Ln 1, Col 17", "Ln 1, Col 40", "Ln 4, Col 1"]) {
    await page.keyboard.press("ArrowDown");
    await expect(meta(page)).toContainText(at);
  }
});

test("Alt+F10 goes to the toolbar and Esc comes back", async ({ page }) => {
  await openWrappedPage(page);
  const template = await focusTemplate(page);
  await page.keyboard.press("Alt+F10");
  await expect(page.getByRole("toolbar").getByRole("button", { name: "Paste" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(template).toBeFocused();
});

// FABLE-2687 M2: Up from the line under the numbered line does not skip it.
test("Up from below the line under a wrap lands on that line", async ({ page }) => {
  await openWrappedPage(page, [WRAPPED, "", "", "LUNCH AT NOON", "LAST", ""]);
  await focusTemplate(page);
  await page.keyboard.press("ControlOrMeta+Home");
  for (const at of ["Ln 1, Col 17", "Ln 1, Col 40", "Ln 4, Col 1", "Ln 5, Col 1"]) {
    await page.keyboard.press("ArrowDown");
    await expect(meta(page)).toContainText(at);
  }
  await page.keyboard.press("ArrowUp");
  await expect(meta(page)).toContainText("Ln 4, Col 1");
});
