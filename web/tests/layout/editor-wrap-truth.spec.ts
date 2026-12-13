import { mkdir } from "node:fs/promises";
import path from "node:path";

import { expect, type Page, test } from "@playwright/test";

import { kitchenMorning, mockHub } from "./creator-ide-hub";

// FABLE-WALK-2 W-1 / FABLE-WALK-3 X-1: Wrap pushes the lines below down and
// is disabled only on a full board, and a wrap that runs off the last row is a
// Problem in the H4 family:
// the card, the Console and the state line's count say the same thing.
// W-3: the first save's "Saved to Pages" toast follows the editor's
// bottom-right toast rule (UX-8-2), clear of Export · Save · Show now.

const LUNCH = "LUNCH AT NOON TODAY FOR EVERYONE IN THE OFFICE"; // 46 columns: 3 rows at 22
const PAST = "Line 5 wraps past the board's 6 rows · 1 row won't show";

/** The saved page holds LUNCH on row 5; the hub answers validate as the engine does. */
async function openLunchPage(page: Page, { wrapped }: { wrapped: boolean }) {
  await mockHub(page, { notScheduled: true });
  const lunch = {
    ...kitchenMorning,
    template: ["", "", "", "HELLO WORLD", LUNCH, ""],
    line_metadata: Array.from({ length: 6 }, (_, index) => ({ alignment: "left", wrap: wrapped && index === 4 })),
  };
  await page.route(
    (url) => url.pathname === `/api/v1/pages/${kitchenMorning.id}`,
    (route) => route.fulfill({ json: lunch }),
  );
  await page.route(
    (url) => url.pathname === "/api/templates/validate",
    (route) => {
      const body = route.request().postDataJSON() as { line_metadata?: { wrap?: boolean }[] };
      const wraps = body.line_metadata?.[4]?.wrap === true;
      route.fulfill({
        json: {
          valid: false,
          rows: 6,
          cols: 22,
          errors: [
            wraps
              ? { line: 5, column: 0, code: "beyond_board", message: PAST, max_length: null }
              : {
                  line: 5,
                  column: 22,
                  code: "line_too_long",
                  message: "Line may be too long (up to 46 chars, max 22)",
                  max_length: 46,
                },
          ],
        },
      });
    },
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");
}

const card = (page: Page) => page.locator('[data-slot="line-overflow-warnings"] [data-slot="editor-warning"]');

const KITCHEN_LONG = "THIS LINE IS MUCH TOO LONG FOR THE KITCHEN"; // 42 columns: 2 rows at 22

interface ValidateBody {
  template: string[];
  line_metadata?: { wrap?: boolean }[];
}

/**
 * The saved page holds these rows; the hub answers validate as the engine
 * measures plain text: a line past 22 columns that does not wrap is cut.
 * Returns every validate body the editor sent, newest last.
 */
async function openPage(page: Page, template: string[]): Promise<ValidateBody[]> {
  await mockHub(page, { notScheduled: true });
  const saved = {
    ...kitchenMorning,
    template,
    line_metadata: template.map(() => ({ alignment: "left", wrap: false })),
  };
  await page.route(
    (url) => url.pathname === `/api/v1/pages/${kitchenMorning.id}`,
    (route) => route.fulfill({ json: saved }),
  );
  const bodies: ValidateBody[] = [];
  await page.route(
    (url) => url.pathname === "/api/templates/validate",
    (route) => {
      const body = route.request().postDataJSON() as ValidateBody;
      bodies.push(body);
      const errors = body.template.flatMap((line, i) =>
        line.length > 22 && !body.line_metadata?.[i]?.wrap
          ? [{ line: i + 1, column: 22, code: "line_too_long", message: "Line too long", max_length: line.length }]
          : [],
      );
      route.fulfill({ json: { valid: errors.length === 0, rows: 6, cols: 22, errors } });
    },
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/edit/kitchen-morning" })}`);
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");
  return bodies;
}

// FABLE-WALK-3 X-1: Wrap pushes, as in Docs. Wrapping line 1 above a line of
// text inserts a blank row under it and drops a trailing one, as one undo step.
test("Wrap line 1 pushes the lines below down, loses no text, and one undo restores (X-1)", async ({
  page,
}, testInfo) => {
  const template = [KITCHEN_LONG, "LUNCH AT NOON", "", "BACK BY 2", "", ""];
  const bodies = await openPage(page, template);
  await expect(card(page)).toContainText("“…LONG FOR THE KITCHEN” won’t show");
  await expect(card(page)).toContainText("42 of 22 columns · 20 cut off");
  await expect(card(page).getByText("Moves lines 2–4 down one row")).toBeVisible();
  // The cut text is underlined where it is typed.
  await expect(page.locator('[data-slot="overflow-cut"]')).toHaveText("LONG FOR THE KITCHEN");
  // FABLE-2680: it soft-wraps with its row, never nowrap.
  const [cutSpace, rowSpace] = await Promise.all([
    page.locator('[data-slot="overflow-cut"]').evaluate((el) => getComputedStyle(el).whiteSpace),
    page
      .locator(".ProseMirror p")
      .first()
      .evaluate((el) => getComputedStyle(el).whiteSpace),
  ]);
  expect(cutSpace).toBe(rowSpace);
  expect(cutSpace).not.toBe("nowrap");
  const shots = process.env.W3A1_SHOTS || testInfo.outputPath("shots");
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, "x1-wrap-before-1440.png") });

  const countBefore = (await page.getByTestId("template-line-count").textContent()) ?? "";
  await card(page).getByRole("button", { name: "Wrap line 1" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Line 1 wrapped" })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  const wrapped = [KITCHEN_LONG, "", "LUNCH AT NOON", "", "BACK BY 2", ""];
  await expect.poll(() => bodies.at(-1)?.template).toEqual(wrapped);
  expect(bodies.at(-1)?.line_metadata?.[0]?.wrap).toBe(true);
  await expect(page.locator('[data-slot="overflow-cut"]')).toHaveCount(0);
  // Y-7 (451:73581): the line draws its two board rows; the row it flows into
  // is not numbered; LUNCH sits on the board's row 3; the count says so.
  await expect(page.locator('[data-slot="board-break"]')).toHaveCount(1);
  const numbers = await page
    .locator('[data-slot="template-line-numbers"] > *')
    .evaluateAll((rows) => rows.map((row) => (row.firstChild?.textContent ?? "").trim()));
  expect(numbers).toEqual(["1", "", "3", "4", "5", "6"]);
  await expect(page.getByTestId("template-line-count")).toContainText("4 lines · 5 of 6 rows");
  const tops = await page
    .locator(".ProseMirror p")
    .first()
    .evaluate((p) => {
      const lunch = [...p.childNodes].find((node) => node.textContent?.includes("LUNCH"))!;
      const range = document.createRange();
      range.selectNodeContents(lunch);
      return [p.getBoundingClientRect().top, range.getBoundingClientRect().top];
    });
  expect(Math.round((tops[1] - tops[0]) / 24)).toBe(2);
  await expect(page.getByTestId("template-row-wraps")).toHaveCount(0);
  await page.screenshot({ path: path.join(shots, "x1-wrap-after-1440.png") });

  // One undo step: the rows and the wrap come back together.
  await page.locator(".ProseMirror").first().focus();
  await page.keyboard.press("ControlOrMeta+z");
  // Read the editor, not the last validate request: the check for the restored rows is
  // the page's first check, which React Query still holds (30 s), so whether the undo
  // sends a new one depends on timing; run alone the undo sent none and the last
  // body stayed the wrapped one (FABLE-2693).
  await expect(card(page)).toContainText("“…LONG FOR THE KITCHEN” won’t show");
  await expect(card(page).getByText("Moves lines 2–4 down one row")).toBeVisible();
  await expect(page.locator('[data-slot="board-break"]')).toHaveCount(0);
  await expect
    .poll(() =>
      page
        .locator('[data-slot="template-line-numbers"] > *')
        .evaluateAll((rows) => rows.map((row) => (row.firstChild?.textContent ?? "").trim())),
    )
    .toEqual(["1", "2", "3", "4", "5", "6"]);
  await expect(page.getByTestId("template-line-count")).toHaveText(countBefore);
  const text = await page.locator(".ProseMirror").first().innerText();
  // Zero-width spaces are the editor's caret anchors, not text.
  expect(text.split("\n").map((row) => row.replace(/\u200b/g, "").trim())).toEqual(template);
});

test("Wrap is disabled only when the board is full, with the reason (X-1)", async ({ page }, testInfo) => {
  await openPage(page, [KITCHEN_LONG, "B", "C", "D", "E", "F"]);
  const wrap = card(page).getByRole("button", { name: "Wrap line 1" });
  await expect(wrap).toBeDisabled();
  await expect(wrap).toHaveAccessibleDescription("Kitchen board has 6 rows · this needs 7");
  const shots = process.env.W3A1_SHOTS || testInfo.outputPath("shots");
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, "x1-wrap-full-1440.png") });
});

