import { expect, type Locator, type Page, test } from "@playwright/test";

import { mockHub } from "./creator-ide-hub";

// Editor UX W5-A2, X-6 (FABLE-WALK-3; Figma 437:72076 Draw, 437:72279 Plain):
// Draw and Plain are held in place. Entering either changes no rect: the
// template card keeps its size (dimmed and read-only while drawing, the board
// is where you paint), and the toolbar box keeps its place and width. Plain
// keeps a toolbar whose rich-only tools say why they are off, and its syntax
// notes are behind a "?" instead of four bullet lines under the card.

async function open(page: Page) {
  await mockHub(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");
  await expect(page.getByRole("tablist", { name: "Inspector" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Template editor" })).toBeVisible();
}

const rect = async (locator: Locator) => {
  const b = (await locator.boundingBox())!;
  return { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) };
};
const card = (page: Page) => page.locator('[data-slot="page-editor-template-card"]');
const toolbar = (page: Page) => page.locator('[data-slot="page-editor-toolbar"]');
const near = (a: Awaited<ReturnType<typeof rect>>, b: Awaited<ReturnType<typeof rect>>) => {
  for (const key of ["x", "y", "width", "height"] as const)
    expect(Math.abs(a[key] - b[key]), key).toBeLessThanOrEqual(1);
};

test("1440px: Draw keeps the template card and the toolbar box where they were (X-6)", async ({ page }) => {
  await open(page);
  const before = { card: await rect(card(page)), toolbar: await rect(toolbar(page)) };

  await page.getByRole("button", { name: "Draw on board", exact: true }).click();
  await expect(page.getByText("Drawing on the board · Esc to finish")).toBeVisible();
  near(await rect(card(page)), before.card);
  near(await rect(toolbar(page)), before.toolbar);
  // Dimmed and read-only: the text is still there to read, but not to edit.
  const editorCard = page.locator('[data-slot="template-card"]');
  await expect(editorCard).toBeVisible();
  const frameOpacity = await editorCard.evaluate(
    (el) => getComputedStyle(el.closest('[data-slot="template-card-frame"]')!).opacity,
  );
  expect(Number(frameOpacity)).toBeCloseTo(0.5, 1);
  expect(await editorCard.evaluate((el) => !!el.closest("[inert]"))).toBe(true);
  // The palette is in the same toolbar box.
  const swatch = page.getByTestId("draw-color-red");
  await expect(swatch).toBeVisible();
  const tools = await rect(toolbar(page));
  const swatchBox = await rect(swatch);
  expect(swatchBox.x + swatchBox.width).toBeLessThanOrEqual(tools.x + tools.width + 1);

  await page.keyboard.press("Escape");
  await expect(page.getByText("Drawing on the board · Esc to finish")).toHaveCount(0);
  near(await rect(card(page)), before.card);
  expect(await editorCard.evaluate((el) => !!el.closest("[inert]"))).toBe(false);
});

test("1440px: Plain keeps the toolbar and the card, says why rich tools are off, and puts syntax behind ? (X-6)", async ({
  page,
}) => {
  await open(page);
  const before = { card: await rect(card(page)), toolbar: await rect(toolbar(page)) };

  await page.getByRole("button", { name: /plain text/i }).click();
  await expect(page.locator("#page-template-plain")).toBeVisible();
  near(await rect(toolbar(page)), before.toolbar);
  // FABLE-2677: the plain card fills its column to the preview card's bottom, as the rich one does.
  near(await rect(card(page)), before.card);

  // The tools that insert syntax stay live; the rich-only ones say why they are off.
  const tools = toolbar(page);
  for (const name of ["Undo", "Variables", "Formula", "Cut", "Copy", "Paste"])
    await expect(tools.getByRole("button", { name, exact: true })).toBeAttached();
  await expect(tools.getByRole("button", { name: "Variables", exact: true })).toBeEnabled();
  const colors = tools.getByRole("button", { name: "Colors", exact: true });
  await expect(colors).toBeDisabled();
  await colors.hover();
  await expect(page.locator('[data-slot="tooltip-content"]')).toHaveText("Colors works in Rich");

  // No bullet list under the card; the syntax is one "?" away.
  await expect(page.getByText(/Use template syntax/)).toHaveCount(0);
  const syntax = page.getByRole("button", { name: "Plain syntax" });
  await syntax.focus();
  await page.keyboard.press("Enter");
  const help = page.getByRole("dialog", { name: "Plain syntax" });
  await expect(help).toContainText("{{variable}}");
  await expect(help).toContainText("{center}");
});
