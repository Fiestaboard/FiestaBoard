/**
 * The desktop Integrations list-detail pane keeps unsaved settings safe.
 *
 * Editing a plugin in the pane and then leaving Integrations (Home, a reload)
 * used to drop the edit silently: only the full-page route had a guard. The
 * pane now asks Keep editing / Discard and leave like that route does, covers
 * a draft left in a plugin the reader switched away from, and says which
 * settings are unsaved.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import IntegrationsLayout from "../../app/routes/integrations";
import IntegrationsPage from "../../app/routes/integrations._index";
import PluginDetailPage from "../../app/routes/integrations.$pluginId";
import { server } from "./mocks/server";

vi.mock("@/i18n/i18next", async () => {
  const { default: i18next } = await import("i18next");
  const { initReactI18next } = await import("react-i18next");
  const { default: en } = await import("../../messages/en.json");
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { en: { translation: en } },
    lng: "en",
    fallbackLng: "en",
    interpolation: { escapeValue: false, prefix: "{{", suffix: "}}" },
    returnNull: false,
    react: { useSuspense: false },
  });
  return { default: instance };
});
vi.unmock("@/i18n/translations");
vi.unmock("react-router");
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
beforeEach(() => vi.clearAllMocks());

const base = {
  category: "utility",
  version: "1.0.0",
  author: "FiestaBoard Team",
  description: "",
  enabled: true,
  configured: true,
  icon: "shuffle",
  config: {},
  source: { source_type: "builtin" },
  plugin_type: "data",
  update_available: false,
  instance_label: null,
};
const countdown = { ...base, id: "countdown", name: "Countdown", base_plugin_id: "countdown" };
const datetime = { ...base, id: "date_time", name: "Date & Time", base_plugin_id: "date_time" };

function detail(plugin: typeof countdown, config: Record<string, unknown>, properties: Record<string, unknown>) {
  return HttpResponse.json({
    ...plugin,
    config,
    settings_schema: { type: "object", properties },
    variables: {},
    env_vars: [],
    has_demo: false,
  });
}

/** The hub's PATCH answer: the plugin's full detail as stored (src/v1/routes_plugins.py update_plugin). */
async function canonicalCountdown(request: Request) {
  const body = (await request.clone().json()) as { config: Record<string, unknown> };
  countdownStored = { ...countdownStored, ...body.config };
  return detail(countdown, countdownStored, { event_name: { type: "string", title: "Event Name" } });
}