// FABLE-2680 M1: Wrap all never gives a second line the row the first wrap takes.
test("Wrap all that fit counts the row the first wrap takes (FABLE-2680 M1)", async ({ page }) => {
  const dinner = "DINNER IS AT SIX IN THE DINING ROOM";
  const bodies = await openPage(page, [KITCHEN_LONG, "LUNCH AT NOON", dinner, "D", "E", ""]);
  await expect(card(page).getByText("1 of 2 fit · 1 row moves down")).toBeVisible();
  await card(page).getByRole("button", { name: "Wrap all that fit" }).click();
  await expect.poll(() => bodies.at(-1)?.template).toEqual([KITCHEN_LONG, "", "LUNCH AT NOON", dinner, "D", "E"]);
  // Line 1 keeps its second row; the line that no longer fits says why.
  await expect(card(page).getByRole("button", { name: "Wrap line 4" })).toBeDisabled();
  await expect(card(page).getByRole("button", { name: "Wrap line 4" })).toHaveAccessibleDescription(
    "Kitchen board has 6 rows · this needs 7",
  );
});

// FABLE-2680 M2: Plain mode has no rich editor; the host's rows take the same plan.
test("in Plain, Wrap line 1 pushes the lines below down as the card says (FABLE-2680 M2)", async ({ page }) => {
  const bodies = await openPage(page, [KITCHEN_LONG, "LUNCH AT NOON", "", "BACK BY 2", "", ""]);
  await page
    .getByRole("radio", { name: "Plain" })
    .or(page.getByRole("button", { name: "Plain" }))
    .first()
    .click();
  await expect(page.locator(".ProseMirror")).toHaveCount(0);
  await expect(card(page).getByText("Moves lines 2–4 down one row")).toBeVisible();
  await card(page).getByRole("button", { name: "Wrap line 1" }).click();
  await expect.poll(() => bodies.at(-1)?.template).toEqual([KITCHEN_LONG, "", "LUNCH AT NOON", "", "BACK BY 2", ""]);
  expect(bodies.at(-1)?.line_metadata?.[0]?.wrap).toBe(true);
  await expect(card(page)).toHaveCount(0);
});

