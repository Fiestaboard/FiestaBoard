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
  return router;
}

async function leaveForHome(router: ReturnType<typeof renderList>) {
  await act(async () => {
    await router.navigate("/");
  });
}

beforeEach(() => {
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
    http.get("/api/v1/plugins/countdown", () =>
      detail(countdown, { event_name: "Launch" }, { event_name: { type: "string", title: "Event Name" } }),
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
    server.use(http.patch("/api/v1/plugins/countdown", () => HttpResponse.json(countdown)));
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
      expect(within(screen.getByRole("list", { name: "Installed" })).queryByRole("button", { name: /Countdown/ })).toBeNull(),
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
        return HttpResponse.json(countdown);
      }),
    );
    return { sent, release: () => act(() => release!()) };
  }

  it("keeps a colour rule added while the pane's save was in flight, open and guarded", async () => {
    const patch = holdPatch("countdown");
    const user = userEvent.setup();
    const router = renderList();
    await editEventName(user);
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patch.sent).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "Add Field" }));
    await user.type(screen.getByPlaceholderText("Field name (e.g., temperature)"), "temperature");
    await user.click(screen.getByRole("button", { name: "Add" }));
    patch.release();
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(patch.sent[0]).toEqual({ config: { event_name: "Draft test" } });
    // Still open with the newer edit, and still guarded.
    expect(screen.getByRole("textbox", { name: "Event Name" })).toHaveValue("Draft test");
    await waitFor(() => expect(screen.getByText("Unsaved changes")).toBeInTheDocument());
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    await leaveForHome(router);
    expect(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
  });

  it("keeps the full page open (no exit) when an edit was made while its save was in flight", async () => {
    const patch = holdPatch("countdown");
    const user = userEvent.setup();
    const router = renderList();
    await act(async () => {
      await router.navigate("/integrations/countdown");
    });
    await editEventName(user);
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(patch.sent).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "Add Field" }));
    await user.type(screen.getByPlaceholderText("Field name (e.g., temperature)"), "temperature");
    await user.click(screen.getByRole("button", { name: "Add" }));
    patch.release();
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(router.state.location.pathname).toBe("/integrations/countdown");
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
  });

  const external = { ...countdown, source: { source_type: "git" } };
  function withExternalCountdown(uninstall: () => Response | Promise<Response>) {
    let installed = [external, datetime];
    server.use(
      http.get("/api/plugins", () =>
        HttpResponse.json({ plugins: installed, total: installed.length, enabled_count: 2, plugin_system_enabled: true }),
      ),
      http.get("/api/v1/plugins/countdown", () =>
        detail(external as typeof countdown, { event_name: "Launch" }, { event_name: { type: "string", title: "Event Name" } }),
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
      expect(within(screen.getByRole("list", { name: "Installed" })).queryByRole("button", { name: /Countdown/ })).toBeNull(),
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
      expect(within(screen.getByRole("list", { name: "Installed" })).queryByRole("button", { name: /Countdown/ })).toBeNull(),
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
  function holdPatch(id: string, reply: Record<string, unknown>) {
    const sent: unknown[] = [];
    let release: (() => void) | null = null;
    server.use(
      http.patch(`/api/v1/plugins/${id}`, async ({ request }) => {
        sent.push(await request.json());
        await new Promise<void>((resolve) => (release = resolve));
        return HttpResponse.json(reply);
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
    const patch = holdPatch("countdown", countdown);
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
    const patch = holdPatch("countdown", countdown);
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
        detail(external as typeof countdown, { event_name: "Launch" }, { event_name: { type: "string", title: "Event Name" } }),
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

  it("guards a Client ID changed while the sign-in's save was in flight (mocked OAuth, no grant)", async () => {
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
    await user.clear(clientId);
    await user.type(clientId, "app-B");
    patch.release();
    await waitFor(() => expect(screen.getByLabelText("Client ID")).toHaveValue("app-B"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(patch.sent[0]).toEqual({ config: { client_id: "app-A" } });
    // The sign-in with the superseded app-A stops and says why (review 2026-12-16).
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("changed while they were saving")));
    expect(authorizeCalls).toBe(0);
    expect(assign).not.toHaveBeenCalled();
    expect(unloadPrevented()).toBe(true);
    await leaveForHome(router);
    expect(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
  });

  it("keeps a remounted row read-only while an earlier save of the same plugin is in flight", async () => {
    const patch = holdPatch("countdown", countdown);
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
        detail(external as typeof countdown, { event_name: "Launch" }, { event_name: { type: "string", title: "Event Name" } }),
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
        detail(external as typeof countdown, { event_name: "Launch" }, { event_name: { type: "string", title: "Event Name" } }),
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
    expect(within(screen.getByRole("list", { name: "Installed" })).getByRole("button", { name: /Countdown/ })).toBeInTheDocument();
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
        return HttpResponse.json(countdown);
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
    const music = { ...base, id: "music", name: "Music", base_plugin_id: "music", configured: false, source: { source_type: "registry" } };
    const patches: unknown[] = [];
    let release: (() => void) | null = null;
    let authorizeCalls = 0;
    vi.stubGlobal("location", { ...window.location, origin: window.location.origin, assign: vi.fn() });
    server.use(
      http.get("/api/plugins", () => HttpResponse.json({ plugins: [music], total: 1, enabled_count: 1, plugin_system_enabled: true })),
      http.get("/api/v1/plugins/music", () =>
        detail(music as typeof countdown, {}, { client_id: { type: "string", title: "Client ID" }, label: { type: "string", title: "Label" } }),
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
            { id: "music", plugin_id: "music", instance_label: null, plugin_name: "Music", provider_name: "Example Music", flows: ["relay"], configured: false, user_app: true, shared_app: false, client_id_setting: "client_id", client_secret_setting: null, app_setup_url: "", status: "disconnected", scopes: [], expires_at: null, connected_at: null, device: null },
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