function renderList() {
  const router = createMemoryRouter(
    [
      { path: "/", Component: () => <p>Home page</p> },
      {
        path: "/integrations",
        Component: IntegrationsLayout,
        children: [
          { index: true, Component: IntegrationsPage },
          { path: ":pluginId", Component: PluginDetailPage },
        ],
      },
    ],
    { initialEntries: ["/", "/integrations"], initialIndex: 1 },
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return Object.assign(router, { queryClient: client });
}

async function leaveForHome(router: ReturnType<typeof renderList>) {
  await act(async () => {
    await router.navigate("/");
  });
}

/** What the mock hub has stored for Countdown (reset per test). */
let countdownStored: Record<string, unknown> = { event_name: "Launch" };
beforeEach(() => {
  countdownStored = { event_name: "Launch" };
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.startsWith("(min-width: 768"),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  server.use(
    http.get("/api/plugins", () =>
      HttpResponse.json({ plugins: [countdown, datetime], total: 2, enabled_count: 2, plugin_system_enabled: true }),
    ),
    http.get("/api/plugins/registry", () => HttpResponse.json({ entries: [] })),
    http.get("/api/oauth/connections", () => HttpResponse.json({ connections: [], redirect_uri: "" })),
    http.get("/api/settings/plugins", () => HttpResponse.json({ auto_update: false })),
    // Stateful like the hub: a read answers what the last PATCH stored.
    http.get("/api/v1/plugins/countdown", () =>
      detail(countdown, countdownStored, { event_name: { type: "string", title: "Event Name" } }),
    ),
    http.get("/api/v1/plugins/date_time", () =>
      detail(datetime, { label: "Now" }, { label: { type: "string", title: "Label" } }),
    ),
    http.get("/api/v1/plugins/:id/data", () => HttpResponse.json({ available: true, data: {} })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function editEventName(user: ReturnType<typeof userEvent.setup>) {
  const field = await screen.findByRole("textbox", { name: "Event Name" });
  await user.clear(field);
  await user.type(field, "Draft test");
  return field;
}

describe("Integrations pane: unsaved settings", () => {
  it("asks before leaving Integrations with an unsaved edit, and keeps it on Keep editing", async () => {
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user);

    await leaveForHome(router);
    expect(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(router.state.location.pathname).toBe("/integrations");
    expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveValue("Draft test");

    await leaveForHome(router);
    await user.click(await screen.findByRole("button", { name: "Discard and leave" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  });

  it("still asks for a draft left in a plugin the reader switched away from, and marks its row", async () => {
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user);
    await user.click(screen.getByRole("button", { name: /Date & Time/ }));
    await screen.findByRole("textbox", { name: "Label" });

    const list = screen.getByRole("list", { name: "Installed" });
    expect(within(list).getByRole("button", { name: /Countdown/ })).toHaveTextContent("Unsaved");
    expect(within(list).getByRole("button", { name: /Date & Time/ })).not.toHaveTextContent("Unsaved");

    await leaveForHome(router);
    expect(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
  });

  it("says Unsaved changes beside Save while the pane has edits", async () => {
    const user = userEvent.setup();
    renderList();
    await screen.findByRole("textbox", { name: "Event Name" });
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    await editEventName(user);
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });

  it("asks the browser before a reload or close drops the edit", async () => {
    const user = userEvent.setup();
    renderList();
    await screen.findByRole("textbox", { name: "Event Name" });
    const clean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);

    await editEventName(user);
    const dirty = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });

  it("leaves without asking once the edit is saved", async () => {
    server.use(http.patch("/api/v1/plugins/countdown", ({ request }) => canonicalCountdown(request)));
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user);
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument());

    await leaveForHome(router);
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("treats the pane's Cancel as discarding the edit", async () => {
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: /Countdown/ }));
    expect(await screen.findByRole("textbox", { name: "Event Name" })).toHaveValue("Launch");

    await leaveForHome(router);
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});

// Independent review 2026-12 (P1): two more ways a pane draft was lost.
describe("Integrations pane: drafts survive filtering and other saves", () => {
  it("keeps a draft through a search that hides its row, and still guards it while hidden", async () => {
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user);
    const search = screen.getByPlaceholderText("Search installed plugins...");
    await user.type(search, "Date");
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Installed" })).queryByRole("button", { name: /Countdown/ }),
      ).toBeNull(),
    );

    // Hidden by the filter, the draft is still guarded (route and reload).
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    await leaveForHome(router);
    expect(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));

    await user.clear(search);
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    expect(await screen.findByRole("textbox", { name: "Event Name" })).toHaveValue("Draft test");
  });

  it("keeps a draft through a search that matches nothing", async () => {
    const user = userEvent.setup();
    renderList();
    await editEventName(user);
    const search = screen.getByPlaceholderText("Search installed plugins...");
    await user.type(search, "zzzz-no-match");
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Event Name" })).toBeNull());
    await user.clear(search);
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    expect(await screen.findByRole("textbox", { name: "Event Name" })).toHaveValue("Draft test");
  });

  it("still guards a draft after another plugin's unchanged settings are saved", async () => {
    server.use(http.patch("/api/v1/plugins/date_time", () => HttpResponse.json(datetime)));
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user);
    await user.click(screen.getByRole("button", { name: /Date & Time/ }));
    await screen.findByRole("textbox", { name: "Label" });
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());

    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    await leaveForHome(router);
    expect(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    await user.click(screen.getByRole("button", { name: /Countdown/ }));
    expect(await screen.findByRole("textbox", { name: "Event Name" })).toHaveValue("Draft test");
  });

  it("still guards the other draft when one of two drafts is saved", async () => {
    server.use(http.patch("/api/v1/plugins/date_time", () => HttpResponse.json(datetime)));
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user);
    await user.click(screen.getByRole("button", { name: /Date & Time/ }));
    const label = await screen.findByRole("textbox", { name: "Label" });
    await user.type(label, " later");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    // Completed, not merely sent (the label also hides while saving).
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const list = screen.getByRole("list", { name: "Installed" });
    expect(within(list).getByRole("button", { name: /Date & Time/ })).not.toHaveTextContent("Unsaved");
    expect(within(list).getByRole("button", { name: /Countdown/ })).toHaveTextContent("Unsaved");

    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    await leaveForHome(router);
    expect(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
  });
});

// Independent dirty-state re-review 2026-12: saves in flight and removals.
describe("Integrations: a save never overtakes newer edits; removals never strand a draft", () => {
  function holdPatch(id: string) {
    const sent: unknown[] = [];
    let release: (() => void) | null = null;
    server.use(
      http.patch(`/api/v1/plugins/${id}`, async ({ request }) => {
        sent.push(await request.json());
        await new Promise<void>((resolve) => (release = resolve));
        if (id !== "countdown") return HttpResponse.json(countdown);
        countdownStored = { ...countdownStored, ...(sent.at(-1) as { config: Record<string, unknown> }).config };
        return detail(countdown, countdownStored, { event_name: { type: "string", title: "Event Name" } });
      }),
    );
    return { sent, release: () => act(() => release!()) };
  }

  // Contract since the ac7c91c0 review: every field of a plugin (schema form,
  // colour rules, sign-in app fields) is locked while its save is in flight,
  // so no edit can be made that a late answer could take. (Before, this test
  // added a colour rule mid-save and expected it kept as a draft.)
  it("refuses a colour rule added while the pane's save is in flight, and saves exactly what was sent", async () => {
    const patch = holdPatch("countdown");
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user);
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patch.sent).toHaveLength(1));
    // The colour rules are disabled while the save is out (no edit can be made).
    expect(screen.getByRole("button", { name: "Add Field" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Add Field" }));
    expect(screen.queryByPlaceholderText("Field name (e.g., temperature)")).not.toBeInTheDocument();
    patch.release();
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(patch.sent).toEqual([{ config: { event_name: "Draft test" } }]);
    expect(countdownStored).toEqual({ event_name: "Draft test" });
    // Nothing newer was taken in, so nothing is left unsaved, and leaving does not ask.
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
    await leaveForHome(router);
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  });

  // Same contract on the full page: the mid-save edit is refused, the save
  // completes with exactly what was sent, and the page then exits as usual.
  it("refuses an edit made while the full page's save is in flight, then exits with what was saved", async () => {
    const patch = holdPatch("countdown");
    const user = userEvent.setup();
    const router = renderList();
    await act(async () => {
      await router.navigate("/integrations/countdown");
    });
    await editEventName(user);
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patch.sent).toHaveLength(1));
    // The colour rules are disabled while the save is out (no edit can be made).
    expect(screen.getByRole("button", { name: "Add Field" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Add Field" }));
    expect(screen.queryByPlaceholderText("Field name (e.g., temperature)")).not.toBeInTheDocument();
    patch.release();
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(patch.sent).toEqual([{ config: { event_name: "Draft test" } }]);
    expect(countdownStored).toEqual({ event_name: "Draft test" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/integrations"));
  });

  const external = { ...countdown, source: { source_type: "git" } };
  function withExternalCountdown(uninstall: () => Response | Promise<Response>) {
    let installed = [external, datetime];
    server.use(
      http.get("/api/plugins", () =>
        HttpResponse.json({
          plugins: installed,
          total: installed.length,
          enabled_count: 2,
          plugin_system_enabled: true,
        }),
      ),
      http.get("/api/v1/plugins/countdown", () =>
        detail(
          external as typeof countdown,
          { event_name: "Launch" },
          { event_name: { type: "string", title: "Event Name" } },
        ),
      ),
      http.delete("/api/plugins/countdown/uninstall", async () => {
        const response = await uninstall();
        if (response.ok) installed = [datetime];
        return response;
      }),
    );
  }

  it("drops a removed plugin's draft once the uninstall works, so leaving does not ask", async () => {
    withExternalCountdown(() => HttpResponse.json({ status: "success" }));
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user);
    await user.click(screen.getByRole("button", { name: "Uninstall" }));
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Installed" })).queryByRole("button", { name: /Countdown/ }),
      ).toBeNull(),
    );
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
    await leaveForHome(router);
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  });

  it("keeps the draft and the guard when the uninstall fails", async () => {
    withExternalCountdown(() => HttpResponse.json({ detail: "busy" }, { status: 500 }));
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user);
    await user.click(screen.getByRole("button", { name: "Uninstall" }));
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    await leaveForHome(router);
    expect(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    await user.click(screen.getByRole("button", { name: /Countdown/ }));
    expect(await screen.findByRole("textbox", { name: "Event Name" })).toHaveValue("Draft test");
  });

  it("keeps a draft whose uninstall fails while a search hides its row", async () => {
    let releaseDelete: (() => void) | null = null;
    withExternalCountdown(async () => {
      await new Promise<void>((resolve) => (releaseDelete = resolve));
      return HttpResponse.json({ detail: "busy" }, { status: 500 });
    });
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user);
    await user.click(screen.getByRole("button", { name: "Uninstall" }));
    await waitFor(() => expect(releaseDelete).not.toBeNull());
    // The row leaves the results (unmounts) before the uninstall answers.
    const search = screen.getByPlaceholderText("Search installed plugins...");
    await user.type(search, "Date");
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Installed" })).queryByRole("button", { name: /Countdown/ }),
      ).toBeNull(),
    );
    act(() => releaseDelete!());
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    await leaveForHome(router);
    expect(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    await user.clear(search);
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    expect(await screen.findByRole("textbox", { name: "Event Name" })).toHaveValue("Draft test");
  });

  it("keeps a draft through Installed → Marketplace → Installed, guarded while hidden", async () => {
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user);
    await user.click(screen.getByRole("tab", { name: /Marketplace/ }));
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    await user.click(screen.getByRole("tab", { name: /Installed/ }));
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    expect(await screen.findByRole("textbox", { name: "Event Name" })).toHaveValue("Draft test");
    await leaveForHome(router);
    expect(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
  });
});

