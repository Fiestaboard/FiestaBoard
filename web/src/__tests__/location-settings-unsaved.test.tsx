/**
 * Settings › Language & time › Location keeps a typed coordinate safe and
 * never saves half a location.
 *
 * Review 2026-12: typing 40 into an empty Latitude (Save enabled) and moving
 * to Appearance and back dropped it with no warning. Settings sections are
 * their own paths, so leaving the section now asks Keep editing / Discard and
 * leave, and a reload asks the browser. Saving one coordinate without the
 * other used to store a location sun times cannot use.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, Link, Outlet, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LocationSettingsCard } from "@/components/settings/location-settings";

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

// The hub's real shapes: GET and PUT both answer the stored pair itself
// (src/settings/routes.py). Stateful, so a refetch reads what a PUT stored.
type Pair = { latitude: number | null; longitude: number | null };
let stored: Pair;
let puts: Record<string, unknown>[] = [];
/** Resolves held PUTs (see `holdPuts`). */
let releasePut: (() => void) | null = null;
let failPuts = false;
let holdPuts = false;
function resetHub(initial: Pair = { latitude: null, longitude: null }) {
  stored = { ...initial };
  puts = [];
  failPuts = false;
  holdPuts = false;
  releasePut = null;
}
beforeEach(() => {
  resetHub();
  server.use(
    http.get("/api/settings/location", () => HttpResponse.json(stored)),
    http.put("/api/settings/location", async ({ request }) => {
      const body = (await request.json()) as Pair;
      puts.push(body);
      if (holdPuts) await new Promise<void>((resolve) => (releasePut = resolve));
      if (failPuts) return HttpResponse.json({ detail: "disk full" }, { status: 500 });
      stored = { ...stored, ...body };
      return HttpResponse.json(stored);
    }),
  );
});
async function unloadPrevented() {
  const event = new Event("beforeunload", { cancelable: true });
  act(() => void window.dispatchEvent(event));
  return event.defaultPrevented;
}

function app() {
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
          { path: "settings/language-time", element: <LocationSettingsCard /> },
          { path: "settings/appearance", element: <p>Appearance section</p> },
        ],
      },
    ],
    { initialEntries: ["/settings/language-time"] },
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