// FABLE-WALK-4 Y-7 overrules FABLE-2680 M3 (a line with variables could not
// push the text under it): it plans from the width the card prints, so Wrap
// pushes the line under it down, loses nothing, and one undo restores.
test("Wrap on a line with variables pushes the line under it, as one undo step (Y-7)", async ({ page }) => {
  const VARIABLE = "TODAY IS {{date_time.day_of_week}} AND THE KITCHEN IS OPEN LATE";
  const template = [VARIABLE, "LUNCH AT NOON", "", "", "", ""];
  const bodies = await openPage(page, template);
  const wrap = card(page).getByRole("button", { name: "Wrap line 1" });
  await expect(wrap).toBeEnabled();
  await expect(card(page).getByText("Moves line 2 down 2 rows")).toBeVisible();
  await wrap.click();
  await expect.poll(() => bodies.at(-1)?.template).toEqual([VARIABLE, "", "", "LUNCH AT NOON", "", ""]);
  await expect.poll(() => bodies.at(-1)?.line_metadata?.[0]?.wrap).toBe(true);
  await page.locator(".ProseMirror").first().focus();
  await page.keyboard.press("ControlOrMeta+z");
  // Cached validate (30 s) for the original rows: the card is the evidence, not a new request.
  await expect(card(page).getByText("Moves line 2 down 2 rows")).toBeVisible();
  await expect(card(page).getByRole("button", { name: "Wrap line 1" })).toBeEnabled();
});