// Independent provisional review 2026-12-16 (P1 1–3): late completions.
describe("Integrations: late saves and failed removals never cost a newer draft", () => {
  /** `"canonical"`: answer as the hub does, the full detail of what was stored. */
  function holdPatch(id: string, reply: Record<string, unknown> | "canonical") {
    const sent: unknown[] = [];
    let release: (() => void) | null = null;
    server.use(
      http.patch(`/api/v1/plugins/${id}`, async ({ request }) => {
        const body = (await request.json()) as { config: Record<string, unknown> };
        sent.push(body);
        await new Promise<void>((resolve) => (release = resolve));
        if (reply !== "canonical") return HttpResponse.json(reply);
        countdownStored = { ...countdownStored, ...body.config };
        return detail(countdown, countdownStored, { event_name: { type: "string", title: "Event Name" } });
      }),
    );
    return { sent, release: () => act(() => release!()) };
  }
  const installed = () => within(screen.getByRole("list", { name: "Installed" }));
  const unloadPrevented = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  // Contract since the checkpoint review: a remounted row is read-only while an
  // earlier save of the same plugin is in flight (no overlapping saves); a draft
  // typed once it is answered is kept and guarded while hidden.
  it("keeps a draft typed in a remounted row after an older save of the same plugin is answered", async () => {
    const patch = holdPatch("countdown", "canonical");
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user); // v1 "Draft test"
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patch.sent).toHaveLength(1));
    const search = screen.getByPlaceholderText("Search installed plugins...");
    await user.type(search, "Date"); // the saving row unmounts
    await waitFor(() => expect(installed().queryByRole("button", { name: /Countdown/ })).toBeNull());
    await user.clear(search);
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    const field = await screen.findByRole("textbox", { name: "Event Name" });
    expect(field).toBeDisabled();
    patch.release(); // the older v1 save completes
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Event Name" })).toBeEnabled());
    await user.type(screen.getByRole("textbox", { name: "Event Name" }), " two"); // v2
    await user.type(search, "Date"); // hide it again
    await waitFor(() => expect(installed().queryByRole("button", { name: /Countdown/ })).toBeNull());
    expect(patch.sent).toEqual([{ config: { event_name: "Draft test" } }]);
    expect(unloadPrevented()).toBe(true);
    await leaveForHome(router);
    expect(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    await user.clear(search);
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    expect(await screen.findByRole("textbox", { name: "Event Name" })).toHaveValue("Draft test two");
  });

  it("does not close another plugin the reader moved to when an earlier save completes", async () => {
    const patch = holdPatch("countdown", "canonical");
    const user = userEvent.setup();
    renderList();
    await editEventName(user);
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patch.sent).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: /Date & Time/ }));
    await screen.findByRole("textbox", { name: "Label" });
    patch.release();
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.getByRole("textbox", { name: "Label" })).toBeInTheDocument();
  });

  it("stays on the full page with its draft when the footer uninstall fails", async () => {
    const external = { ...countdown, source: { source_type: "git" } };
    server.use(
      http.get("/api/plugins", () =>
        HttpResponse.json({ plugins: [external, datetime], total: 2, enabled_count: 2, plugin_system_enabled: true }),
      ),
      http.get("/api/v1/plugins/countdown", () =>
        detail(
          external as typeof countdown,
          { event_name: "Launch" },
          { event_name: { type: "string", title: "Event Name" } },
        ),
      ),
      http.delete("/api/plugins/countdown/uninstall", () => HttpResponse.json({ detail: "busy" }, { status: 500 })),
    );
    const user = userEvent.setup();
    const router = renderList();
    await act(async () => {
      await router.navigate("/integrations/countdown");
    });
    await editEventName(user);
    await user.click(screen.getByRole("button", { name: "Uninstall" }));
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(router.state.location.pathname).toBe("/integrations/countdown");
    expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveValue("Draft test");
    expect(unloadPrevented()).toBe(true);
    await leaveForHome(router);
    expect(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
  });

  // Contract since the ac7c91c0 review: the sign-in's app fields are locked while
  // its save is in flight, so the sign-in always uses the settings it saved.
  // (Before, this test changed the Client ID mid-save and expected the sign-in
  // to stop; that path remains as a guard but is no longer reachable from input.)
  it("locks the Client ID while the sign-in's save is in flight, then signs in with what it saved (mocked OAuth, no grant)", async () => {
    const music = {
      ...base,
      id: "music",
      name: "Music",
      base_plugin_id: "music",
      configured: false,
      source: { source_type: "registry" },
    };
    const patch = holdPatch("music", music);
    let authorizeCalls = 0;
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, origin: window.location.origin, assign });
    server.use(
      http.get("/api/plugins", () =>
        HttpResponse.json({ plugins: [music], total: 1, enabled_count: 1, plugin_system_enabled: true }),
      ),
      http.get("/api/v1/plugins/music", () =>
        detail(music as typeof countdown, {}, { client_id: { type: "string", title: "Client ID" } }),
      ),
      http.post("/api/oauth/connections/music/authorize", () => {
        authorizeCalls += 1;
        return HttpResponse.json({ flow: "relay", authorization_url: "https://accounts.example.com/a", device: null });
      }),
      http.get("/api/oauth/connections", () =>
        HttpResponse.json({
          connections: [
            {
              id: "music",
              plugin_id: "music",
              instance_label: null,
              plugin_name: "Music",
              provider_name: "Example Music",
              flows: ["relay"],
              configured: false,
              user_app: true,
              shared_app: false,
              client_id_setting: "client_id",
              client_secret_setting: null,
              app_setup_url: "",
              status: "disconnected",
              scopes: [],
              expires_at: null,
              connected_at: null,
              device: null,
            },
          ],
          redirect_uri: "https://fiestaboard.app/auth/oauth/redirect",
        }),
      ),
    );
    const user = userEvent.setup();
    const router = renderList();
    // The full page: there the sign-in's own exit bypass is what could suppress the guard.
    await act(async () => {
      await router.navigate("/integrations/music");
    });
    const clientId = await screen.findByLabelText("Client ID");
    await user.type(clientId, "app-A");
    await user.click(screen.getByRole("button", { name: "Sign in with Example Music" }));
    await waitFor(() => expect(patch.sent).toHaveLength(1));
    // Refused while the save is out: the field is disabled and keeps app-A.
    expect(screen.getByLabelText("Client ID")).toBeDisabled();
    await user.type(clientId, "app-B");
    expect(screen.getByLabelText("Client ID")).toHaveValue("app-A");
    patch.release();
    await waitFor(() => expect(authorizeCalls).toBe(1));
    // One save, of exactly what the sign-in then uses; nothing superseded.
    expect(patch.sent).toEqual([{ config: { client_id: "app-A" } }]);
    const { toast } = await import("sonner");
    expect(toast.error).not.toHaveBeenCalledWith(expect.stringContaining("changed while they were saving"));
    void router;
  });

  it("keeps a remounted row read-only while an earlier save of the same plugin is in flight", async () => {
    const patch = holdPatch("countdown", "canonical");
    const user = userEvent.setup();
    renderList();
    await editEventName(user);
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patch.sent).toHaveLength(1));
    const search = screen.getByPlaceholderText("Search installed plugins...");
    await user.type(search, "Date");
    await waitFor(() => expect(installed().queryByRole("button", { name: /Countdown/ })).toBeNull());
    await user.clear(search);
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    const field = await screen.findByRole("textbox", { name: "Event Name" });
    // No second, overlapping save can start until the first is answered.
    expect(field).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
    patch.release();
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Event Name" })).toBeEnabled());
    expect(patch.sent).toHaveLength(1);
  });

  it("leaves the full page once the overflow menu's uninstall works", async () => {
    const external = { ...countdown, source: { source_type: "git" } };
    server.use(
      http.get("/api/plugins", () =>
        HttpResponse.json({ plugins: [external, datetime], total: 2, enabled_count: 2, plugin_system_enabled: true }),
      ),
      http.get("/api/v1/plugins/countdown", () =>
        detail(
          external as typeof countdown,
          { event_name: "Launch" },
          { event_name: { type: "string", title: "Event Name" } },
        ),
      ),
      http.delete("/api/plugins/countdown/uninstall", () => HttpResponse.json({ status: "success" })),
    );
    const user = userEvent.setup();
    const router = renderList();
    await act(async () => {
      await router.navigate("/integrations/countdown");
    });
    await screen.findByRole("textbox", { name: "Event Name" });
    await user.click(screen.getAllByRole("button", { name: "More options" })[0]);
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/integrations"));
  });
});

// Independent provisional review 2026-12-16 (P2 5).
describe("Integrations: a slow list refresh after an uninstall does not bring the draft back", () => {
  it("keeps the guard off for a removed plugin while its row is still on screen", async () => {
    const external = { ...countdown, source: { source_type: "git" } };
    let listCalls = 0;
    let releaseList: (() => void) | null = null;
    let removed = false;
    server.use(
      http.get("/api/plugins", async () => {
        listCalls += 1;
        if (removed) await new Promise<void>((resolve) => (releaseList = resolve));
        const plugins = removed ? [datetime] : [external, datetime];
        return HttpResponse.json({ plugins, total: plugins.length, enabled_count: 2, plugin_system_enabled: true });
      }),
      http.get("/api/v1/plugins/countdown", () =>
        detail(
          external as typeof countdown,
          { event_name: "Launch" },
          { event_name: { type: "string", title: "Event Name" } },
        ),
      ),
      http.delete("/api/plugins/countdown/uninstall", () => {
        removed = true;
        return HttpResponse.json({ status: "success" });
      }),
    );
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user);
    await user.click(screen.getByRole("button", { name: "Uninstall" }));
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await waitFor(() => expect(releaseList).not.toBeNull());
    // The list has not caught up: Countdown's row (and its edited form state) is still there.
    expect(
      within(screen.getByRole("list", { name: "Installed" })).getByRole("button", { name: /Countdown/ }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Date & Time/ }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
    act(() => releaseList!());
    await leaveForHome(router);
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(listCalls).toBeGreaterThan(1);
  });
});