describe("Location settings keep unsaved coordinates", () => {
  it("asks before leaving the section with a typed coordinate; Keep editing keeps it", async () => {
    const user = userEvent.setup();
    app();
    const latitude = await screen.findByLabelText("Latitude");
    await user.type(latitude, "40");
    await user.click(screen.getByRole("link", { name: "Appearance" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" });
    expect(dialog).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.getByLabelText("Latitude")).toHaveValue(40);
    expect(screen.queryByText("Appearance section")).not.toBeInTheDocument();
  });

  it("leaves when Discard and leave is chosen", async () => {
    const user = userEvent.setup();
    app();
    await user.type(await screen.findByLabelText("Latitude"), "40");
    await user.click(screen.getByRole("link", { name: "Appearance" }));
    // The destructive choice looks destructive, as in Compose (FABLE-2717 S4).
    expect(await screen.findByRole("button", { name: "Discard and leave" })).toHaveAttribute(
      "data-variant",
      "destructive",
    );
    await user.click(await screen.findByRole("button", { name: "Discard and leave" }));
    expect(await screen.findByText("Appearance section")).toBeInTheDocument();
    expect(puts).toEqual([]);
  });

  it("asks the browser before a reload only while a coordinate is unsaved", async () => {
    const user = userEvent.setup();
    app();
    const latitude = await screen.findByLabelText("Latitude");
    const clean = new Event("beforeunload", { cancelable: true });
    act(() => void window.dispatchEvent(clean));
    expect(clean.defaultPrevented).toBe(false);
    await user.type(latitude, "40");
    const dirty = new Event("beforeunload", { cancelable: true });
    act(() => void window.dispatchEvent(dirty));
    expect(dirty.defaultPrevented).toBe(true);
  });

  it("leaves without asking once the location is saved", async () => {
    const user = userEvent.setup();
    app();
    await user.type(await screen.findByLabelText("Latitude"), "40.7128");
    await user.type(screen.getByLabelText("Longitude"), "-74.006");
    await user.click(screen.getByRole("button", { name: "Save" }));
    // Completed, not just sent: the hub stored it and the form is clean again.
    await waitFor(() => expect(stored).toEqual({ latitude: 40.7128, longitude: -74.006 }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeDisabled());
    expect(await unloadPrevented()).toBe(false);
    await user.click(screen.getByRole("link", { name: "Appearance" }));
    expect(await screen.findByText("Appearance section")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});

describe("Location settings validate coordinates where they are typed", () => {
  it("does not save half a location, and says which field needs a value", async () => {
    const user = userEvent.setup();
    app();
    await user.type(await screen.findByLabelText("Latitude"), "40");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const longitude = screen.getByLabelText("Longitude");
    expect(longitude).toHaveAttribute("aria-invalid", "true");
    expect(longitude).toHaveAccessibleDescription("Enter both latitude and longitude, or clear both.");
    expect(longitude).toHaveFocus();
    expect(puts).toEqual([]);
  });

  it("marks an out-of-range latitude on the field itself", async () => {
    const user = userEvent.setup();
    app();
    await user.type(await screen.findByLabelText("Latitude"), "95");
    await user.type(screen.getByLabelText("Longitude"), "10");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const latitude = screen.getByLabelText("Latitude");
    expect(latitude).toHaveAttribute("aria-invalid", "true");
    expect(latitude).toHaveAccessibleDescription("Latitude must be a number between -90 and 90");
    expect(latitude).toHaveFocus();
    expect(puts).toEqual([]);
  });

  it("clears a field's error as soon as it is edited", async () => {
    const user = userEvent.setup();
    app();
    await user.type(await screen.findByLabelText("Latitude"), "95");
    await user.type(screen.getByLabelText("Longitude"), "10");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const latitude = screen.getByLabelText("Latitude");
    await user.clear(latitude);
    await user.type(latitude, "45");
    expect(latitude).not.toHaveAttribute("aria-invalid", "true");
  });
});

// Independent re-review 2026-12: saves in flight, failures, and stale state.
describe("Location settings never lose a newer edit or claim an unsaved state", () => {
  it("keeps the fields read-only while a save is in flight, so no newer edit can be overtaken", async () => {
    const user = userEvent.setup();
    app();
    await user.type(await screen.findByLabelText("Latitude"), "40.7128");
    await user.type(screen.getByLabelText("Longitude"), "-74.006");
    holdPuts = true;
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(screen.getByLabelText("Latitude")).toHaveAttribute("readonly");
    await user.type(screen.getByLabelText("Latitude"), "9");
    expect(screen.getByLabelText("Latitude")).toHaveValue(40.7128);
    act(() => releasePut!());
    await waitFor(() => expect(screen.getByLabelText("Latitude")).not.toHaveAttribute("readonly"));
    expect(puts[0]).toEqual({ latitude: 40.7128, longitude: -74.006 });
  });

  it("keeps an edit made after the save resolved but before its refetch, and still guards it", async () => {
    const user = userEvent.setup();
    let releaseGet: (() => void) | null = null;
    let gets = 0;
    server.use(
      http.get("/api/settings/location", async () => {
        // Only the refetch after the save is held: the first read and Save's
        // own pre-save read (FABLE-2717 S7) answer at once.
        if (puts.length > 0) {
          gets += 1;
          await new Promise<void>((resolve) => (releaseGet = resolve));
        }
        return HttpResponse.json(stored);
      }),
    );
    app();
    await user.type(await screen.findByLabelText("Latitude"), "40");
    await user.type(screen.getByLabelText("Longitude"), "-74");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(stored).toEqual({ latitude: 40, longitude: -74 }));
    await waitFor(() => expect(gets).toBe(1));
    const latitude = screen.getByLabelText("Latitude");
    await waitFor(() => expect(latitude).not.toHaveAttribute("readonly"));
    await user.clear(latitude);
    await user.type(latitude, "41");
    act(() => releaseGet!());
    await waitFor(() => expect(releaseGet).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByLabelText("Latitude")).toHaveValue(41);
    expect(await unloadPrevented()).toBe(true);
    await user.click(screen.getByRole("link", { name: "Appearance" }));
    expect(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
  });

  it("keeps the values and the guard when a save fails, and saves on retry", async () => {
    const user = userEvent.setup();
    app();
    await user.type(await screen.findByLabelText("Latitude"), "40");
    await user.type(screen.getByLabelText("Longitude"), "-74");
    failPuts = true;
    await user.click(screen.getByRole("button", { name: "Save" }));
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByLabelText("Latitude")).toHaveValue(40);
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    expect(await unloadPrevented()).toBe(true);
    failPuts = false;
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(stored).toEqual({ latitude: 40, longitude: -74 }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeDisabled());
    expect(await unloadPrevented()).toBe(false);
  });

  it("leaves the stored pair on screen when Clear fails, and empties it only once Clear works", async () => {
    resetHub({ latitude: 40.7128, longitude: -74.006 });
    const user = userEvent.setup();
    app();
    await waitFor(() => expect(screen.getByLabelText("Latitude")).toHaveValue(40.7128));
    failPuts = true;
    await user.click(screen.getByRole("button", { name: "Clear" }));
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByLabelText("Latitude")).toHaveValue(40.7128);
    expect(screen.getByLabelText("Longitude")).toHaveValue(-74.006);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(stored).toEqual({ latitude: 40.7128, longitude: -74.006 });
    failPuts = false;
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(stored).toEqual({ latitude: null, longitude: null }));
    await waitFor(() => expect(screen.getByLabelText("Latitude")).toHaveValue(null));
  });

  it("keeps a local draft when Clear fails", async () => {
    resetHub({ latitude: 40.7128, longitude: -74.006 });
    const user = userEvent.setup();
    app();
    const latitude = await screen.findByLabelText("Latitude");
    await waitFor(() => expect(latitude).toHaveValue(40.7128));
    await user.clear(latitude);
    await user.type(latitude, "41");
    failPuts = true;
    await user.click(screen.getByRole("button", { name: "Clear" }));
    // A typed draft is asked about first (FABLE-2717 S7).
    await user.click(await screen.findByRole("button", { name: "Clear location" }));
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(latitude).toHaveValue(41);
    expect(await unloadPrevented()).toBe(true);
  });

  it("is clean again when a coordinate is typed back to the stored value", async () => {
    resetHub({ latitude: 40.7128, longitude: -74.006 });
    const user = userEvent.setup();
    app();
    const latitude = await screen.findByLabelText("Latitude");
    await waitFor(() => expect(latitude).toHaveValue(40.7128));
    await user.clear(latitude);
    await user.type(latitude, "41");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    await user.clear(latitude);
    await user.type(latitude, "40.7128");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(await unloadPrevented()).toBe(false);
    await user.click(screen.getByRole("link", { name: "Appearance" }));
    expect(await screen.findByText("Appearance section")).toBeInTheDocument();
  });

  it("drops a stale 'enter both' error once geolocation fills both fields", async () => {
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (ok: PositionCallback) =>
          ok({ coords: { latitude: 51.5074, longitude: -0.1278 } } as GeolocationPosition),
      },
    });
    const user = userEvent.setup();
    app();
    await user.type(await screen.findByLabelText("Latitude"), "40");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByLabelText("Longitude")).toHaveAttribute("aria-invalid", "true");
    await user.click(screen.getByRole("button", { name: "Use my location" }));
    await waitFor(() => expect(screen.getByLabelText("Longitude")).toHaveValue(-0.1278));
    expect(screen.getByLabelText("Longitude")).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByText("Enter both latitude and longitude, or clear both.")).not.toBeInTheDocument();
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: undefined });
  });

  // :14510 review: clearing the lone latitude left Longitude's red "enter both"
  // error up although both fields were now blank (which is valid: no location).
  it("drops the other field's 'enter both' error once the lone coordinate is cleared", async () => {
    const user = userEvent.setup();
    app();
    const latitude = await screen.findByLabelText("Latitude");
    await user.type(latitude, "40");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const longitude = screen.getByLabelText("Longitude");
    expect(longitude).toHaveAttribute("aria-invalid", "true");
    await user.clear(latitude);
    expect(longitude).not.toHaveAttribute("aria-invalid");
    expect(longitude).not.toHaveAccessibleDescription();
    expect(screen.queryByText("Enter both latitude and longitude, or clear both.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("drops the 'enter both' error once the missing coordinate is typed", async () => {
    const user = userEvent.setup();
    app();
    await user.type(await screen.findByLabelText("Latitude"), "40");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const longitude = screen.getByLabelText("Longitude");
    await user.type(longitude, "-74");
    expect(longitude).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByText("Enter both latitude and longitude, or clear both.")).not.toBeInTheDocument();
  });

  it("keeps a range error on its own field when the other field is edited", async () => {
    const user = userEvent.setup();
    app();
    await user.type(await screen.findByLabelText("Latitude"), "95");
    await user.type(screen.getByLabelText("Longitude"), "10");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.type(screen.getByLabelText("Longitude"), "1");
    expect(screen.getByLabelText("Latitude")).toHaveAttribute("aria-invalid", "true");
  });

  it("mirrors the latitude-only rule for a longitude typed alone", async () => {
    const user = userEvent.setup();
    app();
    await user.type(await screen.findByLabelText("Longitude"), "-74");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const latitude = screen.getByLabelText("Latitude");
    expect(latitude).toHaveAttribute("aria-invalid", "true");
    expect(latitude).toHaveFocus();
    expect(puts).toEqual([]);
  });
});