// FABLE-WALK-4 Y-1: the cut mark follows the board, not the characters typed.
test("typed syntax the board shows whole gets no cut mark (Y-1)", async ({ page }) => {
  await openPage(page, ["", "", "", "", "", ""]);
  const editor = page.locator(".ProseMirror").first();
  await editor.click();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.type("YEAR {{date_time.year}} OK");
  await expect(editor).toContainText("YEAR");
  await expect(card(page)).toHaveCount(0);
  await expect(page.locator('[data-slot="overflow-cut"]')).toHaveCount(0);
});

test("a wrap past the last row is one problem, in the same words everywhere (W-1)", async ({ page }, testInfo) => {
  await openLunchPage(page, { wrapped: true });
  // The H4 card: the Console's kind as its badge, the hub's words as its title.
  await expect(card(page)).toHaveCount(1);
  await expect(card(page)).toContainText("Past the last row");
  await expect(card(page)).toContainText(PAST);
  // The state line counts it.
  const status = page.locator('[data-slot="preview-status"]');
  await expect(status.getByRole("button", { name: "1 problem" })).toBeVisible();
  // The Console lists it in the same words.
  const consoleRegion = page.getByRole("region", { name: "Console" });
  await expect(consoleRegion).not.toContainText("No problems");
  await status.getByRole("button", { name: "1 problem" }).click();
  await expect(consoleRegion.getByRole("tab", { name: "Problems 1" })).toBeVisible();
  // Y-8 (FABLE-WALK-4, Figma 452:73710): the card owns it; the Console points up
  // to it instead of listing it again in its own words.
  await expect(consoleRegion.getByRole("button", { name: "1 problem above" })).toBeVisible();
  await expect(consoleRegion.getByRole("listitem")).toHaveCount(0);
  const shots = process.env.W3A1_SHOTS || testInfo.outputPath("shots");
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, "wrap-past-board-1440.png") });
});