// Follow-up review of 2e7316e1f (2026-12-16).
describe("Integrations: a completed save is the new baseline, and saves never overlap with sign-in", () => {
  it("keeps a value typed back to the pre-save value after the save completed but before the refresh", async () => {
    let patchRelease: (() => void) | null = null;
    let getCalls = 0;
    let getRelease: (() => void) | null = null;
    let stored = "Launch";
    server.use(
      http.patch("/api/v1/plugins/countdown", async ({ request }) => {
        const body = (await request.json()) as { config: { event_name: string } };
        await new Promise<void>((resolve) => (patchRelease = resolve));
        stored = body.config.event_name;
        // As the hub answers: the full detail as stored.
        return detail(countdown, { event_name: stored }, { event_name: { type: "string", title: "Event Name" } });
      }),
      http.get("/api/v1/plugins/countdown", async () => {
        getCalls += 1;
        if (getCalls > 1 && stored !== "Launch") await new Promise<void>((resolve) => (getRelease = resolve));
        return detail(countdown, { event_name: stored }, { event_name: { type: "string", title: "Event Name" } });
      }),
    );
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user); // Draft test
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patchRelease).not.toBeNull());
    const search = screen.getByPlaceholderText("Search installed plugins...");
    const list = () => within(screen.getByRole("list", { name: "Installed" }));
    await user.type(search, "Date");
    await waitFor(() => expect(list().queryByRole("button", { name: /Countdown/ })).toBeNull());
    await user.clear(search);
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    act(() => patchRelease!()); // saved: Draft test
    const field = await screen.findByRole("textbox", { name: "Event Name" });
    await waitFor(() => expect(field).toBeEnabled());
    // The refresh is still out; type the old value back.
    await user.clear(field);
    await user.type(field, "Launch");
    await user.type(search, "Date");
    await waitFor(() => expect(list().queryByRole("button", { name: /Countdown/ })).toBeNull());
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    if (getRelease) act(() => getRelease!());
    await leaveForHome(router);
    expect(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    await user.clear(search);
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    expect(await screen.findByRole("textbox", { name: "Event Name" })).toHaveValue("Launch");
  });

  it("does not start a sign-in's save while a Save of the same plugin is in flight (mocked OAuth, no grant)", async () => {
    const music = {
      ...base,
      id: "music",
      name: "Music",
      base_plugin_id: "music",
      configured: false,
      source: { source_type: "registry" },
    };
    const patches: unknown[] = [];
    let release: (() => void) | null = null;
    let authorizeCalls = 0;
    vi.stubGlobal("location", { ...window.location, origin: window.location.origin, assign: vi.fn() });
    server.use(
      http.get("/api/plugins", () =>
        HttpResponse.json({ plugins: [music], total: 1, enabled_count: 1, plugin_system_enabled: true }),
      ),
      http.get("/api/v1/plugins/music", () =>
        detail(
          music as typeof countdown,
          {},
          { client_id: { type: "string", title: "Client ID" }, label: { type: "string", title: "Label" } },
        ),
      ),
      http.patch("/api/v1/plugins/music", async ({ request }) => {
        patches.push(await request.json());
        await new Promise<void>((resolve) => (release = resolve));
        return HttpResponse.json(music);
      }),
      http.post("/api/oauth/connections/music/authorize", () => {
        authorizeCalls += 1;
        return HttpResponse.json({ flow: "relay", authorization_url: "https://accounts.example.com/a", device: null });
      }),
      http.get("/api/oauth/connections", () =>
        HttpResponse.json({
          connections: [
            {
              id: "music",
              plugin_id: "music",
              instance_label: null,
              plugin_name: "Music",
              provider_name: "Example Music",
              flows: ["relay"],
              configured: false,
              user_app: true,
              shared_app: false,
              client_id_setting: "client_id",
              client_secret_setting: null,
              app_setup_url: "",
              status: "disconnected",
              scopes: [],
              expires_at: null,
              connected_at: null,
              device: null,
            },
          ],
          redirect_uri: "https://fiestaboard.app/auth/oauth/redirect",
        }),
      ),
    );
    const user = userEvent.setup();
    const router = renderList();
    await act(async () => {
      await router.navigate("/integrations/music");
    });
    await user.type(await screen.findByLabelText("Client ID"), "app-A");
    await user.type(screen.getByRole("textbox", { name: "Label" }), "x");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patches).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Sign in with Example Music" }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(patches).toHaveLength(1);
    expect(authorizeCalls).toBe(0);
    if (release) act(() => release!());
  });
});

// Re-review of 7fdc7e736 (2026-12-16): the canonical save answer, not a stale cached read.
describe("Integrations: after a save, every mount sees what the hub stored", () => {
  const props = {
    event_name: { type: "string", title: "Event Name" },
    units: { type: "string", title: "Units" },
    api_key: { type: "string", title: "API Key" },
  };
  /** A hub with one stored config; GETs after the first can be held; PATCH answers canonical detail. */
  function hub(
    initial: Record<string, unknown>,
    mask: (config: Record<string, unknown>) => Record<string, unknown> = (c) => c,
  ) {
    const state = {
      stored: { ...initial },
      gets: 0,
      patches: [] as Record<string, unknown>[],
      holdGets: false,
      releaseGet: null as null | (() => void),
      patchGate: null as null | Promise<void>,
      /** The config each read captured when it arrived, in order. */
      answers: [] as Record<string, unknown>[],
      /** Another client's write right after ours lands (before our next read). */
      afterPatch: null as null | ((stored: Record<string, unknown>) => Record<string, unknown>),
    };
    server.use(
      http.get("/api/v1/plugins/countdown", async () => {
        state.gets += 1;
        // What the hub had when this read arrived: a held read answers with
        // that, however late it lands (a truly old response).
        const snapshot = mask(state.stored);
        state.answers.push(snapshot);
        if (state.holdGets) await new Promise<void>((resolve) => (state.releaseGet = resolve));
        return detail(countdown, snapshot, props);
      }),
      http.patch("/api/v1/plugins/countdown", async ({ request }) => {
        const body = (await request.json()) as { config: Record<string, unknown> };
        state.patches.push(body.config);
        if (state.patchGate) await state.patchGate;
        state.stored = { ...state.stored, ...body.config };
        const answer = detail(countdown, mask(state.stored), props);
        if (state.afterPatch) state.stored = state.afterPatch(state.stored);
        return answer;
      }),
    );
    return state;
  }
  const list = () => within(screen.getByRole("list", { name: "Installed" }));
  const unloadPrevented = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it("shows no false draft when a row stays hidden through the save and reopens before the refresh", async () => {
    const h = hub({ event_name: "Launch", units: "days" });
    let release!: () => void;
    h.patchGate = new Promise((resolve) => (release = resolve));
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user); // Draft test
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(h.patches).toHaveLength(1));
    const search = screen.getByPlaceholderText("Search installed plugins...");
    await user.type(search, "Date");
    await waitFor(() => expect(list().queryByRole("button", { name: /Countdown/ })).toBeNull());
    h.holdGets = true; // the refresh after the save is slow
    await act(async () => release());
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await user.clear(search);
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    // Before the refresh: the stored value, clean.
    expect(await screen.findByRole("textbox", { name: "Event Name" })).toHaveValue("Draft test");
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    expect(unloadPrevented()).toBe(false);
    if (h.releaseGet) await act(async () => h.releaseGet!());
    h.holdGets = false;
    // After it: still the stored value, still clean.
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveValue("Draft test");
    expect(unloadPrevented()).toBe(false);
    // An unrelated edit saves only what is on screen: the stored name, not the old one.
    await user.clear(screen.getByRole("textbox", { name: "Units" }));
    await user.type(screen.getByRole("textbox", { name: "Units" }), "hours");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(h.patches).toHaveLength(2));
    expect(h.patches[1]).toMatchObject({ event_name: "Draft test", units: "hours" });
    await leaveForHome(router);
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  });

  it("after our save, takes another client's newer value as clean, and keeps the old value typed over it as a draft", async () => {
    const h = hub({ event_name: "Launch", units: "days" });
    h.afterPatch = (stored) => ({ ...stored, event_name: "Remote" });
    const user = userEvent.setup();
    renderList();
    await editEventName(user); // Draft test
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    // The refresh after the save brings the other client's value: shown, and clean.
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveValue("Remote"));
    expect(h.stored.event_name).toBe("Remote");
    expect(unloadPrevented()).toBe(false);
    // Our own earlier value is now a real change against what is stored.
    await user.clear(screen.getByRole("textbox", { name: "Event Name" }));
    await user.type(screen.getByRole("textbox", { name: "Event Name" }), "Draft test");
    expect(unloadPrevented()).toBe(true);
  });

  it("never lets a read started before the save overwrite what the save stored", async () => {
    const h = hub({ event_name: "Launch", units: "days" });
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user); // Draft test
    // A refresh starts before the save and is slow.
    h.holdGets = true;
    void router.queryClient.invalidateQueries({ queryKey: ["plugin", "countdown"] });
    await waitFor(() => expect(h.releaseGet).not.toBeNull());
    const staleRelease = h.releaseGet!;
    // This read was taken before the save: it carries the old name.
    expect(h.answers.at(-1)).toMatchObject({ event_name: "Launch" });
    h.holdGets = false;
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(h.stored.event_name).toBe("Draft test");
    await act(async () => staleRelease()); // the old read lands late
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveValue("Draft test");
    expect(unloadPrevented()).toBe(false);
  });

  it("is clean after saving a field the hub masks, and Cancel shows the masked value (not the typed secret)", async () => {
    const mask = (config: Record<string, unknown>) => ({ ...config, api_key: config.api_key ? "***" : "" });
    const h = hub({ event_name: "Launch", units: "days", api_key: "" }, mask);
    const user = userEvent.setup();
    renderList();
    const key = await screen.findByRole("textbox", { name: "API Key" });
    await user.type(key, "test_secret_123");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(h.patches[0]).toMatchObject({ api_key: "test_secret_123" });
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    expect(await screen.findByRole("textbox", { name: "API Key" })).toHaveValue("***");
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    expect(unloadPrevented()).toBe(false);
  });
});

