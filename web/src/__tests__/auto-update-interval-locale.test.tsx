/**
 * A10 (v11 live QA): the "Check for updates" card hardcoded its interval
 * labels, their descriptions and "Never" in English, so a German user read
 * "Every week" and "Check once a week. A good balance…" in a German page.
 * They now come from `systemUpdate.*` in the messages.
 *
 * Uses a two-locale i18next instance, like settings-toasts-locale.test.tsx.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { i18nHolder } = vi.hoisted(() => ({ i18nHolder: {} as { current?: import("i18next").i18n } }));

vi.mock("@/i18n/i18next", async () => {
  const { default: i18next } = await import("i18next");
  const { initReactI18next } = await import("react-i18next");
  const { default: en } = await import("../../messages/en.json");
  const { default: de } = await import("../../messages/de.json");

  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { en: { translation: en }, de: { translation: de } },
    lng: "en",
    fallbackLng: "en",
    interpolation: { escapeValue: false, prefix: "{{", suffix: "}}" },
    returnNull: false,
    react: { useSuspense: false },
  });
  i18nHolder.current = instance;
  return { default: instance };
});
vi.unmock("@/i18n/translations");

import { AutoUpdateIntervalCard } from "@/components/settings/auto-update-interval";

import de from "../../messages/de.json";
import en from "../../messages/en.json";

function withClient(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
}

beforeEach(async () => {
  await act(async () => {
    await i18nHolder.current!.changeLanguage("de");
  });
});

describe("Check for updates card follows the language (A10)", () => {
  it("describes the selected interval in German", async () => {
    render(withClient(<AutoUpdateIntervalCard />));
    expect(await screen.findByText(de.systemUpdate.intervalDescriptions.weekly)).toBeInTheDocument();
    expect(screen.queryByText(en.systemUpdate.intervalDescriptions.weekly)).not.toBeInTheDocument();
  });

  it("labels the selected interval in German", async () => {
    render(withClient(<AutoUpdateIntervalCard />));
    const trigger = await screen.findByRole("combobox", { name: de.systemUpdate.intervalSelectAriaLabel });
    expect(trigger).toHaveTextContent(de.systemUpdate.intervalLabels.weekly);
  });

  it("says a check has never run in German", async () => {
    render(withClient(<AutoUpdateIntervalCard />));
    const never = de.systemUpdate.lastCheckedNever;
    expect(
      await screen.findByText(de.systemUpdate.lastChecked.replace("{time}", never), { exact: false }),
    ).toBeInTheDocument();
  });
});
