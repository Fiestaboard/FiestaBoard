import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "./mocks/server";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));

vi.mock("@/hooks/use-router", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => "/settings",
}));

import { toast } from "sonner";

import { MqttSettingsCard } from "@/components/settings/mqtt-settings";

const API_BASE = "/api";

function TestWrapper({ children }: { children: React.ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

describe("MqttSettingsCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the MQTT settings card with title", async () => {
    render(<MqttSettingsCard />, { wrapper: TestWrapper });

    await waitFor(() => {
      expect(screen.getByText("Home Assistant (MQTT)")).toBeInTheDocument();
    });
  });

  it("shows the enable/disable toggle", async () => {
    render(<MqttSettingsCard />, { wrapper: TestWrapper });

    await waitFor(() => {
      expect(screen.getByRole("switch")).toBeInTheDocument();
    });
  });

  it("names the enable toggle for assistive tech", async () => {
    render(<MqttSettingsCard />, { wrapper: TestWrapper });

    expect(await screen.findByRole("switch", { name: "Home Assistant (MQTT)" })).toBeInTheDocument();
  });

  it("shows description text", async () => {
    render(<MqttSettingsCard />, { wrapper: TestWrapper });

    await waitFor(() => {
      expect(screen.getByText(/Expose FiestaBoard as a device in Home Assistant/)).toBeInTheDocument();
    });
  });

  it("shows broker configuration section", async () => {
    render(<MqttSettingsCard />, { wrapper: TestWrapper });

    await waitFor(() => {
      expect(screen.getByText("Broker configuration")).toBeInTheDocument();
    });
  });

  it("shows Connected badge when MQTT is enabled and connected", async () => {
    server.use(
      http.get(`${API_BASE}/settings/mqtt`, () =>
        HttpResponse.json({
          enabled: true,
          broker_host: "192.168.1.10",
          broker_port: 1883,
          username: "ha_user",
          password: "***",
          external_url: "http://192.168.1.50:4420",
        }),
      ),
      http.get(`${API_BASE}/mqtt/status`, () =>
        HttpResponse.json({
          enabled: true,
          connected: true,
          running: true,
        }),
      ),
    );

    render(<MqttSettingsCard />, { wrapper: TestWrapper });

    await waitFor(() => {
      expect(screen.getByText("Connected")).toBeInTheDocument();
    });
  });

  it("shows Disconnected badge when MQTT is enabled but not connected", async () => {
    server.use(
      http.get(`${API_BASE}/settings/mqtt`, () =>
        HttpResponse.json({
          enabled: true,
          broker_host: "192.168.1.10",
          broker_port: 1883,
          username: "",
          password: "",
          external_url: "",
        }),
      ),
      http.get(`${API_BASE}/mqtt/status`, () =>
        HttpResponse.json({
          enabled: true,
          connected: false,
          running: true,
        }),
      ),
    );

    render(<MqttSettingsCard />, { wrapper: TestWrapper });

    await waitFor(() => {
      expect(screen.getByText("Disconnected")).toBeInTheDocument();
    });
  });

  it("does not show connection badge when MQTT is disabled", async () => {
    render(<MqttSettingsCard />, { wrapper: TestWrapper });

    await waitFor(() => {
      expect(screen.getByText("Home Assistant (MQTT)")).toBeInTheDocument();
    });

    expect(screen.queryByText("Connected")).not.toBeInTheDocument();
    expect(screen.queryByText("Disconnected")).not.toBeInTheDocument();
  });

  // A8: Save cleared the draft before the refetch landed, so the form fell
  // back to the old values (or the built-in defaults) until a reload.
  it("keeps showing what was saved while the settings refetch is in flight", async () => {
    let reads = 0;
    server.use(
      http.get(`${API_BASE}/settings/mqtt`, async () => {
        reads += 1;
        // The refetch after the save never lands within the test.
        if (reads > 1) await new Promise(() => undefined);
        return HttpResponse.json({
          enabled: false,
          broker_host: "localhost",
          broker_port: 1883,
          username: "",
          password: "",
          external_url: "",
        });
      }),
    );
    const user = userEvent.setup();
    render(<MqttSettingsCard />, { wrapper: TestWrapper });
    await user.click(await screen.findByText("Broker configuration"));
    const host = screen.getByLabelText("Broker Host");
    await user.clear(host);
    await user.type(host, "broker.example.com");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument());
    expect(screen.getByLabelText("Broker Host")).toHaveValue("broker.example.com");
  });
  describe("when the hub refuses the broker settings (422)", () => {
    function refuse() {
      server.use(
        http.get(`${API_BASE}/settings/mqtt`, () =>
          HttpResponse.json({
            enabled: false,
            broker_host: "localhost",
            broker_port: 1883,
            username: "",
            password: "",
            external_url: "",
          }),
        ),
        http.put(`${API_BASE}/settings/mqtt`, () =>
          HttpResponse.json(
            {
              detail: [
                {
                  loc: ["body", "broker_port"],
                  msg: "Input should be less than or equal to 65535",
                  type: "less_than_equal",
                  ctx: { le: 65535 },
                },
                {
                  loc: ["body", "external_url"],
                  msg: "Value error, external_url must be an http:// or https:// URL",
                  type: "value_error",
                },
              ],
            },
            { status: 422 },
          ),
        ),
      );
    }

    async function submitBadValues() {
      const user = userEvent.setup();
      render(<MqttSettingsCard />, { wrapper: TestWrapper });
      await user.click(await screen.findByText("Broker configuration"));
      const port = screen.getByLabelText("Port");
      await user.clear(port);
      await user.type(port, "99999");
      const url = screen.getByLabelText("External URL");
      await user.type(url, "not a url");
      await user.click(screen.getByRole("button", { name: "Save" }));
      return { user, port, url };
    }

    it("marks each refused field and says what to fix under it", async () => {
      refuse();
      const { port, url } = await submitBadValues();
      await waitFor(() => expect(port).toHaveAttribute("aria-invalid", "true"));
      expect(port).toHaveAccessibleDescription("Use a port from 1 to 65535.");
      expect(url).toHaveAttribute("aria-invalid", "true");
      expect(url).toHaveAccessibleDescription(
        expect.stringContaining("Start with http:// or https://, for example http://192.168.1.50:4420."),
      );
    });

    it("toasts words, not the hub's JSON", async () => {
      refuse();
      await submitBadValues();
      await waitFor(() => expect(toast.error).toHaveBeenCalled());
      const shown = String(vi.mocked(toast.error).mock.calls.at(-1)?.[0]);
      expect(shown).toBe("Check the highlighted settings, then save again.");
    });

    it("clears a field's message once that field is edited", async () => {
      refuse();
      const { user, port, url } = await submitBadValues();
      await waitFor(() => expect(port).toHaveAttribute("aria-invalid", "true"));
      await user.type(port, "{Backspace}");
      expect(port).not.toHaveAttribute("aria-invalid");
      expect(url).toHaveAttribute("aria-invalid", "true");
    });
  });
});