// Independent review of 24a5fd1 (2026-12-16).
describe("Integrations: rebase on newer reads, no blind saves, no raw secret after a remounted save", () => {
  const props = {
    event_name: { type: "string", title: "Event Name" },
    units: { type: "string", title: "Units" },
    api_key: { type: "string", title: "API Key" },
  };
  const unloadPrevented = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it("keeps another client's change to a field this form did not touch, and saves both", async () => {
    let stored: Record<string, unknown> = { event_name: "Launch", units: "days" };
    let hold = false;
    let release: (() => void) | null = null;
    const patches: Record<string, unknown>[] = [];
    server.use(
      http.get("/api/v1/plugins/countdown", async () => {
        const snapshot = { ...stored };
        if (hold) await new Promise<void>((resolve) => (release = resolve));
        return detail(countdown, snapshot, props);
      }),
      http.patch("/api/v1/plugins/countdown", async ({ request }) => {
        const body = (await request.json()) as { config: Record<string, unknown> };
        patches.push(body.config);
        stored = { ...stored, ...body.config };
        return detail(countdown, stored, props);
      }),
    );
    const user = userEvent.setup();
    const router = renderList();
    expect(await screen.findByRole("textbox", { name: "Event Name" })).toHaveValue("Launch");
    stored = { ...stored, event_name: "Remote" }; // another client
    hold = true;
    void router.queryClient.invalidateQueries({ queryKey: ["plugin", "countdown"] });
    await waitFor(() => expect(release).not.toBeNull());
    // This form changes only Units before the newer read lands.
    await user.clear(screen.getByRole("textbox", { name: "Units" }));
    await user.type(screen.getByRole("textbox", { name: "Units" }), "hours");
    hold = false;
    await act(async () => release!());
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveValue("Remote"));
    expect(screen.getByRole("textbox", { name: "Units" })).toHaveValue("hours");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toMatchObject({ event_name: "Remote", units: "hours" });
    expect(stored).toMatchObject({ event_name: "Remote", units: "hours" });
  });

  it("says a same-field change from the hub as a conflict and keeps the draft (it does not overwrite silently)", async () => {
    let stored: Record<string, unknown> = { event_name: "Launch", units: "days" };
    let hold = false;
    let release: (() => void) | null = null;
    const patches: Record<string, unknown>[] = [];
    server.use(
      http.get("/api/v1/plugins/countdown", async () => {
        const snapshot = { ...stored };
        if (hold) await new Promise<void>((resolve) => (release = resolve));
        return detail(countdown, snapshot, props);
      }),
      http.patch("/api/v1/plugins/countdown", async ({ request }) => {
        const body = (await request.json()) as { config: Record<string, unknown> };
        patches.push(body.config);
        stored = { ...stored, ...body.config };
        return detail(countdown, stored, props);
      }),
    );
    const user = userEvent.setup();
    const router = renderList();
    expect(await screen.findByRole("textbox", { name: "Event Name" })).toHaveValue("Launch");
    // This form changes Event Name...
    await user.clear(screen.getByRole("textbox", { name: "Event Name" }));
    await user.type(screen.getByRole("textbox", { name: "Event Name" }), "Mine");
    // ...and another client changed the same field; the newer read arrives.
    stored = { ...stored, event_name: "Remote" };
    hold = true;
    void router.queryClient.invalidateQueries({ queryKey: ["plugin", "countdown"] });
    await waitFor(() => expect(release).not.toBeNull());
    hold = false;
    await act(async () => release!());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Changed on the hub while you were editing: Event Name.",
    );
    expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveValue("Mine");
    expect(unloadPrevented()).toBe(true);
    // Saving is the reader's explicit choice, after being told.
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toMatchObject({ event_name: "Mine" });
  });

  it("does not let Save replace the configuration when the plugin's settings never loaded", async () => {
    const patches: unknown[] = [];
    server.use(
      http.get("/api/v1/plugins/countdown", () => HttpResponse.json({ detail: "down" }, { status: 500 })),
      http.patch("/api/v1/plugins/countdown", async ({ request }) => {
        patches.push(await request.json());
        return HttpResponse.json(countdown);
      }),
    );
    renderList();
    const save = await screen.findByRole("button", { name: "Save Changes" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(save).toBeDisabled();
    fireEvent.click(save);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(patches).toHaveLength(0);
  });

  it("shows the hub's masked secret, clean, in a row remounted while its save ran (no raw value kept)", async () => {
    let stored: Record<string, unknown> = { event_name: "Launch", units: "days", api_key: "" };
    const masked = () => ({ ...stored, api_key: stored.api_key ? "***" : "" });
    let release: (() => void) | null = null;
    server.use(
      http.get("/api/v1/plugins/countdown", () => detail(countdown, masked(), props)),
      http.patch("/api/v1/plugins/countdown", async ({ request }) => {
        const body = (await request.json()) as { config: Record<string, unknown> };
        await new Promise<void>((resolve) => (release = resolve));
        stored = { ...stored, ...body.config };
        return detail(countdown, masked(), props);
      }),
    );
    const user = userEvent.setup();
    renderList();
    await user.type(await screen.findByRole("textbox", { name: "API Key" }), "test_secret_A");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(release).not.toBeNull());
    const search = screen.getByPlaceholderText("Search installed plugins...");
    await user.type(search, "Date");
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Installed" })).queryByRole("button", { name: /Countdown/ }),
      ).toBeNull(),
    );
    await user.clear(search);
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    await act(async () => release!());
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("textbox", { name: "API Key" })).toHaveValue("***"));
    expect(screen.getByRole("textbox", { name: "API Key" })).not.toHaveValue("test_secret_A");
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    expect(unloadPrevented()).toBe(false);
  });
});