// FABLE-2659 / OPUS-2662 S1: a wrap a line below stops short is the same one
// problem as a wrap past the board, named for what happened (wrap_stopped).
// FABLE-WALK-5 Z-5 (464:75980) changed the card's words: it now says what the
// board does not show and offers the wrap again; the Console still counts it
// as the one problem the card owns.
test("a wrap cut short by the line below is one problem, carded with what won't show", async ({ page }, testInfo) => {
  const STOPPED = "Line 5 wraps into line 6 · 2 rows won't show";
  await openLunchPage(page, { wrapped: true });
  // FOOTER on row 6 stops LUNCH's wrap after one row; the hub says so.
  await page.route(
    (url) => url.pathname === `/api/v1/pages/${kitchenMorning.id}`,
    (route) =>
      route.fulfill({
        json: {
          ...kitchenMorning,
          template: ["", "", "", "HELLO WORLD", LUNCH, "FOOTER"],
          line_metadata: Array.from({ length: 6 }, (_, index) => ({ alignment: "left", wrap: index === 4 })),
        },
      }),
  );
  await page.route(
    (url) => url.pathname === "/api/templates/validate",
    (route) =>
      route.fulfill({
        json: {
          valid: false,
          rows: 6,
          cols: 22,
          errors: [{ line: 5, column: 0, code: "wrap_stopped", message: STOPPED, max_length: null }],
        },
      }),
  );
  await page.reload();
  await expect(page.getByRole("textbox", { name: /page name/i })).toHaveValue("Kitchen morning");

  await expect(card(page)).toHaveCount(1);
  await expect(card(page)).toContainText("Wrap cut short · “EVERYONE IN THE OFFICE” won’t show");
  await expect(card(page)).toContainText("Line 5 needs 3 rows and has 1");
  await expect(card(page)).not.toContainText("Past the last row");
  await expect(card(page).getByRole("button", { name: "Wrap line 5 again" })).toBeVisible();
  const status = page.locator('[data-slot="preview-status"]');
  await expect(status.getByRole("button", { name: "1 problem" })).toBeVisible();
  await status.getByRole("button", { name: "1 problem" }).click();
  const consoleRegion = page.getByRole("region", { name: "Console" });
  await expect(consoleRegion.getByRole("tab", { name: "Problems 1" })).toBeVisible();
  // Y-8 (FABLE-WALK-4, Figma 452:73710): the card owns it; the Console points up
  // to it instead of listing it again in its own words.
  await expect(consoleRegion.getByRole("button", { name: "1 problem above" })).toBeVisible();
  await expect(consoleRegion.getByRole("listitem")).toHaveCount(0);
  const shots = process.env.W3A1_SHOTS || testInfo.outputPath("shots");
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, "wrap-stopped-1440.png") });
});