// Independent provisional review 2026-12-16 (P1 4): a late position must not
// overwrite what was typed (or cleared) after asking for it.
describe("Location settings: a late geolocation answer never overwrites newer input", () => {
  let deliver: ((lat: number, lon: number) => void) | null = null;
  beforeEach(() => {
    deliver = null;
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (ok: PositionCallback) => {
          deliver = (latitude, longitude) => ok({ coords: { latitude, longitude } } as GeolocationPosition);
        },
      },
    });
  });

  it("keeps a pair typed while the position was pending, and saves that pair", async () => {
    const user = userEvent.setup();
    app();
    await user.click(await screen.findByRole("button", { name: "Use my location" }));
    await waitFor(() => expect(deliver).not.toBeNull());
    await user.type(screen.getByLabelText("Latitude"), "10");
    await user.type(screen.getByLabelText("Longitude"), "20");
    act(() => deliver!(51.5074, -0.1278));
    expect(screen.getByLabelText("Latitude")).toHaveValue(10);
    expect(screen.getByLabelText("Longitude")).toHaveValue(20);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(stored).toEqual({ latitude: 10, longitude: 20 }));
  });

  it("does not refill a location that was cleared while the position was pending", async () => {
    resetHub({ latitude: 40.7128, longitude: -74.006 });
    const user = userEvent.setup();
    app();
    await waitFor(() => expect(screen.getByLabelText("Latitude")).toHaveValue(40.7128));
    await user.click(screen.getByRole("button", { name: "Use my location" }));
    await waitFor(() => expect(deliver).not.toBeNull());
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(stored).toEqual({ latitude: null, longitude: null }));
    await waitFor(() => expect(screen.getByLabelText("Latitude")).toHaveValue(null));
    act(() => deliver!(51.5074, -0.1278));
    expect(screen.getByLabelText("Latitude")).toHaveValue(null);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("still fills both fields when nothing was typed meanwhile", async () => {
    const user = userEvent.setup();
    app();
    await user.click(await screen.findByRole("button", { name: "Use my location" }));
    await waitFor(() => expect(deliver).not.toBeNull());
    act(() => deliver!(51.5074, -0.1278));
    expect(screen.getByLabelText("Latitude")).toHaveValue(51.5074);
    expect(screen.getByLabelText("Longitude")).toHaveValue(-0.1278);
  });
});