// Independent review of ac7c91c0 (2026-12-16).
describe("Integrations ac7c91c0 review: failed remounted save, cold sign-in", () => {
  it("keeps a remounted draft when the save it was waiting on fails", async () => {
    let release: (() => void) | null = null;
    const patches: unknown[] = [];
    server.use(
      http.patch("/api/v1/plugins/countdown", async ({ request }) => {
        patches.push(await request.json());
        await new Promise<void>((resolve) => (release = resolve));
        return HttpResponse.json({ detail: "disk full" }, { status: 500 });
      }),
    );
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user); // "Draft test"
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(release).not.toBeNull());
    const search = screen.getByPlaceholderText("Search installed plugins...");
    await user.type(search, "Date");
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Installed" })).queryByRole("button", { name: /Countdown/ }),
      ).toBeNull(),
    );
    await user.clear(search);
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    const field = await screen.findByRole("textbox", { name: "Event Name" });
    expect(field).toHaveValue("Draft test");
    expect(field).toBeDisabled();
    await act(async () => release!());
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Event Name" })).toBeEnabled());
    // The write failed: the draft is still there, and still guarded.
    expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveValue("Draft test");
    expect(countdownStored).toEqual({ event_name: "Launch" });
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    await leaveForHome(router);
    expect(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
    expect(patches).toHaveLength(1);
  });

  it("does not let sign-in save settings when the plugin's settings never loaded (mocked OAuth, no grant)", async () => {
    const music = {
      ...base,
      id: "music",
      name: "Music",
      base_plugin_id: "music",
      configured: false,
      source: { source_type: "registry" },
    };
    const patches: unknown[] = [];
    let authorizeCalls = 0;
    vi.stubGlobal("location", { ...window.location, origin: window.location.origin, assign: vi.fn() });
    server.use(
      http.get("/api/plugins", () =>
        HttpResponse.json({ plugins: [music], total: 1, enabled_count: 1, plugin_system_enabled: true }),
      ),
      http.get("/api/v1/plugins/music", () => HttpResponse.json({ detail: "down" }, { status: 500 })),
      http.patch("/api/v1/plugins/music", async ({ request }) => {
        patches.push(await request.json());
        return HttpResponse.json(music);
      }),
      http.post("/api/oauth/connections/music/authorize", () => {
        authorizeCalls += 1;
        return HttpResponse.json({ flow: "relay", authorization_url: "https://accounts.example.com/a", device: null });
      }),
      http.get("/api/oauth/connections", () =>
        HttpResponse.json({
          connections: [
            {
              id: "music",
              plugin_id: "music",
              instance_label: null,
              plugin_name: "Music",
              provider_name: "Example Music",
              flows: ["relay"],
              configured: false,
              user_app: true,
              shared_app: false,
              client_id_setting: "client_id",
              client_secret_setting: null,
              app_setup_url: "",
              status: "disconnected",
              scopes: [],
              expires_at: null,
              connected_at: null,
              device: null,
            },
          ],
          redirect_uri: "https://fiestaboard.app/auth/oauth/redirect",
        }),
      ),
    );
    const user = userEvent.setup();
    const router = renderList();
    await act(async () => {
      await router.navigate("/integrations/music");
    });
    // Wait for the detail read to have failed for good (not merely loading).
    await waitFor(() => expect(router.queryClient.getQueryState(["plugin", "music"])?.status).toBe("error"));
    const clientId = await screen.findByLabelText("Client ID");
    await user.type(clientId, "app-A");
    fireEvent.click(screen.getByRole("button", { name: "Sign in with Example Music" }));
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(patches).toHaveLength(0);
    expect(authorizeCalls).toBe(0);
  });
});

// The pending-save lock (contract since the ac7c91c0 review), proven on real controls.
describe("Integrations: every field locks while its plugin's save is out, and unlocks after", () => {
  it.each([
    ["fails", 500],
    ["succeeds", 200],
  ])(
    "locks the schema field and colour rules, says Saving…, sends exactly the draft, and unlocks when the save %s",
    async (_name, status) => {
      let release: (() => void) | null = null;
      const bodies: unknown[] = [];
      server.use(
        http.patch("/api/v1/plugins/countdown", async ({ request }) => {
          const body = (await request.json()) as { config: Record<string, unknown> };
          bodies.push(body);
          await new Promise<void>((resolve) => (release = resolve));
          if (status !== 200) return HttpResponse.json({ detail: "disk full" }, { status });
          countdownStored = { ...countdownStored, ...body.config };
          return detail(countdown, countdownStored, { event_name: { type: "string", title: "Event Name" } });
        }),
      );
      const user = userEvent.setup();
      renderList();
      await editEventName(user); // "Draft test"
      await user.click(screen.getByRole("button", { name: "Save Changes" }));
      await waitFor(() => expect(release).not.toBeNull());
      // Throughout the pending write: real controls refuse input, and the reason is said.
      const field = screen.getByRole("textbox", { name: "Event Name" });
      expect(field).toBeDisabled();
      expect(screen.getByRole("button", { name: "Add Field" })).toBeDisabled();
      // The page also keeps a (possibly empty) search-count status region
      // mounted; the save announcement is the status region that says Saving.
      expect(screen.getAllByRole("status").find((el) => el.textContent?.includes("Saving"))).toBeDefined();
      await user.type(field, "X");
      expect(field).toHaveValue("Draft test");
      await act(async () => release!());
      if (status === 200) {
        // A successful pane save closes the settings; reopen to see them unlocked.
        const { toast } = await import("sonner");
        await waitFor(() => expect(toast.success).toHaveBeenCalled());
        await user.click(await screen.findByRole("button", { name: /Countdown/ }));
      }
      await waitFor(() => expect(screen.getByRole("textbox", { name: "Event Name" })).toBeEnabled());
      expect(screen.getByRole("button", { name: "Add Field" })).toBeEnabled();
      expect(bodies).toEqual([{ config: { event_name: "Draft test" } }]);
      expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveValue("Draft test");
      const unload = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(unload);
      // A failed save leaves the draft unsaved (guarded); a successful one leaves nothing unsaved.
      expect(unload.defaultPrevented).toBe(status !== 200);
      expect(countdownStored).toEqual({ event_name: status === 200 ? "Draft test" : "Launch" });
    },
  );
});

// The ok-only remount adoption (28aaaf2 review): it can never replace a newer unsent draft.
describe("Integrations: a delayed success never replaces a newer draft in a remounted row", () => {
  it("keeps the remounted row's fields refused through the save and an overlapping refresh, so the answer replaces nothing newer", async () => {
    let releasePatch: (() => void) | null = null;
    let holdGet = false;
    let releaseGet: (() => void) | null = null;
    const patches: unknown[] = [];
    server.use(
      http.get("/api/v1/plugins/countdown", async () => {
        const snapshot = { ...countdownStored };
        if (holdGet) await new Promise<void>((resolve) => (releaseGet = resolve));
        return detail(countdown, snapshot, { event_name: { type: "string", title: "Event Name" } });
      }),
      http.patch("/api/v1/plugins/countdown", async ({ request }) => {
        const body = (await request.json()) as { config: Record<string, unknown> };
        patches.push(body);
        await new Promise<void>((resolve) => (releasePatch = resolve));
        countdownStored = { ...countdownStored, ...body.config };
        return detail(countdown, countdownStored, { event_name: { type: "string", title: "Event Name" } });
      }),
    );
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user); // "Draft test"
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(releasePatch).not.toBeNull());
    const search = screen.getByPlaceholderText("Search installed plugins...");
    await user.type(search, "Date");
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Installed" })).queryByRole("button", { name: /Countdown/ }),
      ).toBeNull(),
    );
    await user.clear(search);
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    const field = await screen.findByRole("textbox", { name: "Event Name" });
    // Mounted mid-save: it holds what was sent, and any newer edit is refused.
    expect(field).toHaveValue("Draft test");
    // Try to make a newer, unsent edit; record whether the field was locked.
    const lockedDuringSave = (field as HTMLInputElement).disabled;
    await user.type(field, "Newer");
    const shownBeforeSuccess = (screen.getByRole("textbox", { name: "Event Name" }) as HTMLInputElement).value;
    // An overlapping refresh starts while the save is out, and is held.
    holdGet = true;
    void router.queryClient.invalidateQueries({ queryKey: ["plugin", "countdown"] });
    await act(async () => releasePatch!());
    holdGet = false;
    if (releaseGet) await act(async () => releaseGet!());
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Event Name" })).toBeEnabled());
    // The user-visible invariant, checked first: whatever the row showed just
    // before the delayed success is still what it shows — nothing newer and
    // unsent was replaced by the hub's answer.
    expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveValue(shownBeforeSuccess);
    // And why that holds: the row was locked for the whole save.
    expect(lockedDuringSave).toBe(true);
    expect(shownBeforeSuccess).toBe("Draft test");
    expect(patches).toEqual([{ config: { event_name: "Draft test" } }]);
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
  });
});

