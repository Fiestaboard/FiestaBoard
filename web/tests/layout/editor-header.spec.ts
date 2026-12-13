import { expect, type Page, test } from "@playwright/test";

import { mockHub } from "./creator-ide-hub";

// Editor UX FP-1b: the header and save model. D8 (DD-W157): one breakpoint at
// 1280; labels never change with the width, the primary keeps its words, Save /
// Save draft and Export are icon + tooltip at 1024–1279, and an open Explorer
// overlays the template there. D6 (DD-W158): Figma's two pairs. UX-1-5: the
// rename ring hugs the name. UX-8-2: editor toasts bottom-right, under modals.

async function openEditor(page: Page, width: number, options: { notScheduled?: boolean } = {}) {
  await mockHub(page, options);
  await page.setViewportSize({ width, height: width >= 1440 ? 900 : width >= 1280 ? 800 : 768 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");
}

const header = (page: Page) => page.locator('[data-slot="card-header"]').first();

for (const notScheduled of [false, true]) {
  const [secondary, primary] = notScheduled ? ["Save", "Show now"] : ["Save draft", "Save & update board"];
  test(`${notScheduled ? "not live" : "live"}: Export · ${secondary} · ${primary}, labels by width (D6, D8)`, async ({
    page,
  }) => {
    await openEditor(page, 1440, { notScheduled });
    const primaryButton = header(page).getByRole("button", { name: primary });
    await expect(primaryButton).toBeVisible();
    // 1440: every button labelled, in Figma's order, and no ⚡ Shortcuts.
    const labels = (await header(page).getByRole("button").allInnerTexts()).map((text) => text.trim()).filter(Boolean);
    expect(labels.slice(-3)).toEqual(["Export", secondary, primary]);
    await expect(header(page).getByRole("button", { name: /shortcuts/i })).toHaveCount(0);

    for (const width of [1279, 1024]) {
      await page.setViewportSize({ width, height: 768 });
      // The primary keeps its full words; "Update" is retired.
      await expect(primaryButton).toHaveText(primary);
      await expect(header(page)).not.toContainText(/\bUpdate\b/);
      // Save / Save draft and Export are icons, named and with a tooltip.
      const save = header(page).getByRole("button", { name: notScheduled ? "Save page" : "Save draft" });
      const exportButton = header(page).getByRole("button", { name: "Export or import" });
      await expect(save).toHaveText("");
      await expect(exportButton).toHaveText("");
      await save.hover();
      await expect(page.locator('[data-slot="tooltip-content"]').last()).toContainText(
        notScheduled ? "Save page" : "Save draft",
      );
      const box = (await primaryButton.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect((await page.locator('[data-slot="page-editor-name"]').boundingBox())!.width).toBeGreaterThanOrEqual(240);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(header(page).getByRole("button", { name: "Export or import" })).toHaveText("Export");
  });
}

test("1024–1279: an open Explorer overlays the template; from 1280 it is a column (D8)", async ({ page }) => {
  await openEditor(page, 1024);
  const template = page.locator('[data-slot="page-editor-template-column"]');
  const before = (await template.boundingBox())!;
  await page.getByRole("button", { name: "Explorer", exact: true, pressed: false }).click();
  const explorer = page.getByRole("navigation", { name: "Explorer" });
  await expect(explorer).toBeVisible();
  const after = (await template.boundingBox())!;
  // The template neither moves nor narrows; the Explorer lies over it.
  expect(after.x).toBe(before.x);
  expect(after.width).toBe(before.width);
  const panel = (await explorer.boundingBox())!;
  expect(panel.x + panel.width).toBeGreaterThan(after.x + 40);
  await page.setViewportSize({ width: 1440, height: 900 });
  const wide = (await template.boundingBox())!;
  const widePanel = (await explorer.boundingBox())!;
  expect(widePanel.x + widePanel.width).toBeLessThanOrEqual(wide.x);
});

test("rename: the ring hugs the name, the meta line stays outside it (UX-1-5)", async ({ page }) => {
  await openEditor(page, 1440);
  const name = page.getByRole("textbox", { name: /page name/i });
  await name.click();
  const field = (await name.boundingBox())!;
  const meta = (await page.getByTestId("page-editor-meta").boundingBox())!;
  expect(field.height).toBeLessThanOrEqual(32);
  expect(field.y + field.height).toBeLessThanOrEqual(meta.y);
  // "Kitchen morning" at 24 px is far narrower than the 600 px+ the field used to take.
  expect(field.width).toBeLessThan(320);
  await page.keyboard.type(" x");
  await page.keyboard.press("Escape");
  await expect(name).toHaveValue("Kitchen morning");
  await expect(name).not.toBeFocused();
});

test("editor toasts sit bottom-right, under the modal layer (UX-8-2)", async ({ page }) => {
  await openEditor(page, 1440);
  await page.getByRole("button", { name: "Save & update board" }).click();
  const toaster = page.locator("[data-sonner-toaster]");
  await expect(toaster).toHaveAttribute("data-y-position", "bottom");
  await expect(toaster).toHaveAttribute("data-x-position", "right");
  const [toastZ, modalZ] = await toaster.evaluate((el) => [
    Number(getComputedStyle(el).zIndex),
    Number(getComputedStyle(document.documentElement).getPropertyValue("--z-modal")),
  ]);
  expect(toastZ).toBeLessThan(modalZ);
});

// X-16 (FABLE-2682 must-fix 1): the preview meta always names the board it
// previews. Squeezed, the device model drops first (onto the clipped line); the
// name stays, cut only as a last resort, and the slot is never empty.
const metaParts = (page: Page) =>
  page.getByTestId("preview-target-meta").evaluate((el) => {
    const box = el.getBoundingClientRect();
    const part = (id: string) => {
      const node = el.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
      const r = node.getBoundingClientRect();
      return { shown: r.top < box.bottom - 1 && r.width > 0, cut: r.right > box.right + 1 };
    };
    return { board: part("preview-target-board"), model: part("preview-target-model") };
  });

test("1440px, Explorer closed: the preview meta says the board and the model (X-16)", async ({ page }) => {
  await openEditor(page, 1440);
  await expect(page.getByTestId("preview-target-meta")).toHaveText("Kitchen board · Flagship 22 × 6");
  const parts = await metaParts(page);
  expect(parts.board).toEqual({ shown: true, cut: false });
  expect(parts.model).toEqual({ shown: true, cut: false });
});

for (const [width, explorerOpen] of [
  [1440, true],
  [1024, false],
] as const) {
  test(`${width}px${explorerOpen ? ", Explorer open" : ""}: squeezed, the meta keeps the board name and drops the model (X-16)`, async ({
    page,
  }) => {
    await openEditor(page, width);
    if (explorerOpen) {
      await page.getByRole("button", { name: "Explorer", exact: true }).click();
      await expect(page.getByRole("navigation", { name: "Explorer" })).toBeVisible();
    }
    await expect(page.getByTestId("preview-target-meta")).toHaveText("Kitchen board · Flagship 22 × 6");
    const parts = await metaParts(page);
    expect(parts.board.shown).toBe(true);
    // F6-6: under 1280 Live | Sample | Missing is in View, so at 1024 the header
    // has room for the model too; with the Explorer open at 1440 it still gives way.
    expect(parts.model.shown).toBe(width >= 1280 ? false : true);
  });
}

// X-16, Z-4: at Actual size the preview's caption is one line, the reserved
// caption ("Live data · actual size · columns 1–28 of 34"), not the kit's line
// again with the keyboard hint (the shortcut list teaches the keys).
test("1440px: a FiestaPanel preview at Actual size has one caption line (X-16)", async ({ page }) => {
  await mockHub(page, { deviceType: "panel" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("tablist", { name: "Inspector" })).toBeVisible();
  await page.getByTestId("preview-view-menu").click();
  await page.getByRole("menuitemradio", { name: /actual size/i }).click();
  // F8-4 (505:81849): the caption names an axis only where Actual size cuts it; at
  // 1440 Den TV's Actual size is its Fit, and the largest tiles cut its rows.
  await page.getByTestId("preview-view-menu").click();
  await page.getByRole("menuitemradio", { name: "Tile lg" }).click();
  const preview = page.locator('[data-slot="editor-preview"]');
  const caption = preview.locator('[data-slot="preview-caption"]');
  await expect(caption).toHaveText(/^Live data · .*actual size · (columns 1–\d+ of 34|rows 1–\d+ of 14)/);
  expect((await caption.boundingBox())!.height).toBeLessThanOrEqual(20);
  await expect(preview.locator('[data-slot="board-viewport-indicator"]')).toBeHidden();
});
