import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createRef } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PageBuilder, type PageBuilderDraftState, type PageBuilderHandle } from "@/components/page-builder";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";

import { requestStore } from "./mocks/handlers";
import { server } from "./mocks/server";

vi.mock("@/hooks/use-router", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

const toastMock = vi.hoisted(() =>
  Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
    getToasts: vi.fn((): { id: string | number }[] => []),
  }),
);
vi.mock("sonner", async (importOriginal) => ({ ...(await importOriginal<object>()), toast: toastMock }));

function TestWrapper({ children }: { children: React.ReactNode }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return (
    <QueryClientProvider client={queryClient}>
      <ConfigOverridesProvider>
        <ThemeProvider attribute="class" defaultTheme="light">
          {children}
        </ThemeProvider>
      </ConfigOverridesProvider>
    </QueryClientProvider>
  );
}

beforeAll(async () => {
  await import("@/components/tiptap-template-editor/TipTapTemplateEditor");
});

let puts: Record<string, unknown>[];
beforeEach(() => {
  puts = [];
  toastMock.mockClear();
  toastMock.dismiss.mockClear();
  toastMock.getToasts.mockReset().mockReturnValue([]);
  server.use(
    http.put("/api/v1/pages/page-1", async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      puts.push(body);
      return HttpResponse.json({
        page: { id: "page-1", name: body.name, type: "template", device_type: "flagship", template: [] },
        incompatible_references: [],
      });
    }),
  );
});

const nameField = () => screen.getByRole("textbox", { name: /page name/i });
const saveState = () => screen.getByTestId("page-editor-save-state");

async function renderSaved(draftState?: PageBuilderDraftState) {
  const ref = createRef<PageBuilderHandle>();
  const view = render(<PageBuilder ref={ref} pageId="page-1" onClose={vi.fn()} draftState={draftState} />, {
    wrapper: TestWrapper,
  });
  await waitFor(() => expect(nameField()).toHaveValue("Weather Page"));
  return { ref, view };
}

const key = (init: KeyboardEventInit) => act(() => void window.dispatchEvent(new KeyboardEvent("keydown", init)));

describe("editor header actions (D6, D8)", () => {
  it("shows Save draft · Save & update board while a display shows the page", async () => {
    const saveDraft = vi.fn();
    const { ref } = await renderSaved({ saveDraft, live: "Live on Kitchen" });
    expect(screen.queryByRole("button", { name: "Show now" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Update/ })).not.toBeInTheDocument();
    // An edit to save: an unchanged page writes nothing, not even a draft (Z-8).
    act(() => ref.current!.applyContent({ ...ref.current!.getCurrentPage()!, template: ["EDITED"] } as never));
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(saveDraft).toHaveBeenCalledOnce();
    expect(puts).toHaveLength(0);
    const primary = screen.getByRole("button", { name: "Save & update board" });
    expect(primary).toHaveAttribute("data-ai-anchor", "page-editor.save");
    // An edit to save: an unchanged page writes nothing (Z-8).
    act(() => ref.current!.applyContent({ ...ref.current!.getCurrentPage()!, template: ["EDITED"] } as never));
    fireEvent.click(primary);
    await waitFor(() => expect(puts).toHaveLength(1));
  });

  it("shows Save · Show now on a page no display shows", async () => {
    await renderSaved();
    expect(screen.getByRole("button", { name: /^Save page$/i })).toHaveAttribute("data-ai-anchor", "page-editor.save");
    expect(screen.getByRole("button", { name: "Show now" })).toBeInTheDocument();
  });

  // binding: saveAndShow (Mod+Shift+S; ⌘S without Shift stays Save)
  it("⌘S saves the draft while live and ⌘⇧S saves and updates the board", async () => {
    const saveDraft = vi.fn();
    const { ref } = await renderSaved({ saveDraft });
    // An edit to save: an unchanged page writes nothing, not even a draft (Z-8).
    act(() => ref.current!.applyContent({ ...ref.current!.getCurrentPage()!, template: ["EDITED"] } as never));
    key({ key: "s", metaKey: true });
    expect(saveDraft).toHaveBeenCalledOnce();
    expect(puts).toHaveLength(0);
    key({ key: "S", metaKey: true, shiftKey: true });
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(saveDraft).toHaveBeenCalledOnce();
  });

  it("⌘⇧S is Show now, not Save, on a page no display shows", async () => {
    const { ref } = await renderSaved();
    key({ key: "S", ctrlKey: true, shiftKey: true });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(puts).toHaveLength(0);
    // An edit to save: an unchanged page writes nothing (Z-8).
    act(() => ref.current!.applyContent({ ...ref.current!.getCurrentPage()!, template: ["EDITED"] } as never));
    key({ key: "s", ctrlKey: true });
    await waitFor(() => expect(puts).toHaveLength(1));
  });
});