// 28aaaf2 / 3bdbb62c reviews: a location answer that arrives late is applied to
// the form as it is then, never to the snapshot from when it was asked for.
describe("Integrations: a late location answer never reverts newer edits", () => {
  const locSchema = {
    event_name: { type: "string", title: "Event Name" },
    latitude: { type: "number", title: "Latitude" },
    longitude: { type: "number", title: "Longitude" },
  };
  function deferredGeolocation() {
    const pending: Array<(position: GeolocationPosition) => void> = [];
    vi.stubGlobal("navigator", {
      ...navigator,
      geolocation: {
        getCurrentPosition: (ok: (position: GeolocationPosition) => void) => pending.push(ok),
      },
    });
    return () =>
      act(() => pending.shift()!({ coords: { latitude: 40.7128, longitude: -74.006 } } as GeolocationPosition));
  }
  function serveLocation(patchGate?: Promise<void>, failPatch = false) {
    const patches: unknown[] = [];
    server.use(
      http.get("/api/v1/plugins/countdown", () => detail(countdown, { ...countdownStored }, locSchema)),
      http.patch("/api/v1/plugins/countdown", async ({ request }) => {
        const body = (await request.json()) as { config: Record<string, unknown> };
        patches.push(body);
        if (patchGate) await patchGate;
        if (failPatch) return HttpResponse.json({ detail: "disk full" }, { status: 500 });
        countdownStored = { ...countdownStored, ...body.config };
        return detail(countdown, countdownStored, locSchema);
      }),
    );
    return patches;
  }

  it("keeps an edit made while the location was being found", async () => {
    const resolveLocation = deferredGeolocation();
    serveLocation();
    const user = userEvent.setup();
    renderList();
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    await user.click((await screen.findAllByTitle("Use my current location"))[0]);
    await editEventName(user); // a newer edit, after asking
    resolveLocation();
    expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveValue("Draft test");
    expect(screen.getByRole("spinbutton", { name: "Latitude" })).toHaveValue(40.7128);
  });

  it("does not bring back a cancelled draft when the location answer arrives after Cancel", async () => {
    const resolveLocation = deferredGeolocation();
    const patches = serveLocation();
    const user = userEvent.setup();
    renderList();
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    await user.click((await screen.findAllByTitle("Use my current location"))[0]);
    await editEventName(user);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    const { toast } = await import("sonner");
    vi.mocked(toast.success).mockClear();
    resolveLocation(); // arrives after the draft was discarded
    // Ignored, so not announced as found.
    expect(toast.success).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    expect(await screen.findByRole("textbox", { name: "Event Name" })).toHaveValue("Launch");
    expect(screen.getByRole("spinbutton", { name: "Latitude" })).not.toHaveValue(40.7128);
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
    expect(patches).toHaveLength(0);
  });

  it("does not let a location answer change the form while its save is pending, and keeps the draft after a failure", async () => {
    const resolveLocation = deferredGeolocation();
    let releasePatch!: () => void;
    const gate = new Promise<void>((resolve) => (releasePatch = resolve));
    const patches = serveLocation(gate, true);
    const user = userEvent.setup();
    renderList();
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    await user.click((await screen.findAllByTitle("Use my current location"))[0]);
    await editEventName(user);
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patches).toHaveLength(1));
    resolveLocation(); // arrives while the save is out
    expect(screen.getByRole("spinbutton", { name: "Latitude" })).not.toHaveValue(40.7128);
    await act(async () => releasePatch());
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Event Name" })).toBeEnabled());
    expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveValue("Draft test");
    expect(patches).toEqual([{ config: { event_name: "Draft test" } }]);
  });
});

// 3bdbb62c / a64004fd / 993ffc8f reviews (P1): Save re-reads what is stored
// first, so a change made elsewhere since this form's read is not overwritten.
describe("Integrations: Save never overwrites a change made elsewhere since the form's read", () => {
  const twoFields = {
    event_name: { type: "string", title: "Event Name" },
    units: { type: "string", title: "Units" },
  };
  function serveTwoFields() {
    countdownStored = { event_name: "Launch", units: "days" };
    const patches: Array<{ config: Record<string, unknown> }> = [];
    server.use(
      http.get("/api/v1/plugins/countdown", () => detail(countdown, { ...countdownStored }, twoFields)),
      http.patch("/api/v1/plugins/countdown", async ({ request }) => {
        const body = (await request.json()) as { config: Record<string, unknown> };
        patches.push(body);
        countdownStored = { ...body.config };
        return detail(countdown, countdownStored, twoFields);
      }),
    );
    return patches;
  }

  it("keeps another client's change to a field this form did not touch", async () => {
    const patches = serveTwoFields();
    const user = userEvent.setup();
    renderList();
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    await editEventName(user);
    countdownStored = { ...countdownStored, units: "weeks" }; // changed elsewhere, unseen here
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ config: { event_name: "Draft test", units: "weeks" } });
    expect(countdownStored).toEqual({ event_name: "Draft test", units: "weeks" });
  });

  it("stops and says so when another client changed the same field, then saves on a second, informed Save", async () => {
    const patches = serveTwoFields();
    const user = userEvent.setup();
    renderList();
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    await editEventName(user);
    countdownStored = { ...countdownStored, event_name: "Remote" }; // same field, elsewhere
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(patches).toHaveLength(0);
    expect(
      await screen.findByText(/changed elsewhere|Event Name/, { selector: "[role=alert] *, [role=alert]" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveValue("Draft test");
    // Informed: Save again keeps the user's value.
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ config: { event_name: "Draft test", units: "days" } });
  });
});

