// Must stay first: TEST_NOW skews the clock before anything reads it.
import "./test-now";
import "@testing-library/jest-dom/vitest";
// Eagerly initialize i18next before any component imports run. The
// `@/i18n/translations` hook delegates to react-i18next + this config;
// without it, useTranslations() in a test would crash on the first call.
// en messages are statically imported so lookups resolve synchronously.
import "../i18n/i18next";

import { cleanup, configure } from "@testing-library/react";
import React from "react";
import { afterAll, afterEach, beforeAll, vi } from "vitest";

import enMessages from "../../messages/en.json";
import { server } from "./mocks/server";

// Several routes now lazy-load heavy dependencies (TipTap/ProseMirror,
// CodeMirror, the lucide-react icon barrel — see #1575) via `React.lazy` +
// `Suspense`. The first `render()` that touches one of those modules in a
// given worker pays the cost of vitest transforming a large module graph on
// demand, which can exceed testing-library's default 1000ms `waitFor` /
// `findBy*` timeout — especially under full-suite parallelism where workers
// have less CPU time each. Bump the default so async assertions have
// realistic headroom; this doesn't weaken any assertion, it just gives
// intentionally-async renders enough time to resolve.
configure({ asyncUtilTimeout: 5000 });

// Tests mock `@/i18n/translations` with a synchronous English-only
// implementation so component output is deterministic without
// depending on react-i18next's subscription model. The mock mirrors
// the production hook's `t` / `t.rich` / `t.raw` shape so assertions
// don't drift.
function getNestedRaw(obj: unknown, path: string): unknown {
  if (!path) return obj;
  const parts = path.split(".");
  let current: unknown = obj;
  for (const part of parts) {
    if (current && typeof current === "object" && part in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return current;
}

// `t` must be a STABLE reference across renders, exactly like the real
// `useTranslations` in `@/i18n/translations` (which memoizes on
// [language, namespace]). Components legitimately put `t` in `useEffect` /
// `useMemo` dependency arrays so their text recomputes on a language switch.
// If this mock handed back a fresh `t` on every render, any such effect that
// calls `setState` would re-fire every render -> re-render -> re-fire, an
// infinite loop that OOMs the vitest worker and takes the whole test file
// down with it (see #1570). The mock is English-only and stateless, so `t`
// is fully determined by `namespace` and can be built once and cached.
const intlMockTCache = new Map<string, unknown>();

function makeIntlMock() {
  return {
    useTranslations: (namespace?: string) => {
      const cacheKey = namespace ?? "";
      const cached = intlMockTCache.get(cacheKey);
      if (cached !== undefined) return cached;
      const ns = namespace ? getNestedRaw(enMessages, namespace) : enMessages;
      const lookup = (key: string): unknown => {
        const v = getNestedRaw(ns, key);
        return v === undefined ? (namespace ? `${namespace}.${key}` : key) : v;
      };
      const t = (key: string, params?: Record<string, unknown>) => {
        const raw = lookup(key);
        let rawStr = typeof raw === "string" ? raw : namespace ? `${namespace}.${key}` : key;
        if (!params) return rawStr;
        // Handle ICU plural: {name, plural, one {...} other {...}}
        rawStr = rawStr.replace(
          /\{(\w+),\s*plural,\s*((?:[^{}]|\{[^{}]*\})*)\}/g,
          (_full: string, name: string, branches: string) => {
            const value = Number(params[name]);
            const branchMap: Record<string, string> = {};
            const branchRe = /(\w+|=\d+)\s*\{([^{}]*)\}/g;
            let m: RegExpExecArray | null;
            while ((m = branchRe.exec(branches)) !== null) {
              branchMap[m[1]] = m[2];
            }
            let chosen = branchMap.other ?? "";
            if (`=${value}` in branchMap) chosen = branchMap[`=${value}`];
            else if (value === 1 && branchMap.one) chosen = branchMap.one;
            return chosen.replace(/#/g, String(value));
          },
        );
        return rawStr.replace(/\{(\w+)\}/g, (_: string, k: string) =>
          params[k] != null ? String(params[k]) : `{${k}}`,
        );
      };
      // Mock t.rich: render the message, replacing <tag>...</tag> and {placeholder} with React elements
      (
        t as unknown as {
          rich: (key: string, values?: Record<string, unknown>) => React.ReactNode;
        }
      ).rich = (key: string, values?: Record<string, unknown>) => {
        const rawVal = lookup(key);
        const raw = typeof rawVal === "string" ? rawVal : key;
        if (!values) return raw;
        const parts: React.ReactNode[] = [];
        const regex = /<(\w+)>(.*?)<\/\1>|\{(\w+)\}/g;
        let lastIndex = 0;
        let match: RegExpExecArray | null;
        let nodeKey = 0;
        while ((match = regex.exec(raw)) !== null) {
          if (match.index > lastIndex) {
            parts.push(raw.slice(lastIndex, match.index));
          }
          if (match[1]) {
            const fn = values[match[1]];
            if (typeof fn === "function") {
              parts.push(
                React.createElement(
                  React.Fragment,
                  { key: nodeKey++ },
                  (fn as (chunks: string) => React.ReactNode)(match[2]),
                ),
              );
            } else {
              parts.push(match[2]);
            }
          } else if (match[3]) {
            const v = values[match[3]];
            if (typeof v === "function") {
              parts.push(React.createElement(React.Fragment, { key: nodeKey++ }, (v as () => React.ReactNode)()));
            } else if (v != null) {
              parts.push(String(v));
            }
          }
          lastIndex = regex.lastIndex;
        }
        if (lastIndex < raw.length) parts.push(raw.slice(lastIndex));
        return React.createElement(React.Fragment, null, ...parts);
      };
      // Mock t.raw: returns the raw value (object/array/string) at the given key
      (t as unknown as { raw: (key: string) => unknown }).raw = (key: string) => {
        const v = getNestedRaw(ns, key);
        return v === undefined ? key : v;
      };
      intlMockTCache.set(cacheKey, t);
      return t;
    },
    useLocale: () => "en",
  };
}

vi.mock("@/i18n/translations", () => makeIntlMock());

/**
 * Mock `react-router` hooks so any test that renders a component using
 * `useNavigate` / `useLocation` / `useSearchParams` / `useParams` (either
 * directly or via the `@/hooks/use-router` wrapper) Just Works without
 * wrapping in `<MemoryRouter>`.
 */
vi.mock("react-router", async () => {
  const actual = await vi.importActual<typeof import("react-router")>("react-router");
  // `<Link>` / `<NavLink>` from react-router crash with
  // "Cannot destructure property 'basename' of React.useContext(...)" when
  // rendered without a router ancestor. Substitute plain anchor renderers
  // so individual component tests don't need to wrap in `<MemoryRouter>`.
  type AnchorProps = Omit<React.ComponentProps<"a">, "href">;
  type LinkStubProps = AnchorProps & {
    to?: unknown;
    replace?: unknown;
    prefetch?: unknown;
    viewTransition?: unknown;
  };
  /** NavLink additionally accepts render-prop children/className/style. */
  type NavLinkStubProps = Omit<AnchorProps, "children" | "className" | "style"> & {
    to?: unknown;
    children?: React.ReactNode | ((p: { isActive: boolean }) => React.ReactNode);
    className?: string | ((p: { isActive: boolean }) => string);
    style?: React.CSSProperties | ((p: { isActive: boolean }) => React.CSSProperties);
  };

  const LinkStub = React.forwardRef<HTMLAnchorElement, LinkStubProps>(function LinkStub(
    { to, children, replace: _replace, prefetch: _prefetch, viewTransition: _vt, ...rest },
    ref,
  ) {
    const href = typeof to === "string" ? to : "#";
    return React.createElement("a", { ref, href, ...rest }, children);
  });
  const NavLinkStub = React.forwardRef<HTMLAnchorElement, NavLinkStubProps>(function NavLinkStub(
    { to, children, className, style, ...rest },
    ref,
  ) {
    const href = typeof to === "string" ? to : "#";
    const isActive = href === "/";
    const renderedChildren = typeof children === "function" ? children({ isActive }) : children;
    const resolvedClass = typeof className === "function" ? className({ isActive }) : className;
    const resolvedStyle = typeof style === "function" ? style({ isActive }) : style;
    return React.createElement(
      "a",
      { ref, href, className: resolvedClass, style: resolvedStyle, ...rest },
      renderedChildren,
    );
  });
  return {
    ...actual,
    Link: LinkStub,
    NavLink: NavLinkStub,
    useNavigate: () => vi.fn(),
    useLocation: () => ({
      pathname: "/",
      search: "",
      hash: "",
      state: null,
      key: "default",
    }),
    useSearchParams: () => [new URLSearchParams(), vi.fn()],
    useParams: () => ({}),
  };
});

// Filter out jsdom localStorage file warnings
// These are internal to jsdom and don't affect our tests
const originalEmitWarning = process.emitWarning;
process.emitWarning = (warning: string | Error, ...args: unknown[]) => {
  const warningString = typeof warning === "string" ? warning : warning.message;
  if (warningString.includes("--localstorage-file")) {
    return; // Suppress this specific warning
  }
  // `process.emitWarning` is a four-overload signature; no single typed
  // `.call` forwards an arbitrary tail of it.
  return Reflect.apply(originalEmitWarning, process, [warning, ...args]);
};

// Mock localStorage to avoid jsdom warnings
const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] || null,
    setItem: (key: string, value: string) => {
      store[key] = value.toString();
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      store = {};
    },
    get length() {
      return Object.keys(store).length;
    },
    key: (index: number) => {
      const keys = Object.keys(store);
      return keys[index] || null;
    },
  };
})();

