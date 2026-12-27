/**
 * Settings › MQTT and Settings › AI provider keep unsaved drafts like
 * Location does: leaving the section with an edit asks Keep editing /
 * Discard and leave, a reload asks the browser, and a saved card is clean.
 *
 * Coordinator follow-up to FABLE-2717: #2717 guarded only Location among the
 * Settings cards; the MQTT broker fields and the AI provider list held drafts
 * that a section change dropped silently.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, Link, Outlet, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AiSettings } from "@/components/settings/ai-settings";
import { MqttSettingsCard } from "@/components/settings/mqtt-settings";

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

function app(card: React.ReactNode) {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <>
            <Link to="/settings/appearance">Appearance</Link>
            <Outlet />
          </>
        ),
        children: [
          { path: "settings/section", element: card },
          { path: "settings/appearance", element: <p>Appearance section</p> },
        ],
      },
    ],
    { initialEntries: ["/settings/section"] },
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}
    >
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

function unloadPrevented() {
  const event = new Event("beforeunload", { cancelable: true });
  act(() => void window.dispatchEvent(event));
  return event.defaultPrevented;
}

describe("Settings › MQTT keeps an unsaved broker edit", () => {
  let mqtt: Record<string, unknown>;
  beforeEach(() => {
    mqtt = {
      enabled: true,
      broker_host: "broker.example.com",
      broker_port: 1883,
      username: "",
      password: "",
      external_url: "",
    };
    server.use(
      http.get("/api/settings/mqtt", () => HttpResponse.json(mqtt)),
      http.put("/api/settings/mqtt", async ({ request }) => {
        mqtt = { ...mqtt, ...((await request.json()) as Record<string, unknown>) };
        return HttpResponse.json(mqtt);
      }),
      http.get("/api/mqtt/status", () => HttpResponse.json({ enabled: true, connected: false, running: true })),
    );
  });

  async function editHost(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByText("Broker configuration"));
    const host = await screen.findByLabelText("Broker Host");
    await user.clear(host);
    await user.type(host, "mqtt.example.org");
    return host;
  }

  it("asks before leaving the section with an edited host; Keep editing keeps it", async () => {
    const user = userEvent.setup();
    app(<MqttSettingsCard />);
    const host = await editHost(user);
    expect(unloadPrevented()).toBe(true);
    await user.click(screen.getByRole("link", { name: "Appearance" }));
    expect(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(host).toHaveValue("mqtt.example.org");
    expect(screen.queryByText("Appearance section")).not.toBeInTheDocument();
  });

  it("is clean once saved, and leaves without asking", async () => {
    const user = userEvent.setup();
    app(<MqttSettingsCard />);
    await editHost(user);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mqtt.broker_host).toBe("mqtt.example.org"));
    await waitFor(() => expect(unloadPrevented()).toBe(false));
    await user.click(screen.getByRole("link", { name: "Appearance" }));
    expect(await screen.findByText("Appearance section")).toBeInTheDocument();
  });

  it("is clean when the host is typed back to the stored value", async () => {
    const user = userEvent.setup();
    app(<MqttSettingsCard />);
    const host = await editHost(user);
    await user.clear(host);
    await user.type(host, "broker.example.com");
    expect(unloadPrevented()).toBe(false);
  });
});

describe("Settings › AI provider keeps an unsaved provider", () => {
  beforeEach(() => {
    server.use(
      http.get("/api/settings/ai", () =>
        HttpResponse.json({
          enabled: true,
          providers: [],
          default_provider_id: null,
          approval_mode: "ask",
          max_model_calls: null,
          max_tool_calls: null,
        }),
      ),
    );
  });

  it("asks before leaving the section with an added, unsaved provider", async () => {
    const user = userEvent.setup();
    app(<AiSettings />);
    await screen.findByText(/no providers configured yet/i);
    await user.click(screen.getByRole("button", { name: /add provider/i }));
    await user.click(screen.getByRole("button", { name: "Advanced (custom endpoint)" }));
    expect(unloadPrevented()).toBe(true);
    await user.click(screen.getByRole("link", { name: "Appearance" }));
    expect(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Discard and leave" }));
    expect(await screen.findByText("Appearance section")).toBeInTheDocument();
  });

  it("leaves without asking when nothing was changed", async () => {
    const user = userEvent.setup();
    app(<AiSettings />);
    await screen.findByText(/no providers configured yet/i);
    expect(unloadPrevented()).toBe(false);
    await user.click(screen.getByRole("link", { name: "Appearance" }));
    expect(await screen.findByText("Appearance section")).toBeInTheDocument();
  });
});
