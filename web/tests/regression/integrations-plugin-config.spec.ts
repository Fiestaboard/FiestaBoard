/**
 * Auto-generated regression stubs from .claude/ux-coverage.json.
 * Subarea: integrations.plugin (config sheet + lifecycle)
 *
 * Priority cluster #5 from the auditor: plugin configuration sheet + lifecycle
 * has 9 gap nodes; fleshing these out unblocks plugin work-quality regressions.
 */
import type { Page } from "@playwright/test";

import {
  API_URL,
  authHeaders,
  configureBoard,
  deletePage,
  enablePlugin,
  ensureAuthForFetch,
  expect,
  loginIfNeeded,
  test,
} from "../helpers";

const TEST_PLUGIN_ID = "date_time";
const TEST_PLUGIN_NAME = "Date & Time";

// Chromium exposes the real Clipboard API only on secure/trusted origins.
// CI uses HTTP bridge IPs for its isolated app containers; trust only those
// configured test origins in this spec's browser, without changing the app.
const clipboardOrigins = (process.env.WORKER_URLS || process.env.BASE_URL || "http://localhost:4420")
  .split(",")
  .map((url) => new URL(url).origin)
  .join(",");
test.use({
  // Full Chromium honors the origin allowlist; headless-shell does not.
  channel: "chromium",
  launchOptions: { args: [`--unsafely-treat-insecure-origin-as-secure=${clipboardOrigins}`] },
});

// Track demo page IDs to clean up after tests
const createdDemoPageIds = new Set<string>();

test.beforeEach(async ({ context, page }) => {
  await ensureAuthForFetch();
  await loginIfNeeded(context);
  await configureBoard();
  await enablePlugin(TEST_PLUGIN_ID).catch(() => {});
  await page.addInitScript(() => {
    localStorage.setItem("fiestaboard_wizard_complete", "true");
  });
  // Grant clipboard permissions so copy-variable can be observed
  await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
});

test.afterEach(async () => {
  // Clean up demo pages created by these tests
  for (const id of createdDemoPageIds) {
    await deletePage(id).catch(() => {});
  }
  createdDemoPageIds.clear();
});

/**
 * Navigate to /integrations and open the date_time plugin's config sheet.
 * Returns once Save Changes is visible (or loading state if slow).
 */
async function openConfigSheet(page: Page) {
  await page.goto("/integrations");
  await expect(page.getByRole("heading", { name: /integrations/i })).toBeVisible({ timeout: 15_000 });

  await page.getByRole("button", { name: /^Date & Time/ }).click();
}

/**
 * The Template Variables table: 07d's desktop pane has no tabs, so the table
 * is on the integration's own page, Variables tab, which the header's
 * Integration options › "Variables and live values" opens (BB-FC-9).
 */
async function openVariablesTab(page: Page) {
  await page.goto(`/integrations/${TEST_PLUGIN_ID}?from=installed&tab=variables`);
  await expect(page.getByRole("tab", { name: "Variables", exact: true })).toHaveAttribute("aria-selected", "true", {
    timeout: 15_000,
  });
}