Object.defineProperty(window, "localStorage", {
  value: localStorageMock,
  writable: true,
});

// Mock matchMedia for the `useTheme` hook at `@/hooks/use-theme`
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

// Mock DOM APIs needed by ProseMirror/TipTap
if (typeof document !== "undefined") {
  // Mock elementFromPoint for ProseMirror position calculations
  document.elementFromPoint = vi.fn(() => null);
  document.elementsFromPoint = vi.fn(() => []);

  // Mock caretPositionFromPoint (alternative to caretRangeFromPoint)
  (document as any).caretPositionFromPoint = vi.fn(() => null);

  // Mock caretRangeFromPoint for position calculations
  if (!document.caretRangeFromPoint) {
    (document as any).caretRangeFromPoint = vi.fn(() => null);
  }
}

// Mock getClientRects and getBoundingClientRect for all elements
const mockRect = {
  x: 0,
  y: 0,
  width: 100,
  height: 20,
  top: 0,
  right: 100,
  bottom: 20,
  left: 0,
  toJSON: () => ({}),
};

const mockDOMRect = () => mockRect;

if (typeof Element !== "undefined") {
  Element.prototype.getClientRects = vi.fn(() => [mockRect] as any);
  Element.prototype.getBoundingClientRect = vi.fn(mockDOMRect);
}