// Review of 317743ff (P1): the pre-save read must hold after a failed PATCH,
// across a remount, and for the sign-in's own save.
describe("Integrations 317743ff review: the baseline survives failure, remount and sign-in", () => {
  const twoFields = {
    event_name: { type: "string", title: "Event Name" },
    units: { type: "string", title: "Units" },
  };
  function serve(failFirst = false) {
    countdownStored = { event_name: "Launch", units: "days" };
    const patches: Array<{ config: Record<string, unknown> }> = [];
    server.use(
      http.get("/api/v1/plugins/countdown", () => detail(countdown, { ...countdownStored }, twoFields)),
      http.patch("/api/v1/plugins/countdown", async ({ request }) => {
        const body = (await request.json()) as { config: Record<string, unknown> };
        patches.push(body);
        if (failFirst && patches.length === 1) return HttpResponse.json({ detail: "disk full" }, { status: 500 });
        countdownStored = { ...body.config };
        return detail(countdown, countdownStored, twoFields);
      }),
    );
    return patches;
  }

  it("after a failed save, a retry does not resend a remote value the hub has since changed back", async () => {
    const patches = serve(true);
    const user = userEvent.setup();
    renderList();
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    await editEventName(user);
    countdownStored = { ...countdownStored, units: "weeks" };
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patches).toHaveLength(1)); // fails
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Event Name" })).toBeEnabled());
    countdownStored = { ...countdownStored, units: "days" }; // changed back elsewhere
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1]).toEqual({ config: { event_name: "Draft test", units: "days" } });
  });

  it("a draft kept while its row was hidden does not overwrite a field changed elsewhere meanwhile", async () => {
    const patches = serve();
    const user = userEvent.setup();
    const router = renderList();
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    const units = await screen.findByRole("textbox", { name: "Units" });
    await user.clear(units);
    await user.type(units, "hours");
    const search = screen.getByPlaceholderText("Search installed plugins...");
    await user.type(search, "Date");
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Installed" })).queryByRole("button", { name: /Countdown/ }),
      ).toBeNull(),
    );
    countdownStored = { ...countdownStored, event_name: "Remote" };
    await act(async () => {
      // Evicted: the remounted row's first read is the newer one (the review's sequence).
      router.queryClient.removeQueries({ queryKey: ["plugin", "countdown"] });
    });
    await user.clear(search);
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Units" })).toHaveValue("hours"));
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ config: { event_name: "Remote", units: "hours" } });
  });

  function musicFixture() {
    const music = {
      ...base,
      id: "music",
      name: "Music",
      base_plugin_id: "music",
      configured: false,
      source: { source_type: "registry" },
    };
    const props = { client_id: { type: "string", title: "Client ID" }, region: { type: "string", title: "Region" } };
    const state = {
      stored: { client_id: "", region: "us" } as Record<string, unknown>,
      patches: [] as unknown[],
      authorize: 0,
    };
    vi.stubGlobal("location", { ...window.location, origin: window.location.origin, assign: vi.fn() });
    server.use(
      http.get("/api/plugins", () =>
        HttpResponse.json({ plugins: [music], total: 1, enabled_count: 1, plugin_system_enabled: true }),
      ),
      http.get("/api/v1/plugins/music", () => detail(music as typeof countdown, { ...state.stored }, props)),
      http.patch("/api/v1/plugins/music", async ({ request }) => {
        const body = (await request.json()) as { config: Record<string, unknown> };
        state.patches.push(body);
        state.stored = { ...body.config };
        return detail(music as typeof countdown, state.stored, props);
      }),
      http.post("/api/oauth/connections/music/authorize", () => {
        state.authorize += 1;
        return HttpResponse.json({ flow: "relay", authorization_url: "https://accounts.example.com/a", device: null });
      }),
      http.get("/api/oauth/connections", () =>
        HttpResponse.json({
          connections: [
            {
              id: "music",
              plugin_id: "music",
              instance_label: null,
              plugin_name: "Music",
              provider_name: "Example Music",
              flows: ["relay"],
              configured: false,
              user_app: true,
              shared_app: false,
              client_id_setting: "client_id",
              client_secret_setting: null,
              app_setup_url: "",
              status: "disconnected",
              scopes: [],
              expires_at: null,
              connected_at: null,
              device: null,
            },
          ],
          redirect_uri: "https://fiestaboard.app/auth/oauth/redirect",
        }),
      ),
    );
    return state;
  }

  it("the sign-in's save keeps a sibling setting changed elsewhere (mocked OAuth, no grant)", async () => {
    const state = musicFixture();
    const user = userEvent.setup();
    const router = renderList();
    await act(async () => {
      await router.navigate("/integrations/music");
    });
    await user.type(await screen.findByLabelText("Client ID"), "app-A");
    state.stored = { ...state.stored, region: "eu" }; // elsewhere
    await user.click(screen.getByRole("button", { name: "Sign in with Example Music" }));
    await waitFor(() => expect(state.patches).toHaveLength(1));
    expect(state.patches[0]).toEqual({ config: { client_id: "app-A", region: "eu" } });
  });

  it("the sign-in stops before saving or authorizing when its app field changed elsewhere (mocked OAuth)", async () => {
    const state = musicFixture();
    const user = userEvent.setup();
    const router = renderList();
    await act(async () => {
      await router.navigate("/integrations/music");
    });
    await user.type(await screen.findByLabelText("Client ID"), "app-A");
    state.stored = { ...state.stored, client_id: "app-Z" }; // same field, elsewhere
    await user.click(screen.getByRole("button", { name: "Sign in with Example Music" }));
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(state.patches).toHaveLength(0);
    expect(state.authorize).toBe(0);
  });

  // FABLE-2717 S5: the message named no field ("…editing: . Save keeps…").
  it("names the field that changed elsewhere when the sign-in stops (mocked OAuth)", async () => {
    const state = musicFixture();
    const user = userEvent.setup();
    const router = renderList();
    await act(async () => {
      await router.navigate("/integrations/music");
    });
    await user.type(await screen.findByLabelText("Client ID"), "app-A");
    state.stored = { ...state.stored, client_id: "app-Z" }; // same field, elsewhere
    await user.click(screen.getByRole("button", { name: "Sign in with Example Music" }));
    const { toast } = await import("sonner");
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining("Changed on the hub while you were editing: Client ID."),
      ),
    );
    expect(toast.error).not.toHaveBeenCalledWith(expect.stringContaining("editing: ."));
    expect(state.patches).toHaveLength(0);
  });
});

// FABLE-2717 S3: a rebase that adopts another client's parent and child
// (a `remote-options` field with depends_on) must not let the child's
// "parent moved, so clear me" effect turn into a local edit that Save then
// writes, empty, over the other client's value.
describe("Integrations FABLE-2717 S3: an adopted parent change does not clear its adopted child", () => {
  const dependent = {
    event_name: { type: "string", title: "Event Name" },
    agency: { type: "string", title: "Transit Agency", enum: ["SF", "AC"], enumNames: ["SF Muni", "AC Transit"] },
    stop_code: {
      type: "string",
      title: "Stop",
      "ui:widget": "remote-options",
      "ui:options": { options_id: "stops", depends_on: ["agency"] },
    },
  };

  it("saves the other client's stop with its agency after a refresh rebased both into the draft", async () => {
    countdownStored = { event_name: "Launch", agency: "SF", stop_code: "13915" };
    const patches: Array<{ config: Record<string, unknown> }> = [];
    server.use(
      http.get("/api/v1/plugins/countdown", () => detail(countdown, { ...countdownStored }, dependent)),
      http.post("/api/plugins/countdown/options/stops", () =>
        HttpResponse.json({
          options: [
            { value: "13915", label: "Market St & 5th" },
            { value: "55555", label: "Broadway & 14th" },
          ],
        }),
      ),
      http.patch("/api/v1/plugins/countdown", async ({ request }) => {
        const body = (await request.json()) as { config: Record<string, unknown> };
        patches.push(body);
        countdownStored = { ...body.config };
        return detail(countdown, countdownStored, dependent);
      }),
    );
    const user = userEvent.setup();
    const router = renderList();
    await user.click(await screen.findByRole("button", { name: /Countdown/ }));
    await editEventName(user);
    // Another client moves the agency and picks a stop under it.
    countdownStored = { ...countdownStored, agency: "AC", stop_code: "55555" };
    await act(async () => {
      await router.queryClient.invalidateQueries({ queryKey: ["plugin", "countdown"] });
    });
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Transit Agency" })).toHaveTextContent("AC Transit"),
    );
    // Let the child field's parent-change effect run.
    await new Promise((resolve) => setTimeout(resolve, 50));
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0].config).toEqual({ event_name: "Draft test", agency: "AC", stop_code: "55555" });
  });
});

// FABLE-2717 S8: a drafted plugin removed by another client (not this tab's
// own uninstall) left a draft with no row to open, save or cancel, so the
// leave prompt guarded something unreachable.
describe("Integrations FABLE-2717 S8: a draft whose plugin is gone elsewhere is dropped", () => {
  const unloadPrevented = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  it("drops the draft once the list no longer has its plugin, so leaving does not ask", async () => {
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user);
    // Another client uninstalls Countdown; the next list read no longer has it.
    server.use(
      http.get("/api/plugins", () =>
        HttpResponse.json({ plugins: [datetime], total: 1, enabled_count: 1, plugin_system_enabled: true }),
      ),
    );
    await act(async () => {
      await router.queryClient.invalidateQueries({ queryKey: ["plugins"] });
    });
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Installed" })).queryByRole("button", { name: /Countdown/ }),
      ).toBeNull(),
    );
    expect(unloadPrevented()).toBe(false);
    await leaveForHome(router);
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("keeps the draft of a plugin the list still has (control)", async () => {
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user);
    await act(async () => {
      await router.queryClient.invalidateQueries({ queryKey: ["plugins"] });
    });
    expect(unloadPrevented()).toBe(true);
  });
});