// FABLE-2717 S7: Location gets the same care as the other settings. Save does
// not overwrite a pair stored elsewhere since this form's read, and Clear
// does not drop a typed pair without asking.
describe("Location settings FABLE-2717 S7: remote changes and Clear", () => {
  it("stops Save when the location changed elsewhere since the read, says so, and saves on a second Save", async () => {
    resetHub({ latitude: 40.7128, longitude: -74.006 });
    const user = userEvent.setup();
    app();
    const latitude = await screen.findByLabelText("Latitude");
    await waitFor(() => expect(latitude).toHaveValue(40.7128));
    await user.clear(latitude);
    await user.type(latitude, "41");
    stored = { latitude: 51.5074, longitude: -0.1278 }; // another client, unseen here
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/changed elsewhere/i);
    expect(puts).toHaveLength(0);
    expect(latitude).toHaveValue(41);
    expect(await unloadPrevented()).toBe(true);
    // Informed: Save again writes what was typed.
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(puts).toEqual([{ latitude: 41, longitude: -74.006 }]));
  });

  it("saves at once when nothing changed elsewhere (control)", async () => {
    resetHub({ latitude: 40.7128, longitude: -74.006 });
    const user = userEvent.setup();
    app();
    const latitude = await screen.findByLabelText("Latitude");
    await waitFor(() => expect(latitude).toHaveValue(40.7128));
    await user.clear(latitude);
    await user.type(latitude, "41");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(puts).toEqual([{ latitude: 41, longitude: -74.006 }]));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("asks before Clear drops a typed pair; Keep editing keeps it and clears nothing", async () => {
    resetHub({ latitude: 40.7128, longitude: -74.006 });
    const user = userEvent.setup();
    app();
    const latitude = await screen.findByLabelText("Latitude");
    await waitFor(() => expect(latitude).toHaveValue(40.7128));
    await user.clear(latitude);
    await user.type(latitude, "41");
    await user.click(screen.getByRole("button", { name: "Clear" }));
    const ask = await screen.findByRole("alertdialog", { name: "Clear the location?" });
    expect(ask).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(puts).toHaveLength(0);
    expect(latitude).toHaveValue(41);
  });

  it("clears at once when nothing is typed (no question)", async () => {
    resetHub({ latitude: 40.7128, longitude: -74.006 });
    const user = userEvent.setup();
    app();
    await waitFor(async () => expect(await screen.findByLabelText("Latitude")).toHaveValue(40.7128));
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(puts).toEqual([{ latitude: null, longitude: null }]));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});
