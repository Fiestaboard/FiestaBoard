import { expect, test } from "@playwright/test";
import { checkA11y, injectAxe } from "axe-playwright";

test("preview controls are independent and the thumbnail still selects its page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/tests/layout/page-picker.html");

  const card = page.getByRole("button", { name: /Panel page/i });
  const fit = page.getByRole("button", { name: "Fit", exact: true });
  const actual = page.getByRole("button", { name: "Actual size", exact: true });
  await expect(card).toHaveAttribute("aria-pressed", "false");

  await card.focus();
  await page.keyboard.press("Tab");
  await expect(fit).toBeFocused();

  await injectAxe(page);
  await checkA11y(page, "#root", { axeOptions: { runOnly: ["nested-interactive", "button-name"] } });

  await actual.click();
  await expect(actual).toHaveAttribute("aria-pressed", "true");
  await expect(card).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("actual-size-scroll")).toBeVisible();

  await fit.focus();
  await page.keyboard.press("Enter");
  await expect(fit).toHaveAttribute("aria-pressed", "true");
  await expect(card).toHaveAttribute("aria-pressed", "false");

  const preview = page.getByRole("img", { name: /board display: hello/i });
  await expect(preview).toBeVisible();
  const box = await preview.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await expect(card).toHaveAttribute("aria-pressed", "true");
});

test("clicking a scrolled actual-size preview still selects its page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/tests/layout/page-picker.html");

  const card = page.getByRole("button", { name: /Panel page/i });
  const actual = page.getByRole("button", { name: "Actual size", exact: true });
  await actual.click();

  const scroll = page.getByTestId("actual-size-scroll");
  await scroll.hover();
  await page.mouse.wheel(200, 0);
  await expect.poll(() => scroll.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await expect(card).toHaveAttribute("aria-pressed", "false");

  await scroll.click({ position: { x: 25, y: 30 } });
  await expect(card).toHaveAttribute("aria-pressed", "true");
});