for (const width of [1440, 1024, 390]) {
  test(`${width}px: the first save's toast sits bottom-right, clear of the header actions (W-3)`, async ({
    page,
  }, testInfo) => {
    await mockHub(page, { noProblems: true });
    await page.setViewportSize({ width, height: width >= 1440 ? 900 : width >= 1024 ? 768 : 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/new" })}`);
    const editor = page.locator(".ProseMirror").first();
    await expect(editor).toBeVisible();
    await page.getByRole("textbox", { name: /page name/i }).fill("Kitchen morning");
    await editor.click();
    await page.keyboard.type("HELLO");
    await page.getByRole("button", { name: /save page/i }).click();

    const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Saved to Pages" });
    await expect(toast).toBeVisible();
    const toaster = page.locator("[data-sonner-toaster]").filter({ has: toast });
    await expect(toaster).toHaveAttribute("data-y-position", "bottom");
    await expect(toaster).toHaveAttribute("data-x-position", "right");
    // Settled (no motion), it sits low and over none of the header's (or phone toolbar's) actions.
    await expect
      .poll(async () => {
        const box = (await toast.boundingBox())!;
        return box.y + box.height;
      })
      .toBeGreaterThan((width >= 1440 ? 900 : width >= 1024 ? 768 : 844) * 0.6);
    const header = page.locator('[data-slot="card-header"]').first();
    // The header turns into a saved page's (Save & update board) about half a
    // second after the save, later on a slow runner: measure the header it
    // settles on, and read every action's box and name in one pass, so a
    // re-render between reads cannot point a locator at another button or none
    // (#2699: innerText waited 30 s on a header button that had gone).
    await expect(header.getByRole("button", { name: /save & update board/i })).toBeVisible();
    const toastBox = (await toast.boundingBox())!;
    const actions = await page.evaluate(
      ({ phone }) => {
        const scopes = [document.querySelector('[data-slot="card-header"]')];
        // On a phone the editor's touch toolbar sits at the bottom: the toast rises above it.
        if (phone) scopes.push([...document.querySelectorAll('[data-slot="editor-toolbar"]')].at(-1) ?? null);
        return scopes.flatMap((scope) =>
          [...(scope?.querySelectorAll("button") ?? [])]
            .filter((button) => button.getClientRects().length > 0)
            .map((button) => ({
              name: button.getAttribute("aria-label") ?? button.textContent?.trim() ?? "",
              box: button.getBoundingClientRect().toJSON() as DOMRect,
            })),
        );
      },
      { phone: width < 768 },
    );
    if (width < 768) await expect(page.locator('[data-slot="editor-toolbar"]').last()).toBeVisible();
    expect(actions.length).toBeGreaterThan(0);
    for (const { name, box } of actions) {
      const overlaps =
        box.x < toastBox.x + toastBox.width &&
        toastBox.x < box.x + box.width &&
        box.y < toastBox.y + toastBox.height &&
        toastBox.y < box.y + box.height;
      expect(overlaps, `toast covers ${name}`).toBe(false);
    }
    const shots = process.env.W3A1_SHOTS || testInfo.outputPath("shots");
    await mkdir(shots, { recursive: true });
    await page.screenshot({ path: path.join(shots, `saved-toast-${width}.png`) });
  });
}

// FABLE-2685 must-fix 1: a wrap that fills blank rows already there moves no
// text, so nothing re-measured the rows and the gutter read 1, 4, 5, 6 on
// rows 1–4. Each number sits on its own line's row, with one tie.
for (const via of ["card", "toggle"] as const) {
  test(`a wrap that moves nothing keeps each number on its row (FABLE-2685 M1, ${via})`, async ({ page }) => {
    const HELLO = "HELLO WORLD AND WELCOME TO EVERYONE IN THE OFFICE";
    await openPage(page, [HELLO, "", "", "NEXT", "", ""]);
    if (via === "card") {
      await card(page).getByRole("button", { name: "Wrap line 1" }).click();
    } else {
      await page.locator(".ProseMirror").first().click();
      await page.keyboard.press("ControlOrMeta+Home");
      await page.getByRole("toolbar", { name: "Editor tools" }).getByRole("button", { name: /wrap/i }).first().click();
    }
    await expect(page.locator('[data-slot="board-break"]')).toHaveCount(2);
    await expect(page.locator('[data-slot="template-row-tie"]')).toHaveCount(1);
    // The gutter re-measures a frame after the wrap's decorations land: poll.
    await expect
      .poll(() =>
        page.locator('[data-slot="template-line-numbers"]').evaluate((gutter) => {
          const top = gutter.getBoundingClientRect().top;
          return [...gutter.children]
            .map((row) => [
              (row.firstChild?.textContent ?? "").trim(),
              Math.round((row.getBoundingClientRect().top - top) / 24),
            ])
            .filter(([n]) => n);
        }),
      )
      .toEqual([
        ["1", 0],
        ["4", 3],
        ["5", 4],
        ["6", 5],
      ]);
  });
}

// FABLE-2685 must-fix 2: a wrapped variable line is drawn as the board's
// rows, its own text broken where the board breaks it, once. The board's
// render is a word wrap at 22 into the blank rows under a wrapping line.
function boardRender(template: string[], wraps: boolean[]): string[] {
  const rows = template.map((line) => line.replace("{{weather.temperature}}", "72"));
  rows.forEach((line, i) => {
    if (!wraps[i] || line.length <= 22) return;
    const out: string[] = [];
    for (const word of line.split(/\s+/)) {
      const last = out.length - 1;
      if (last >= 0 && out[last].length + 1 + word.length <= 22) out[last] += ` ${word}`;
      else out.push(word);
    }
    out.forEach((part, k) => {
      if (k === 0 || (i + k < rows.length && rows[i + k].trim() === "")) rows[i + k] = part;
    });
  });
  return rows;
}

for (const width of [1440, 1024, 390]) {
  test(`${width}px: a wrapped variable line draws its board rows once (FABLE-2685 M2)`, async ({ page }) => {
    const LINE = "TODAY IS {{weather.temperature}} AND THE KITCHEN IS OPEN";
    await openPage(page, ["GOOD MORNING", "", LINE, "BACK BY 2", "", ""]);
    await page.route(
      (url) => url.pathname === "/api/templates/render" || url.pathname === "/api/templates/render/live",
      async (route) => {
        const body = route.request().postDataJSON() as {
          template: string[] | string;
          line_metadata?: { wrap?: boolean }[];
        };
        const template = Array.isArray(body.template) ? body.template : body.template.split("\n");
        const lines = boardRender(
          template,
          (body.line_metadata ?? []).map((meta) => !!meta?.wrap),
        );
        await route.fulfill({ json: { rendered: lines.join("\n"), lines, line_count: lines.length } });
      },
    );
    await page.setViewportSize({ width, height: 900 });
    if (width < 1024) {
      await page.locator(".ProseMirror").first().click();
      await page.keyboard.press("ControlOrMeta+Home");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      await page.getByRole("button", { name: /wrap/i }).first().click();
    } else {
      await card(page).getByRole("button", { name: "Wrap line 3" }).click();
    }
    await expect(page.locator('[data-slot="board-break"]')).toHaveCount(1);
    const text = page.locator('[data-slot="template-card"] .ProseMirror').first();
    await expect(text).toContainText("KITCHEN IS OPEN");
    expect(((await text.innerText()).match(/KITCHEN IS OPEN/g) ?? []).length).toBe(1);
    await expect(page.locator('[data-slot="board-continuation"]')).toHaveCount(0);
    // Six board rows; a row the chips still soft-wrap on screen is marked ↪, never silent.
    const rows = Math.round((await text.locator("p").first().boundingBox())!.height / 24);
    expect(rows - 6).toBe(await page.getByTestId("template-row-wraps").count());
  });
}

// FABLE-2685 re-review M1: the review's repro is typed on a new page (the
// saved-page route above passed while this one read 1, 4, 5, 6 on rows 1–4).
for (const width of [1440, 1024, 390]) {
  test(`${width}px: a typed page wrapped into its blank rows keeps each number on its row (FABLE-2685 M1)`, async ({
    page,
  }) => {
    await mockHub(page, { notScheduled: true });
    await page.route(
      (url) => url.pathname === "/api/templates/validate",
      (route) => {
        const body = route.request().postDataJSON() as ValidateBody;
        const errors = body.template.flatMap((line, i) =>
          line.length > 22 && !body.line_metadata?.[i]?.wrap
            ? [{ line: i + 1, column: 22, code: "line_too_long", message: "Line too long", max_length: line.length }]
            : [],
        );
        route.fulfill({ json: { valid: errors.length === 0, rows: 6, cols: 22, errors } });
      },
    );
    await page.setViewportSize({ width, height: width >= 1440 ? 900 : width >= 1024 ? 768 : 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/tests/layout/editor-window.html?${new URLSearchParams({ path: "/pages/new" })}`);
    const editor = page.locator(".ProseMirror").first();
    await expect(editor).toBeVisible();
    await editor.click();
    // A click lands on the row it hits (F6-3); this page starts on row 1.
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.type("HELLO WORLD AND WELCOME TO EVERYONE IN THE OFFICE");
    for (let i = 0; i < 3; i++) await page.keyboard.press("Enter");
    await page.keyboard.type("NEXT");
    if (width >= 1024) {
      await card(page).getByRole("button", { name: "Wrap line 1" }).click();
    } else {
      await page.keyboard.press("ControlOrMeta+Home");
      await page.getByRole("button", { name: /wrap/i }).first().click();
    }
    await expect(page.locator('[data-slot="board-break"]')).toHaveCount(2);
    await expect
      .poll(async () =>
        page.locator('[data-slot="template-line-numbers"]').evaluate((gutter) => {
          const top = gutter.getBoundingClientRect().top;
          return [...gutter.children]
            .map((row) => [
              (row.firstChild?.textContent ?? "").trim(),
              Math.round((row.getBoundingClientRect().top - top) / 24),
            ])
            .filter(([n]) => n)
            .slice(0, 2);
        }),
      )
      .toEqual([
        ["1", 0],
        ["4", 3],
      ]);
  });
}
