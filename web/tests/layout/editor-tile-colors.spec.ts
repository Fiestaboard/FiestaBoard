/**
 * On a white Vestaboard the editor and the preview show white and black the
 * way the board does (white housing: white 69 shows black, black 70 shows
 * white), because both draw from the board's device model. A black board is
 * drawn as named.
 */
import { expect, type Page, test } from "@playwright/test";

const FIXTURE = "/tests/layout/editor-tile-colors.html";
const BLACK = "rgb(26, 26, 26)";
const WHITE = "rgb(255, 255, 255)";
const RED = "rgb(235, 64, 52)";

/** The painted colour of each editor colour tile, in order. */
const editorTiles = (page: Page, board: string) =>
  page
    .getByTestId(board)
    .locator("[data-drag-handle]")
    .evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor));

/** The preview's colour-tile leaves, in order: the only inline colours that are not the housing's variables. */
const previewTiles = (page: Page, board: string) =>
  page
    .getByTestId(board)
    .locator("[data-note-tile], [data-note-tile] [style]")
    .evaluateAll((els) =>
      els.map((el) => (el as HTMLElement).style.backgroundColor).filter((c) => c.startsWith("rgb(")),
    );

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto(FIXTURE);
  await expect(page.getByTestId("white-board").locator("[data-drag-handle]")).toHaveCount(3);
});

test("a white board's editor tiles show white as black and black as white", async ({ page }) => {
  expect(await editorTiles(page, "white-board")).toEqual([BLACK, WHITE, RED]);
  await expect(page.getByTestId("white-board").getByLabel("black color tile")).toHaveCount(1);
});

test("a black board's editor tiles are drawn as named", async ({ page }) => {
  expect(await editorTiles(page, "black-board")).toEqual([WHITE, BLACK, RED]);
});

test("the preview agrees with the editor on each board", async ({ page }) => {
  expect(await previewTiles(page, "white-board")).toEqual([BLACK, WHITE, RED]);
  expect(await previewTiles(page, "black-board")).toEqual([WHITE, BLACK, RED]);
  await page.screenshot({ path: "test-results/editor-tile-colors.png", fullPage: true });
});