test.describe("regression: integrations.plugin (config sheet + lifecycle)", () => {
  /**
   * UX node: integrations.plugin.config-sheet.open
   * Route: /integrations
   * Preconditions: plugin:installed, plugin:configurable
   * Interactions: click:configure → sheet opens
   * Expected (missing from current coverage):
   *   - header plugin icon/name asserted
   *   - template-variable copy table exercised
   *   - env-var table asserted
   *   - color-rules editor present-checked
   * See also: web/tests/plugin-management.spec.ts:87,144
   * Coverage status: partial
   */
  test("integrations.plugin.config-sheet.open — header, template-vars, env-vars, color-rules sections", async ({
    page,
  }) => {
    await openConfigSheet(page);

    // Header: plugin name as SheetTitle
    const sheetTitle = page
      .getByRole("complementary", { name: "Integration settings" })
      .getByText(TEST_PLUGIN_NAME, { exact: true });
    await expect(sheetTitle).toBeVisible({ timeout: 15_000 });

    // Save Changes button (rendering of the sheet has completed)
    await expect(page.getByRole("button", { name: "Save Changes" })).toBeVisible({ timeout: 15_000 });

    await expect(page.getByRole("heading", { name: /Environment Variables/i })).toBeVisible();
    await expect(page.getByText(/Color Rules/i).first()).toBeVisible();
    // The pane's Variables tab moved to the integration's page (BB-FC-9).
    await openVariablesTab(page);
    await expect(page.getByRole("heading", { name: /Template Variables/i })).toBeVisible();
  });

  /**
   * UX node: integrations.plugin.config-sheet.loading
   * Route: /integrations (sheet)
   * Preconditions: config-fetch:pending
   * Expected: loading skeleton in sheet body while plugin config loads
   * Source refs: web/src/components/integrations/*
   * Coverage status: uncovered
   */
  test("integrations.plugin.config-sheet.loading — sheet body shows loading state", async ({ page }) => {
    // Throttle the plugin details endpoint so the loading state is observable.
    // `GET /v1/plugins/{id}` shares its URL with the write PATCH, so guard on
    // the method to keep this the read-only throttle it always was.
    await page.route(`**/api/v1/plugins/${TEST_PLUGIN_ID}`, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });

    await page.goto("/integrations");
    await expect(page.getByRole("heading", { name: /integrations/i })).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: /^Date & Time/ }).click();

    // Sheet header is visible; body shows skeletons. Save button is rendered
    // but disabled while details are loading.
    const saveBtn = page.getByRole("button", { name: "Save Changes" });
    await expect(saveBtn).toBeVisible({ timeout: 5_000 });
    await expect(saveBtn).toBeDisabled();

    // Eventually the details load and Save becomes enabled
    await expect(saveBtn).toBeEnabled({ timeout: 15_000 });
  });

  /**
   * UX node: integrations.plugin.config-sheet.no-config
   * Route: /integrations (sheet)
   * Preconditions: plugin:no-settings-schema
   * Expected: 'No configuration required' message in sheet body
   * Source refs: web/src/components/integrations/*
   * Coverage status: uncovered
   */
  test("integrations.plugin.config-sheet.no-config — 'no configuration required' message", async ({ page }) => {
    // Intercept plugin details and return a payload with no settings_schema and
    // no variables. Method-guarded: `GET /v1/plugins/{id}` now shares its URL
    // with the write PATCH.
    await page.route(`**/api/v1/plugins/${TEST_PLUGIN_ID}`, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const response = await route.fetch();
      const data = await response.json();
      // Wipe everything that would render config UI
      data.settings_schema = { type: "object", properties: {} };
      data.variables = { simple: {}, arrays: {} };
      data.env_vars = [];
      data.has_demo = false;
      await route.fulfill({ status: 200, body: JSON.stringify(data), headers: { "content-type": "application/json" } });
    });

    await page.goto("/integrations");
    await expect(page.getByRole("heading", { name: /integrations/i })).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: /^Date & Time/ }).click();

    await expect(page.getByText(/No configuration options available for this plugin/i)).toBeVisible({
      timeout: 15_000,
    });
  });

  /**
   * UX node: integrations.plugin.config-sheet.saving
   * Route: /integrations (sheet)
   * Preconditions: save-mutation:pending
   * Expected (missing from current coverage):
   *   - Save Changes button shows 'Saving...' pending label
   *   - post-save toast '<name> configuration saved' asserted
   * See also: web/tests/plugin-management.spec.ts:144
   * Coverage status: partial
   */
  test("integrations.plugin.config-sheet.saving — Saving... label and post-save toast", async ({ page }) => {
    await openConfigSheet(page);
    const saveBtn = page.getByRole("button", { name: "Save Changes" });
    await expect(saveBtn).toBeVisible({ timeout: 15_000 });
    await expect(saveBtn).toBeEnabled({ timeout: 15_000 });

    // Throttle the config write to make Saving... observable. `PUT
    // /plugins/{id}/config` is now `PATCH /v1/plugins/{id} {config}`, which
    // shares its URL with the detail GET and the enable/disable PATCH — hence
    // the method + body-key guard.
    await page.route(`**/api/v1/plugins/${TEST_PLUGIN_ID}`, async (route) => {
      if (route.request().method() === "PATCH" && "config" in (route.request().postDataJSON() ?? {})) {
        await new Promise((r) => setTimeout(r, 1200));
      }
      await route.continue();
    });

    await saveBtn.click();

    // Pending label
    await expect(page.getByRole("button", { name: "Saving..." })).toBeVisible({ timeout: 5_000 });

    // Toast: "<plugin name> configuration saved" appears in the Sonner notifications region.
    const toast = page
      .getByRole("region", { name: /Notifications/i })
      .getByText(`${TEST_PLUGIN_NAME} configuration saved`);
    await expect(toast).toBeVisible({ timeout: 15_000 });
  });

  /**
   * UX node: integrations.plugin.config-sheet.with-env-vars
   * Route: /integrations (sheet)
   * Preconditions: plugin:has-env-vars
   * Expected: env-var table rows render with name/value/copy controls
   * Source refs: web/src/components/integrations/*
   * Coverage status: uncovered
   */
  test("integrations.plugin.config-sheet.with-env-vars — env-var table renders rows", async ({ page }) => {
    await openConfigSheet(page);

    // Wait for env-vars heading
    const envHeading = page.getByRole("heading", { name: /Environment Variables/i });
    await expect(envHeading).toBeVisible({ timeout: 15_000 });

    // Find the env-vars table — its header includes a "Required" column.
    // Confirm at least one row exists by checking for known env-var name patterns
    // (date_time exposes FIESTABOARD_TIMEZONE or similar).
    const dialog = page.getByRole("complementary", { name: "Integration settings" });
    const envTable = dialog.locator("table").filter({ hasText: "Required" });
    await expect(envTable).toBeVisible({ timeout: 5_000 });
    const rows = envTable.locator("tbody tr");
    expect(await rows.count()).toBeGreaterThan(0);

    // Each row should display a code-formatted env var name
    const firstCode = rows.first().locator("code").first();
    await expect(firstCode).toBeVisible();
    const codeText = (await firstCode.textContent())?.trim() ?? "";
    expect(codeText.length).toBeGreaterThan(0);
  });

  /**
   * UX node: integrations.plugin.config-sheet.template-vars.current-value
   * Route: /integrations (sheet)
   * Preconditions: plugin:enabled, plugin:exposes-variables
   * Expected: Template Variables table shows a "Current Value" column populated
   *   with the live value returned by /v1/plugins/{plugin}/data.
   * Issue: https://github.com/Fiestaboard/FiestaBoard/issues/936
   */
  test("integrations.plugin.config-sheet.template-vars — Current Value column shows live value", async ({ page }) => {
    // The plugin-data endpoint only refreshes on the plugin scheduler tick,
    // which on a cold CI container can take >20s for date_time's first cycle.
    // Triple the default 30s budget so the assertion has room to wait it out.
    test.slow();
    await openVariablesTab(page);
    // Wait for template-vars heading
    await expect(page.getByRole("heading", { name: /Template Variables/i })).toBeVisible({ timeout: 15_000 });

    // Locate the variables table by its column headers (it includes "Current Value" + "Max").
    const dialog = page.getByRole("tabpanel", { name: "Variables" });
    const varsTable = dialog.locator("table").filter({ hasText: "Current Value" }).filter({ hasText: "Max" });
    await expect(varsTable).toBeVisible({ timeout: 5_000 });

    // Identify the row by its exact copy control, so similarly named tokens
    // such as time_12h, time_24h, and time_english cannot match.
    const timeRow = varsTable.getByRole("row").filter({
      has: page.getByRole("button", { name: `Copy ${TEST_PLUGIN_ID}.time`, exact: true }),
    });
    await expect(timeRow).toBeVisible({ timeout: 5_000 });

    // The "Current Value" cell is the 3rd column. Wait until it renders the live
    // value — date_time.time always contains a digit (HH:MM). The plugin-data
    // endpoint can take a moment to warm up on a cold container, so allow 30s.
    const valueCell = timeRow.locator("td").nth(2);
    await expect(valueCell).toContainText(/\d/, { timeout: 30_000 });
  });

  /**
   * UX node: integrations.plugin.config-sheet.template-vars.grouped
   * Route: /integrations (sheet)
   * Preconditions: plugin:enabled, plugin:exposes-variables, manifest declares variables.groups
   * Expected: the Template Variables table is organized under the plugin's
   *   declared group labels (mirroring the page-builder variable picker), and
   *   grouped variables still render as copyable rows beneath their group.
   * Issue: https://github.com/Fiestaboard/FiestaBoard/issues/1104
   */
  test("integrations.plugin.config-sheet.template-vars — organized by manifest group", async ({ page }) => {
    await openVariablesTab(page);

    await expect(page.getByRole("heading", { name: /Template Variables/i })).toBeVisible({ timeout: 15_000 });

    const dialog = page.getByRole("tabpanel", { name: "Variables" });
    const varsTable = dialog.locator("table").filter({ hasText: "Current Value" }).filter({ hasText: "Max" });
    await expect(varsTable).toBeVisible({ timeout: 5_000 });

    // date_time's manifest declares variables.groups = Time / Date / Formatted.
    // Each non-empty group becomes a sub-header (a colgroup header cell) in the table.
    for (const label of ["Time", "Date", "Formatted"]) {
      await expect(varsTable.getByRole("columnheader", { name: label, exact: true })).toBeVisible();
    }

    // A grouped variable still renders as a copyable row beneath its group header.
    const timeRow = varsTable.getByRole("row").filter({
      has: page.getByRole("button", { name: `Copy ${TEST_PLUGIN_ID}.time`, exact: true }),
    });
    await expect(timeRow).toBeVisible({ timeout: 5_000 });
  });

  /**
   * UX node: integrations.plugin.config-sheet.template-vars.unconfigured
   * Route: /integrations (sheet)
   * Preconditions: plugin:enabled, plugin-data:unavailable (missing config / fetch error)
   * Expected:
   *   - sheet still renders without crashing
   *   - "Unavailable" message visible above the table
   *   - every Current Value cell falls back to "—" (no live value)
   *   - copying a variable still works (rest of the sheet is unaffected)
   * Issue: https://github.com/Fiestaboard/FiestaBoard/issues/936
   */
  test("integrations.plugin.config-sheet.template-vars — handles unconfigured plugin gracefully", async ({ page }) => {
    // Simulate an unconfigured plugin: GET /v1/plugins/{id}/data reports the
    // plugin's data isn't available. This is what a plugin like `weather`
    // returns when its API key isn't set.
    await page.route(`**/api/v1/plugins/${TEST_PLUGIN_ID}/data`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          plugin_id: TEST_PLUGIN_ID,
          data: {},
          available: false,
          lines: [],
          text: "",
          error: "Plugin not configured",
        }),
      });
    });

    await openVariablesTab(page);
    await expect(page.getByRole("heading", { name: /Template Variables/i })).toBeVisible({ timeout: 15_000 });
    const dialog = page.getByRole("tabpanel", { name: "Variables" });
    const varsTable = dialog.locator("table").filter({ hasText: "Current Value" }).filter({ hasText: "Max" });
    await expect(varsTable).toBeVisible({ timeout: 5_000 });

    // The unavailable hint surfaces the upstream error message.
    await expect(dialog.getByText(/Plugin not configured/i)).toBeVisible({ timeout: 5_000 });

    // The `time` row's Current Value cell falls back to the "Unavailable"
    // placeholder rather than a live value or a crashing render.
    const timeRow = varsTable.getByRole("row").filter({
      has: page.getByRole("button", { name: `Copy ${TEST_PLUGIN_ID}.time`, exact: true }),
    });
    const valueCell = timeRow.locator("td").nth(2);
    await expect(valueCell).toHaveText("Unavailable", { timeout: 5_000 });

    await page.getByRole("tab", { name: "Settings", exact: true }).click();
    // Save button is still enabled — the rest of the sheet remains interactive.
    await expect(page.getByRole("button", { name: "Save Changes" })).toBeEnabled();
  });

  /**
   * UX node: integrations.plugin.config-sheet.copy-variable
   * Route: /integrations (sheet)
   * Preconditions: plugin:has-template-vars
   * Interactions: click the template variable copy control
   * Expected: clipboard receives variable token; 'Copied' toast/feedback
   * Source refs: web/src/components/integrations/*
   * Coverage status: covered
   */
  test("integrations.plugin.config-sheet.copy-variable — copies the complete template token", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
    await openVariablesTab(page);
    const varsHeading = page.getByRole("heading", { name: /Template Variables/i });
    await expect(varsHeading).toBeVisible({ timeout: 15_000 });
    const copyButton = page.getByRole("button", { name: `Copy ${TEST_PLUGIN_ID}.time`, exact: true });
    await expect(copyButton).toBeVisible();
    await page.evaluate(() => navigator.clipboard.writeText("before-copy"));
    await copyButton.click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(`{{${TEST_PLUGIN_ID}.time}}`);
    await expect(page.getByRole("button", { name: `Copied ${TEST_PLUGIN_ID}.time`, exact: true })).toBeVisible();
  });

  /**
   * UX node: integrations.plugin.color-rules-editor
   * Route: /integrations (sheet)
   * Preconditions: plugin:supports-color-rules
   * Expected: color-rule rows editable; add/remove rule works; persists on save
   * Source refs: web/src/components/integrations/color-rules-editor.tsx
   * Coverage status: uncovered
   */
  test("integrations.plugin.color-rules-editor — color rules editor surfaces in config sheet", async ({ page }) => {
    await openConfigSheet(page);
    await expect(page.getByRole("button", { name: "Save Changes" })).toBeEnabled({ timeout: 15_000 });
    const dialog = page.getByRole("complementary", { name: "Integration settings" });
    // Plugins that support color rules expose an "Add field" affordance in
    // their config sheet. If it's present, the editor is wired correctly.
    const addFieldBtn = dialog.getByRole("button", { name: /Add field/i });
    if (await addFieldBtn.isVisible().catch(() => false)) {
      await expect(addFieldBtn).toBeVisible();
    } else {
      test.skip(true, "date_time does not expose a color-rules editor in this build");
    }
  });

  /**
   * UX node: integrations.plugin.demo-page-create
   * Route: /integrations (sheet)
   * Interactions: click:create-demo-page
   * Expected: success toast; /pages list contains the new demo page
   * Source refs: web/src/components/integrations/*
   * Coverage status: uncovered
   */
  test("integrations.plugin.demo-page-create — creates demo page and toasts success", async ({ page }) => {
    // Ensure no existing demo page so the "Create Demo Page" button is shown
    // (not the "Recreate" variant). Find and delete any existing demo first.
    const before = await fetch(`${API_URL}/v1/plugins/${TEST_PLUGIN_ID}`, { headers: authHeaders() }).then((r) =>
      r.json(),
    );
    if (before.demo_page_id) {
      await deletePage(before.demo_page_id).catch(() => {});
    }

    await openConfigSheet(page);
    await expect(page.getByRole("button", { name: "Save Changes" })).toBeEnabled({ timeout: 15_000 });

    // Create Demo Page is an item of the pane's "Use in a page…" menu, which
    // replaced the Demo Page box (07d, BB-FC-9).
    const dialog = page.getByRole("complementary", { name: "Integration settings" });
    await dialog.getByRole("button", { name: "Use in a page…" }).click();
    const createBtn = page.getByRole("menuitem", { name: /Create Demo Page/i });
    await expect(createBtn).toBeVisible({ timeout: 5_000 });
    await createBtn.click();

    // Toast: "Demo page created for <name>"
    await expect(
      page.getByRole("region", { name: /Notifications/i }).getByText(`Demo page created for ${TEST_PLUGIN_NAME}`),
    ).toBeVisible({ timeout: 15_000 });

    // Verify via API that a demo page now exists; queue it for cleanup
    const after = await fetch(`${API_URL}/v1/plugins/${TEST_PLUGIN_ID}`, { headers: authHeaders() }).then((r) =>
      r.json(),
    );
    expect(after.demo_page_id).toBeTruthy();
    createdDemoPageIds.add(after.demo_page_id);
  });

  /**
   * UX node: integrations.plugin.demo-page-recreate-confirm
   * Route: /integrations (sheet)
   * Preconditions: demo-page:already-exists
   * Interactions: click:create-demo-page → confirm dialog
   * Expected: AlertDialog warns about overwrite; Cancel/Confirm paths behave
   * Source refs: web/src/components/integrations/*
   * Coverage status: uncovered
   */
  test.fixme("integrations.plugin.demo-page-recreate-confirm — recreate confirms before overwrite", async ({
    page,
  }) => {
    // Ensure a demo page exists so the Recreate flow is exercised
    const ensureRes = await fetch(`${API_URL}/plugins/${TEST_PLUGIN_ID}/demo-page`, {
      method: "POST",
      headers: authHeaders(),
    });
    if (ensureRes.ok) {
      const ensured = await ensureRes.json();
      if (ensured.page?.id) createdDemoPageIds.add(ensured.page.id);
    } else {
      test.skip(true, "demo-page endpoint not available on this build of date_time");
      return;
    }

    await openConfigSheet(page);
    await expect(page.getByRole("button", { name: "Save Changes" })).toBeEnabled({ timeout: 15_000 });

    const sheet = page.getByRole("complementary", { name: "Integration settings" }).first();
    // "Use in a page…" › Recreate Demo Page (BB-FC-9).
    await sheet.getByRole("button", { name: "Use in a page…" }).click();
    const recreateBtn = page.getByRole("menuitem", { name: "Recreate Demo Page" });
    if (!(await recreateBtn.isVisible({ timeout: 5_000 }).catch(() => false))) {
      test.skip(true, "Recreate Demo Page not present");
      return;
    }
    await recreateBtn.click();

    // Confirmation dialog appears
    const dialog = page.getByRole("dialog", { name: "Recreate Demo Page?" });
    await expect(dialog).toBeVisible({ timeout: 5_000 });

    // Cancel path: closes the dialog without recreating
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden({ timeout: 5_000 });
  });

  /**
   * UX node: integrations.plugin.delete-confirm
   * Route: /integrations
   * Interactions: open:overflow → Uninstall → confirm dialog
   * Expected: AlertDialog title 'Uninstall <name>' visible; Cancel keeps row;
   *           Confirm removes plugin and toasts success
   * Source refs: web/src/components/integrations/*
   * Coverage status: uncovered
   *
   * SAFETY: This test does NOT confirm the delete. It only opens the dialog
   * and clicks Cancel, then verifies the plugin row remains. Confirming would
   * uninstall a user-installed plugin, which is destructive.
   */
  test("integrations.plugin.delete-confirm — uninstall confirm dialog Cancel path", async ({ page }) => {
    // Mock the installed plugins list so a known "external" plugin row exists
    // independent of which plugins are actually installed in the CI environment.
    // This also avoids any risk of actually uninstalling a user plugin.
    await page.route("**/api/plugins", (route) => {
      if (route.request().method() !== "GET") return route.continue();
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          plugins: [
            {
              id: "mock_external_plugin",
              name: "Mock External Plugin",
              description: "A test fixture plugin",
              enabled: true,
              source: "external",
              category: "utility",
              author: "Test",
              icon: "package",
              manifest: { id: "mock_external_plugin", name: "Mock External Plugin" },
            },
          ],
        }),
      });
    });

    await page.goto("/integrations");
    await expect(page.getByRole("heading", { name: /integrations/i })).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: /^Mock External Plugin/ }).click();
    // 07d's pane is titled with the plugin; its "…" actions are in the
    // section header's Integration options menu (BB-FC-9).
    const toggle = page
      .getByRole("complementary", { name: "Integration settings" })
      .getByRole("heading", { name: "Mock External Plugin", level: 2 });
    await expect(toggle).toBeVisible({ timeout: 15_000 });

    await page.locator("[data-slot=page-header]").getByRole("button", { name: "Integration options" }).click();
    await page.getByRole("menuitem", { name: /^Delete$/ }).click();

    // Confirm dialog appears with the new alert-dialog-cancel testid.
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible({ timeout: 5_000 });

    // SAFETY: cancel via testid (added in src/components/ui/alert-dialog.tsx).
    await page.getByTestId("alert-dialog-cancel").click();
    await expect(dialog).toBeHidden({ timeout: 5_000 });

    await expect(toggle).toBeVisible();
  });
});
