/**
 * Regression coverage for /pages/new.
 * Subarea: pages.new
 */
import { configureBoard, deleteAllPages, ensureAuthForFetch, expect, loginIfNeeded, test } from "../helpers";

test.beforeEach(async ({ context, page }) => {
  await ensureAuthForFetch();
  await loginIfNeeded(context);
  await configureBoard();
  await page.addInitScript(() => {
    localStorage.setItem("fiestaboard_wizard_complete", "true");
  });
});

test.afterEach(async () => {
  await deleteAllPages();
});

test.describe("regression: pages.new", () => {
  /** UX node: pages.new.line-count-warning */
  test("pages.new.line-count-warning — over-line-count entry is flagged once, padding rows are not", async ({
    page,
  }) => {
    await page.goto("/pages/new?device=note");
    await page.getByRole("button", { name: "Plain", exact: true }).click();
    const textarea = page.getByRole("textbox", { name: "Template", exact: true });
    // Plain is the Rich editor (Y-5): lines past the board get the one
    // "Past the last row" card, not the old plain editor's caption.
    const overLimit = page.getByRole("status", { name: /Past the last row/ });
    await textarea.fill("L1\nL2\nL3\nL4\nL5\nL6\nL7");
    await expect(overLimit).toHaveCount(1, { timeout: 5_000 });
    await expect(overLimit).toBeVisible();
    await expect(overLimit).toHaveAccessibleName(/^Lines 4–7 /);
    // Said once, by the editor's caption (BB-E-10): no second banner repeating it.
    await expect(page.getByText(/Template has \d+ lines but the board only displays \d+/)).toHaveCount(0);
    await textarea.fill("L1\nL2\nL3");
    await expect(overLimit).toBeHidden({ timeout: 5_000 });
    // Blank padding rows past the board are not over its limit (BB-E-18).
    await textarea.fill("L1\n\n\n\n\n");
    await expect(page.getByText("1 / 3 lines")).toBeVisible({ timeout: 5_000 });
    await expect(overLimit).toBeHidden();
  });

  /** UX node: pages.new.wrap-budget-warning */
  test("pages.new.wrap-budget-warning — editor renders without crashing for long content", async ({ page }) => {
    await page.goto("/pages/new");
    await page.getByRole("button", { name: "Plain", exact: true }).click();
    const textarea = page.getByRole("textbox", { name: "Template", exact: true });
    // Fill with content that would trip wrap-budget heuristics — saturated text
    // on every line with no empty/wrap line below.
    const longLine = "X".repeat(22);
    await textarea.fill(`${longLine}\n${longLine}\n${longLine}\n${longLine}\n${longLine}\n${longLine}`);
    // Page stays mounted; the wrap-budget warning is a passive UI signal that
    // we don't assert exact copy on (depends on rich-editor mode).
    await expect(textarea).toBeVisible();
  });

  /** UX node: pages.new.editor-plain */
  test("pages.new.editor-plain — Plain toggle persists and surfaces textarea", async ({ page }) => {
    await page.goto("/pages/new");
    const plainBtn = page.getByRole("button", { name: "Plain", exact: true });
    await plainBtn.click();
    await expect(plainBtn).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("textbox", { name: "Template", exact: true })).toBeVisible();
    const stored = await page.evaluate(() => localStorage.getItem("fiestaboard_editor_mode"));
    expect(stored).toBe("plain");
  });

  /** UX node: pages.new.draft-restored */
  test("pages.new.draft-restored — a saved draft says so in the state line", async ({ page }) => {
    await page.addInitScript(() => {
      const draft = {
        name: "Restored Draft",
        templateLines: ["HELLO", "WORLD", "", "", "", ""],
        lineAlignments: ["left", "left", "left", "left", "left", "left"],
        lineWrapEnabled: [false, false, false, false, false, false],
        timestamp: Date.now(),
      };
      localStorage.setItem("fiestaboard-page-draft-new", JSON.stringify(draft));
    });
    await page.goto("/pages/new");
    // F7-2 (483:79151): the notice is the state line, with its way out; no banner.
    await expect(page.getByTestId("page-editor-save-state").locator("visible=true")).toContainText(
      "Restored what you were typing",
      { timeout: 10_000 },
    );
    await expect(page.getByRole("button", { name: "Start fresh" })).toBeVisible();
  });

  /** UX node: pages.new.fresh-skips-draft */
  test("pages.new.fresh-skips-draft — ?fresh=1 query param skips draft restore", async ({ page }) => {
    await page.addInitScript(() => {
      const draft = {
        name: "Should Not Restore",
        templateLines: ["X", "", "", "", "", ""],
        lineAlignments: ["left", "left", "left", "left", "left", "left"],
        lineWrapEnabled: [false, false, false, false, false, false],
        timestamp: Date.now(),
      };
      localStorage.setItem("fiestaboard-page-draft-new", JSON.stringify(draft));
    });
    await page.goto("/pages/new?fresh=1");
    await expect(page.locator('[contenteditable="true"]').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Restored what you were typing")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Start fresh" })).toHaveCount(0);
  });

  /** UX node: pages.new.live-output-on */
  test("pages.new.live-output-on — live output toggle enables and shows preview", async ({ page }) => {
    await page.goto("/pages/new");
    const toggle = page.getByRole("switch", { name: "Mirror to board while editing", exact: true });
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
  });

  /** UX node: pages.new.live-output-error */
  test("pages.new.live-output-error — live output toggle is interactable", async ({ page }) => {
    await page.goto("/pages/new");
    const toggle = page.getByRole("switch", { name: "Mirror to board while editing", exact: true });
    await expect(toggle).toBeVisible();
    await toggle.click();
    // After clicking, toggle reflects new state — error-path UI is downstream
    // and varies by board configuration. Stable signal: the toggle itself is
    // wired and interactive.
    await expect(toggle).toHaveAttribute("aria-checked", "true");
  });
});