// Z-8 (FABLE-WALK-5): Save with nothing to save is not a save. It used to PUT
// the same content, move updated_at to now and say "Saved just now" while
// History's newest entry kept the old date: three dates for one page.
describe("save with nothing to save (Z-8)", () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

  it("sends no PUT when Save is pressed on an unchanged page", async () => {
    await renderSaved();
    fireEvent.click(screen.getByRole("button", { name: /^Save page$/i }));
    await settle();
    expect(puts).toHaveLength(0);
  });

  it("keeps the header's saved time on an unchanged page", async () => {
    await renderSaved();
    fireEvent.click(screen.getByRole("button", { name: /^Save page$/i }));
    await settle();
    expect(saveState()).toHaveTextContent(/^Saved Jan 1, 2024/);
  });

  it("says the page is already saved, with its time", async () => {
    await renderSaved();
    fireEvent.click(screen.getByRole("button", { name: /^Save page$/i }));
    await waitFor(() =>
      expect(toastMock.info).toHaveBeenCalledWith(
        expect.stringMatching(/^Already saved · Jan 1, 2024/),
        expect.anything(),
      ),
    );
  });

  it("sends no PUT for ⌘S on an unchanged page", async () => {
    await renderSaved();
    key({ key: "s", metaKey: true });
    await settle();
    expect(puts).toHaveLength(0);
  });

  it("sends no PUT for Save & update board on an unchanged live page", async () => {
    await renderSaved({ saveDraft: vi.fn(), live: "Live on Kitchen" });
    fireEvent.click(screen.getByRole("button", { name: "Save & update board" }));
    await settle();
    expect(puts).toHaveLength(0);
  });

  // Review of #2688 M1: the draft paths asked nothing and wrote a draft of nothing.
  it("saves no draft for ⌘S on an unchanged live page, and says it is already saved", async () => {
    const saveDraft = vi.fn();
    await renderSaved({ saveDraft });
    key({ key: "s", metaKey: true });
    await settle();
    expect(saveDraft).not.toHaveBeenCalled();
    expect(toastMock.info).toHaveBeenCalledWith(expect.stringMatching(/^Already saved · /), expect.anything());
  });

  it("saves no draft from the Save draft button on an unchanged live page", async () => {
    const saveDraft = vi.fn();
    await renderSaved({ saveDraft, live: "Live on Kitchen" });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await settle();
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("says Already saved once however often it is pressed", async () => {
    await renderSaved();
    fireEvent.click(screen.getByRole("button", { name: /^Save page$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Save page$/i }));
    await settle();
    const ids = toastMock.info.mock.calls.map(([, options]) => (options as { id?: string } | undefined)?.id);
    expect(ids).toEqual(["already-saved", "already-saved"]);
  });

  it("sends no PUT for ⌘⇧S on an unchanged live page", async () => {
    await renderSaved({ saveDraft: vi.fn() });
    key({ key: "S", metaKey: true, shiftKey: true });
    await settle();
    expect(puts).toHaveLength(0);
  });
});

// Z-6 (FABLE-WALK-5): "Line 1 wrapped · Undo" was still up beside "Saved to Pages"
// after the save. A save ends what the editing toasts said; the states a save does
// not end (a page showing on a display, a failed Stop, another page's kept draft) stay.
describe("a save ends the editing toasts (Z-6)", () => {
  async function saveWithToastsUp() {
    const { ref } = await renderSaved();
    toastMock.getToasts.mockReturnValue([
      { id: "wrap-line-1" },
      { id: "show-now-den" },
      { id: "stop-den" },
      { id: "draft-kept-page-2" },
    ]);
    act(() => ref.current!.applyContent({ ...ref.current!.getCurrentPage()!, template: ["EDITED"] } as never));
    fireEvent.click(screen.getByRole("button", { name: /^Save page$/i }));
    await waitFor(() => expect(puts).toHaveLength(1));
    await waitFor(() => expect(saveState()).toHaveTextContent("Saved just now"));
  }

  it("dismisses an editing toast once the save lands", async () => {
    await saveWithToastsUp();
    expect(toastMock.dismiss).toHaveBeenCalledWith("wrap-line-1");
  });

  it("leaves the toasts whose state a save does not end", async () => {
    await saveWithToastsUp();
    const dismissed = toastMock.dismiss.mock.calls.map(([id]) => id);
    expect(dismissed).not.toContain("show-now-den");
    expect(dismissed).not.toContain("stop-den");
    expect(dismissed).not.toContain("draft-kept-page-2");
  });
});

describe("editor header meta line (D6, UX-1-3)", () => {
  it("says Unsaved changes for edits, not the old Unsaved · last saved", async () => {
    await renderSaved();
    fireEvent.change(nameField(), { target: { value: "Weather Page 2" } });
    expect(saveState()).toHaveTextContent(/^Unsaved changes$/);
  });

  it("says Draft saved with a relative time while a display shows the page", async () => {
    await renderSaved({ saveDraft: vi.fn(), draftSavedAt: new Date(Date.now() - 2 * 60_000).toISOString() });
    expect(saveState()).toHaveTextContent(/^Draft saved 2 min ago$/);
    expect(saveState()).toHaveAttribute("title", expect.stringMatching(/\d{4}/));
  });

  it("says Saving draft… while the draft is written", async () => {
    await renderSaved({ saveDraft: vi.fn(), savingDraft: true });
    expect(saveState()).toHaveTextContent(/^Saving draft…$/);
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
  });

  it("puts a day on a save that wasn't today", async () => {
    await renderSaved();
    // The mock page was created on 2024-01-01: a date, not a bare clock time.
    expect(saveState()).toHaveTextContent(/^Saved Jan 1, 2024/);
  });

  // The toast and its Undo are the IDE's now (one discard for the header and
  // History, X-3; creator-ide.test.tsx). Its Undo re-applies the snapshot it
  // took through this handle, so the handle must round-trip the whole content.
  it("hands the IDE a snapshot that brings the whole draft back after Discard (UX-1-7)", async () => {
    const ref = createRef<PageBuilderHandle>();
    const onDiscard = vi.fn(async () => ref.current!.discardContent());
    render(
      <PageBuilder ref={ref} pageId="page-1" onClose={vi.fn()} draftState={{ label: "Draft restored", onDiscard }} />,
      { wrapper: TestWrapper },
    );
    await waitFor(() => expect(nameField()).toHaveValue("Weather Page"));
    // The restored draft: other text and a non-text field (duration).
    act(() =>
      ref.current!.applyContent({
        ...ref.current!.getCurrentPage()!,
        name: "From the draft",
        duration_seconds: 60,
      } as never),
    );
    const kept = ref.current!.getCurrentPage()!;
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(nameField()).toHaveValue("Weather Page"));
    expect(onDiscard).toHaveBeenCalledOnce();
    expect(ref.current!.getCurrentPage()?.duration_seconds).toBe(300);
    act(() => ref.current!.applyContent(kept as never));
    expect(nameField()).toHaveValue("From the draft");
    expect(ref.current!.getCurrentPage()?.duration_seconds).toBe(60);
  });
});