if (typeof Range !== "undefined") {
  Range.prototype.getClientRects = vi.fn(() => [mockRect] as any);
  Range.prototype.getBoundingClientRect = vi.fn(mockDOMRect);
}

// Mock scrollIntoView, pointer capture, and getAnimations (needed by Base UI)
if (typeof Element !== "undefined") {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.getAnimations = vi.fn(() => []);
}

// Mock ResizeObserver for components that use it (e.g., ScrollArea)
global.ResizeObserver = class ResizeObserver {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
  constructor(_callback: ResizeObserverCallback) {}
} as any;

// Setup MSW
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterAll(() => server.close());
// A closing Sonner toast (dismissed, auto-closed, swiped or closed by its
// button) starts a real 200ms Node timer (`TIME_BEFORE_UNMOUNT`) that later
// calls the Toaster's `setToasts`. Sonner never keeps the timer id, so neither
// unmounting nor jsdom's `window.close()` cancels it. If it is still pending
// when the file ends, it fires after Vitest has deleted `window`; React then
// reads `window.event` and the run fails with "ReferenceError: window is not
// defined" even though every test passed.
//
// The DOM cannot reliably tell us whether such a timer is pending: the timer
// starts a task before React writes `data-removed`, and a test may unmount its
// Toaster mid-close. So instead, note whether this file ever showed a Sonner
// toast, and if it did, outlast the timer once in afterAll. That hook runs
// after the last test's cleanup(), so no Toaster is left to start a new timer.
// The wait uses the real setTimeout captured here, so it works even if a test
// left fake timers installed. It costs ~250ms once per file that shows a toast.
const realSetTimeout = globalThis.setTimeout;
const SONNER_TIMER_MS = 200;
const SONNER_TOAST = "[data-sonner-toaster], [data-sonner-toast]";
let sawSonnerToast = false;
const sonnerToastWatcher = new MutationObserver((records) => {
  for (const record of records) {
    for (const node of record.addedNodes) {
      if (node instanceof Element && (node.matches(SONNER_TOAST) || node.querySelector(SONNER_TOAST))) {
        sawSonnerToast = true;
        sonnerToastWatcher.disconnect();
        return;
      }
    }
  }
});
sonnerToastWatcher.observe(document.documentElement, { childList: true, subtree: true });

// TipTap's React binding does not destroy an editor when its component
// unmounts: `useEditor`'s EditorInstanceManager.scheduleDestroy() starts a real
// 1 ms timer and destroys it then (so a quick remount can keep it). After the
// last test's cleanup() that timer can fire once Vitest has deleted `window`,
// and Editor.destroy() fails with "ReferenceError: window is not defined"
// (seen on integ/editor-ux-w6 @2a1b6dba1). Any file that mounted an editor waits
// a few ms in afterAll so the destroy runs while jsdom is still here.
const TIPTAP_DESTROY_MS = 1;
let sawTipTapEditor = false;
const tipTapWatcher = new MutationObserver((records) => {
  for (const record of records) {
    for (const node of record.addedNodes) {
      if (node instanceof Element && (node.matches(".ProseMirror") || node.querySelector(".ProseMirror"))) {
        sawTipTapEditor = true;
        tipTapWatcher.disconnect();
        return;
      }
    }
  }
});
tipTapWatcher.observe(document.documentElement, { childList: true, subtree: true });

afterAll(async () => {
  sonnerToastWatcher.disconnect();
  tipTapWatcher.disconnect();
  if (sawSonnerToast) await new Promise((resolve) => realSetTimeout(resolve, SONNER_TIMER_MS + 50));
  else if (sawTipTapEditor) await new Promise((resolve) => realSetTimeout(resolve, TIPTAP_DESTROY_MS + 20));
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
});
