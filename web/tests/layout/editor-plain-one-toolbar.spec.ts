import { expect, type Locator, type Page, test } from "@playwright/test";

import { mockHub } from "./creator-ide-hub";

// FABLE-WALK-4 Y-5 (Figma 437:72279, "Plain held in place"): Plain is the same
// editor with chips spelt out. It keeps the Rich toolbar: the same tools, names
// and places, the syntax tools live and the rest focusable but off with
// "<Tool> works in Rich". Rich | Plain stays where it is, and `{{` opens the
// same list at the caret.

async function open(page: Page, options: { deviceType?: "panel" } = {}) {
  await mockHub(page, options.deviceType ? { deviceType: options.deviceType } : {});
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
const near = (label: string, a: Awaited<ReturnType<typeof rect>>, b: Awaited<ReturnType<typeof rect>>) => {
  for (const key of ["x", "y", "width", "height"] as const)
    expect(Math.abs(a[key] - b[key]), `${label}.${key}`).toBeLessThanOrEqual(1);
};
const toolbar = (page: Page) => page.locator('[data-slot="page-editor-toolbar"]');
const toolRects = (page: Page) =>
  toolbar(page)
    .locator("[data-toolbar-item]")
    .evaluateAll((items) =>
      items.map((item) => {
        const b = item.getBoundingClientRect();
        return {
          name: item.getAttribute("aria-label"),
          x: Math.round(b.x),
          y: Math.round(b.y),
          width: Math.round(b.width),
          height: Math.round(b.height),
        };
      }),
    );
const mode = (page: Page) => page.getByRole("group", { name: "Editor mode" });

test("1440px: Plain keeps the Rich toolbar, tool for tool and pixel for pixel (Y-5)", async ({ page }) => {
  await open(page);
  const rich = await toolRects(page);
  expect(rich.map((tool) => tool.name)).toContain("Variable");
  await mode(page).getByRole("button", { name: "Plain", exact: true }).click();
  await expect(page.locator("#page-template-plain")).toBeVisible();
  // The plain toolbar is the lazily loaded Rich one: wait for it before measuring.
  await expect(toolbar(page).getByRole("button", { name: "Color", exact: true })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  const plain = await toolRects(page);
  expect(plain.map((tool) => tool.name)).toEqual(rich.map((tool) => tool.name));
  plain.forEach((tool, index) => near(tool.name ?? String(index), tool, rich[index]));
});

test("1440px: in Plain the syntax tools are live and the rest say they work in Rich (Y-5)", async ({ page }) => {
  await open(page);
  await mode(page).getByRole("button", { name: "Plain", exact: true }).click();
  const tools = page.getByRole("toolbar", { name: "Editor tools" });
  for (const name of ["Variable", "Paste"])
    await expect(tools.getByRole("button", { name, exact: true })).toBeEnabled();
  await expect(tools.getByRole("button", { name: /^Insert formula/ })).not.toHaveAttribute("aria-disabled", "true");
  const tooltip = page.locator('[data-slot="tooltip-content"]');
  for (const [name, tool] of [
    ["Color", "Color"],
    ["Draw on board", "Draw"],
    ["Spacing", "Spacing"],
    ["Align center", "Align"],
  ] as const) {
    const button = tools.getByRole("button", { name, exact: true });
    await expect(button).toHaveAttribute("aria-disabled", "true");
    await button.hover();
    await expect(tooltip).toHaveText(`${tool} works in Rich`);
    await page.mouse.move(700, 800);
  }
  // Off tools stay on the toolbar's arrow path, so their reason is reachable by keyboard.
  await tools.getByRole("button", { name: "Variable", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(tools.getByRole("button", { name: "Color", exact: true })).toBeFocused();
});

test("1440px: Rich | Plain stays under the pointer when switching (Y-5)", async ({ page }) => {
  await open(page);
  const before = { rich: await rect(mode(page).getByRole("button", { name: "Rich", exact: true })) };
  const plainButton = mode(page).getByRole("button", { name: "Plain", exact: true });
  const plainBefore = await rect(plainButton);
  await plainButton.click();
  await expect(page.locator("#page-template-plain")).toBeVisible();
  near("Plain", await rect(plainButton), plainBefore);
  near("Rich", await rect(mode(page).getByRole("button", { name: "Rich", exact: true })), before.rich);
});

test("1440px: {{ in the Plain field opens the variable list and Enter writes the variable (Y-5)", async ({ page }) => {
  await open(page);
  await mode(page).getByRole("button", { name: "Plain", exact: true }).click();
  const field = page.locator("#page-template-plain");
  await field.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" {{temp");
  const list = page.getByTestId("inline-variable-suggestion");
  await expect(list).toBeVisible();
  const box = (await list.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(900);
  await expect(field).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(list).toHaveCount(0);
  await expect(field).toHaveValue(/ \{\{weather\.temperature\}\}$/);
});

// FABLE-2684 should-fix 5: a query nothing matches says so, as the Rich picker does.
test("1440px: {{ with no match in the Plain field says so and points to Integrations", async ({ page }) => {
  await open(page);
  await mode(page).getByRole("button", { name: "Plain", exact: true }).click();
  const field = page.locator("#page-template-plain");
  await field.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" {{zzzq");
  const list = page.getByTestId("inline-variable-suggestion");
  await expect(list).toContainText("No variable matches “zzzq”");
  await expect(list.getByRole("link", { name: "Open Integrations" })).toBeVisible();
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(field).toHaveValue(/ \{\{zzzq$/);
});

// FABLE-2684 should-fix 4: on a phone Plain keeps the dock, so More stays put and
// Rich | Plain keeps its place.
test("390px: Plain keeps the dock and Rich | Plain keeps its place", async ({ page }) => {
  await mockHub(page, {});
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: "Template editor" })).toBeVisible();
  const plainButton = mode(page).getByRole("button", { name: "Plain", exact: true });
  const before = await rect(plainButton);
  await plainButton.click();
  await expect(page.locator("#page-template-plain")).toBeVisible();
  const dock = page.locator('[data-slot="editor-toolbar"]');
  await expect(dock).toBeVisible();
  await expect(dock.getByRole("button", { name: "More" })).toBeVisible();
  near("Plain", await rect(plainButton), before);
});