// Review of #2679 (orchestrator ruling): a rename is a label, not board
// content. It saves itself, name only, the moment editing ends (as Docs).
describe("rename saves itself", () => {
  it("saves only the name when the name field loses focus", async () => {
    await renderSaved();
    fireEvent.focus(nameField());
    fireEvent.change(nameField(), { target: { value: "Renamed" } });
    fireEvent.blur(nameField());
    await waitFor(() => expect(puts).toHaveLength(1));
    // The name, and the revision guard when the page has one: no template, no settings.
    expect(Object.keys(puts[0]).filter((key) => key !== "expected_revision")).toEqual(["name"]);
    expect(puts[0].name).toBe("Renamed");
  });

  it("says Saved just now after a rename alone", async () => {
    await renderSaved();
    fireEvent.focus(nameField());
    fireEvent.change(nameField(), { target: { value: "Renamed" } });
    fireEvent.blur(nameField());
    await waitFor(() => expect(saveState()).toHaveTextContent("Saved just now"));
  });

  it("keeps template edits unsaved when the name saves", async () => {
    const { ref } = await renderSaved();
    act(() => ref.current!.applyContent({ ...ref.current!.getCurrentPage()!, template: ["EDITED"] } as never));
    fireEvent.focus(nameField());
    fireEvent.change(nameField(), { target: { value: "Renamed" } });
    fireEvent.blur(nameField());
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).not.toHaveProperty("template");
    await waitFor(() => expect(ref.current!.hasUnsavedChanges()).toBe(true));
    expect(saveState()).toHaveTextContent("Unsaved changes");
  });

  it("tells the IDE the page was renamed, so its draft follows", async () => {
    const onRenamed = vi.fn();
    await renderSaved({ onRenamed });
    fireEvent.focus(nameField());
    fireEvent.change(nameField(), { target: { value: "Renamed" } });
    fireEvent.blur(nameField());
    await waitFor(() => expect(onRenamed).toHaveBeenCalledOnce());
  });
});

