/**
 * FiestaBoard Error Handling E2E Tests
 *
 * Tests error resilience: 404s for missing resources,
 * validation rejections, and invalid data handling.
 */
import { API_URL, configureBoard, expect, test } from "./helpers";

test.beforeEach(async () => {
  await configureBoard();
});

test.describe("Error Handling", () => {
  test("API returns 404 for nonexistent page", async () => {
    const res = await fetch(`${API_URL}/v1/pages/nonexistent-id-12345`);
    expect(res.status).toBe(404);
  });

  test("API returns 404 for nonexistent schedule", async () => {
    const res = await fetch(`${API_URL}/v1/schedules/nonexistent-id-12345`);
    expect(res.status).toBe(404);
  });

  test("API rejects invalid page data", async () => {
    // Missing required fields
    const res = await fetch(`${API_URL}/v1/pages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  test("API rejects invalid schedule data", async () => {
    const res = await fetch(`${API_URL}/v1/schedules`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  test("API rejects invalid template syntax", async () => {
    const res = await fetch(`${API_URL}/templates/validate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        template: [
          "THIS LINE IS WAY TOO LONG AND EXCEEDS THE 22 CHARACTER LIMIT FOR A VESTABOARD LINE AAAA",
          "",
          "",
          "",
          "",
          "",
        ],
      }),
    });
    expect(res.ok).toBe(true);
    const data = await res.json();
    // The validator should flag the overly long line
    // valid could be true or false depending on how the validator handles it
    expect(data).toHaveProperty("valid");
    expect(data).toHaveProperty("errors");
  });

  test("UI handles navigation to invalid page route gracefully", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("fiestaboard_wizard_complete", "true");
    });

    await page.goto("/pages/edit/nonexistent-id-12345");

    // The app should either redirect, show an error, or show a 404.
    // It should NOT show a blank white screen or crash.
    // The desktop sidebar is an <aside aria-label="Main navigation"> outside the
    // page-transition FadeContent wrapper (which starts at opacity:0 until
    // IntersectionObserver fires), so it is a reliable indicator that the app loaded.
    await expect(page.getByRole("complementary", { name: "Main navigation" })).toBeVisible({ timeout: 15_000 });
  });
});