// Review of #2679 should-fix 4: Save draft offers nothing the line says is done.
it("disables Save draft while the hub draft holds the edits", async () => {
  await renderSaved({ saveDraft: vi.fn(), live: "Live on Kitchen", draftSavedAt: new Date().toISOString() });
  expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
});

// For #2678's tab title ("• " while unsaved, X-15): the builder reports its unsaved state.
describe("onDirtyChange", () => {
  it("reports dirty on the first edit", async () => {
    const onDirtyChange = vi.fn();
    render(<PageBuilder pageId="page-1" onClose={vi.fn()} onDirtyChange={onDirtyChange} />, { wrapper: TestWrapper });
    await waitFor(() => expect(nameField()).toHaveValue("Weather Page"));
    expect(onDirtyChange).not.toHaveBeenLastCalledWith(true);
    fireEvent.change(nameField(), { target: { value: "Renamed" } });
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
  });

  it("reports clean again once the edit is saved", async () => {
    const onDirtyChange = vi.fn();
    render(<PageBuilder pageId="page-1" onClose={vi.fn()} onDirtyChange={onDirtyChange} />, { wrapper: TestWrapper });
    await waitFor(() => expect(nameField()).toHaveValue("Weather Page"));
    fireEvent.change(nameField(), { target: { value: "Renamed" } });
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
    fireEvent.click(screen.getByRole("button", { name: /^Save page$/i }));
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
  });
});

describe("new page and rename (UX-8-1, UX-1-5)", () => {
  it("names a new page Untitled page and saves it without typing a title", async () => {
    render(<PageBuilder onClose={vi.fn()} />, { wrapper: TestWrapper });
    await waitFor(() => expect(nameField()).toHaveValue("Untitled page"));
    // F7-4 (d): the saved page's order, size first ("Flagship 22 × 6 · Kitchen · Unsaved").
    expect(screen.getByTestId("page-editor-meta")).toHaveTextContent(/^Flagship 22 × 6 · .*Unsaved$/);
    fireEvent.click(screen.getByRole("button", { name: /^Save page$/i }));
    await waitFor(() => expect(requestStore.lastPageCreate?.name).toBe("Untitled page"));
  });

  it("starts a new page clean: Untitled page alone is not an unsaved change", async () => {
    const ref = createRef<PageBuilderHandle>();
    render(<PageBuilder ref={ref} onClose={vi.fn()} />, { wrapper: TestWrapper });
    await waitFor(() => expect(nameField()).toHaveValue("Untitled page"));
    expect(ref.current!.hasUnsavedChanges()).toBe(false);
    fireEvent.change(nameField(), { target: { value: "Kitchen morning" } });
    await waitFor(() => expect(ref.current!.hasUnsavedChanges()).toBe(true));
  });

  it("restores the name on Esc and keeps it on Enter", async () => {
    await renderSaved();
    const field = nameField();
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "Oops" } });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(field).toHaveValue("Weather Page");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "Morning" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field).toHaveValue("Morning");
  });
});

describe("Export and Delete (UX-1-4, UX-8-4)", () => {
  it("exports the editor's current content, unsaved edits included", async () => {
    await renderSaved();
    fireEvent.change(nameField(), { target: { value: "Not saved yet" } });
    const exportButton = screen.getByRole("button", { name: "Export or import" });
    expect(exportButton).toBeEnabled();
    // Export ▾ is a menu now: Export page… · Import from board… (X-7).
    await userEvent.click(exportButton);
    await userEvent.click(await screen.findByRole("menuitem", { name: /^Export page…/ }));
    const dialog = await screen.findByRole("dialog");
    const share = (within(dialog).getAllByRole("textbox")[0] as HTMLTextAreaElement).value;
    const json = JSON.parse(atob(share.replace(/-/g, "+").replace(/_/g, "/")));
    expect(json).toMatchObject({ v: 1, page: { name: "Not saved yet" } });
    expect(json.page).not.toHaveProperty("id");
  });

  it("names the page in the Delete dialog", async () => {
    const { ref } = await renderSaved();
    act(() => ref.current!.requestDelete());
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Delete “Weather Page”?")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Delete page" })).toBeInTheDocument();
  });
});
