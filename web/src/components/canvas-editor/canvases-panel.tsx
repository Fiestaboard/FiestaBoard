"use client";

// The page editor's pixel canvases (LED pixel boards only): the page's
// canvases, "Add canvas", and for the one being edited its area, bleed,
// scale and text mode, and the Draw / Shapes / Source tabs. Core validates,
// rasterises and previews them (design PIXEL_CANVAS.md §5).

import {
  Box,
  Button,
  Checkbox,
  Flex,
  Grid,
  Heading,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Stack,
  Text,
  Toggle,
  ToggleGroup,
} from "@fiestaboard/ui";
import { ChevronDown, ChevronRight, Minus, Plus, Trash2 } from "lucide-react";
import {
  forwardRef,
  type ReactNode,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import {
  fieldKindOf,
  refusalEntries,
  type RefusalEntry,
  shapeFieldFromPath,
} from "@/components/canvas-editor/canvas-field-checks";
import { CanvasLayersList, type LayerChange, shapeLabel } from "@/components/canvas-editor/canvas-layers-list";
import { type CanvasBoardLine, coveredText, placeNewCanvas } from "@/components/canvas-editor/canvas-placement";
import { CanvasShapeInspector } from "@/components/canvas-editor/canvas-shape-inspector";
import {
  fieldProblemSentence,
  impliedProblem,
  SHAPE_FIELDS,
  shapeFieldLabel,
  ShapesJsonEditor,
} from "@/components/canvas-editor/canvas-shapes-editor";
import { CanvasSourcePicker } from "@/components/canvas-editor/canvas-source-picker";
import { useTranslations } from "@/i18n/translations";
import type { Canvas, CanvasArea, CanvasBleedSide, CanvasContent, CanvasGeometry, CanvasIssue } from "@/lib/api";
import { areaEdit, paintedCount, setBleedKeepingContent } from "@/lib/canvas-area-edit";
import {
  canvasPixelSize,
  makeCanvas,
  MAX_CANVASES,
  MAX_PIXELS,
  MAX_SCALE,
  nextCanvasId,
  type PixelBoard,
} from "@/lib/canvas-editing";

/** A field whose own Ctrl+Z undoes its typing: those keep the key (a checkbox or the colour well does not). */
export function typesText(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const input = target.closest("input");
  if (input) return !["checkbox", "radio", "color", "range", "button", "submit"].includes(input.type);
  return !!target.closest("textarea, [contenteditable]:not([contenteditable='false'])");
}

const SIDES: Exclude<CanvasBleedSide, "all">[] = ["top", "left", "right", "bottom"];
const CANVAS_ID = /^[a-z0-9_-]{1,16}$/;

/** A canvas's id from the name typed for it (L8-7): lowercase, spaces as -, at most 16. */
export function canvasIdFromName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 16);
}

/**
 * The panel's one tab left (C): Source. Painting is on the stage since C and
 * shapes since A2, so Source is a section that opens, not a tab strip.
 */
export type CanvasTab = "source";

type Translate = ReturnType<typeof useTranslations>;

/**
 * The sentence for a shape field a render issue or the hub's refusal named:
 * the hub's `canvas_field` words as sent (#2694), else the form's own
 * (localised) sentence for that kind of field, else null.
 */
function fieldSentence(
  t: Translate,
  canvas: Canvas | undefined,
  shapeIndex: number,
  field: string,
  hubSentence: string | null = null,
): string | null {
  if (hubSentence) return hubSentence;
  const shape = canvas?.content?.shapes?.[shapeIndex];
  const kind = fieldKindOf(SHAPE_FIELDS, shape, field);
  const problem = kind ? impliedProblem(field, kind) : null;
  return problem ? fieldProblemSentence(t, shapeFieldLabel(t, field), problem) : null;
}

/** The hub's refusal in sentences: never its validation JSON (L1-7). */
function refusalSentences(t: Translate, error: string, canvases: Canvas[]): string[] {
  const entries = refusalEntries(error);
  if (!entries) return [t("serverError", { message: error })];
  const sentences = entries.map(({ canvasIndex, ref, sentence: hub }: RefusalEntry) => {
    const canvas = canvasIndex === null ? undefined : canvases[canvasIndex];
    const name = canvas?.id ?? "";
    if (ref) {
      const sentence = fieldSentence(t, canvas, ref.shapeIndex, ref.field, hub);
      if (sentence) return canvas ? t("shapeProblem", { canvas: name, index: ref.shapeIndex + 1, sentence }) : sentence;
    }
    if (hub) return canvas ? t("canvasFieldProblem", { canvas: name, sentence: hub }) : hub;
    return canvas ? t("canvasProblem", { canvas: name }) : t("refusedPlain");
  });
  return [...new Set(sentences)];
}

/** Shape fields the last render or refusal named for *canvas*: `"<shape index>.<field>"` → its sentence. */
function flaggedFields(
  t: Translate,
  canvas: Canvas,
  index: number,
  issues: CanvasIssue[],
  error: string | null,
): Map<string, string> {
  const flagged = new Map<string, string>();
  for (const issue of issues) {
    if (issue.canvas_id !== canvas.id) continue;
    const ref = shapeFieldFromPath(issue.path);
    const sentence = ref && fieldSentence(t, canvas, ref.shapeIndex, ref.field);
    if (ref && sentence) flagged.set(`${ref.shapeIndex}.${ref.field}`, sentence);
  }
  for (const { canvasIndex, ref, sentence: hub } of (error && refusalEntries(error)) || []) {
    const sentence = ref && canvasIndex === index && fieldSentence(t, canvas, ref.shapeIndex, ref.field, hub);
    if (ref && sentence) flagged.set(`${ref.shapeIndex}.${ref.field}`, sentence);
  }
  return flagged;
}

/** A source canvas opens with its Source showing: its art is edited there. */
const initialSourceOpen = (canvas: Canvas) => !!canvas.source?.trim();

/** How a change joins the page's canvases history (canvas stage R1): changes with one key are one step. */
export interface CanvasChangeOptions {
  key?: string;
  burstMs?: number;
}

interface CanvasesPanelProps {
  canvases: Canvas[];
  onChange: (canvases: Canvas[], options?: CanvasChangeOptions) => void;
  /** The active canvas, when the host holds it (the canvas stage shares it); else the panel's own. */
  activeId?: string | null;
  onActiveIdChange?: (id: string | null) => void;
  /** The page's one canvases history (R1): the pad's rail, the form's Ctrl+Z and the handle's undo/redo are its. */
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  /** A size-mismatched canvas whose Match the canvas size is waiting for Match (the stage shows its ghost). */
  matchPendingId?: string | null;
  onMatchPendingChange?: (id: string | null) => void;
  /** The page's character grid. */
  gridRows: number;
  gridCols: number;
  /** The pixel board the page is previewed on. */
  board: PixelBoard;
  /** Problems the last preview met drawing the canvases. */
  issues: CanvasIssue[];
  /** Core's refusal of the canvases (a 422 from the preview), if any. */
  error: string | null;
  /**
   * The page's lines as the board draws them, one per row (L8-2): Add canvas
   * starts clear of their text, and a canvas that hides some says which.
   */
  templateLines?: readonly CanvasBoardLine[];
  /** The stage's selected shape on the active canvas (A2), and how to change it. */
  shapeIndex?: number | null;
  onShapeIndexChange?: (index: number | null) => void;
  /** The hub's geometry for each canvas (by id): values now, outside, repeats. */
  geometry?: Readonly<Record<string, CanvasGeometry>>;
  /** Bumped to focus the selected text shape's Text field (a second click on it on the stage). */
  editTextSignal?: number;
  /** Phone: the Layers list and the inspector live in the stage's sheets, not here. */
  shapesOnStage?: boolean;
  /** C: a paint tool is armed on the stage: its paint controls take the selection's place. */
  paintPanel?: ReactNode;
  /** B: the text being typed on the active canvas (its shape index): its Text field commits it. */
  textEditIndex?: number | null;
  onTextCommit?: () => void;
  /** B: open the Text field's variable picker (the Variable quick start). */
  textPickerSignal?: number;
  /** The Text field took focus as asked: the request is cleared. */
  onFocusTextDone?: () => void;
}

export interface CanvasesPanelHandle {
  /**
   * Select an existing canvas: its settings show and scroll into view. Focus
   * stays where it is, so typing never renames it (L8-3).
   */
  activateCanvas: (id: string) => void;
  /** Add a canvas clear of *lines*' text (default: `templateLines`) and select it; its id, or null at the limit. */
  add: (lines?: readonly CanvasBoardLine[]) => string | null;
  /** Open the selected canvas's Source and scroll it into view. */
  showTab: (tab: CanvasTab) => void;
  /** The page's canvases history (R1). */
  undo: () => void;
  redo: () => void;
  /** The selected canvas's id, or null with none. */
  activeId: () => string | null;
}

export const CanvasesPanel = forwardRef<CanvasesPanelHandle, CanvasesPanelProps>(function CanvasesPanel(
  {
    canvases,
    onChange,
    activeId: hostActiveId,
    onActiveIdChange,
    onUndo,
    onRedo,
    canUndo = false,
    canRedo = false,
    matchPendingId = null,
    onMatchPendingChange,
    gridRows,
    gridCols,
    board,
    issues,
    error,
    templateLines,
    shapeIndex: hostShapeIndex,
    onShapeIndexChange,
    geometry,
    editTextSignal = 0,
    shapesOnStage = false,
    paintPanel,
    textEditIndex = null,
    onTextCommit,
    textPickerSignal = 0,
    onFocusTextDone,
  },
  ref,
) {
  const t = useTranslations("canvasEditor");
  const [ownActiveId, setOwnActiveId] = useState<string | null>(canvases[0]?.id ?? null);
  const activeId = hostActiveId !== undefined ? hostActiveId : ownActiveId;
  const setActiveId = (id: string | null) => {
    setOwnActiveId(id);
    onActiveIdChange?.(id);
  };
  const active = canvases.find((c) => c.id === activeId) ?? canvases[0] ?? null;
  // The selected shape: the host's (the stage shares it), else the panel's own.
  const [ownShapeIndex, setOwnShapeIndex] = useState<number | null>(null);
  const shapeIndex = hostShapeIndex !== undefined ? hostShapeIndex : ownShapeIndex;
  const setShapeIndex = (index: number | null) => {
    setOwnShapeIndex(index);
    onShapeIndexChange?.(index);
  };
  // IDs can be renamed and list positions can change after deletion. Keep a
  // client identity through explicit replacements, and retain only visited
  // editors so their unfinished drafts never move to another canvas.
  const [editorState, setEditorState] = useState(() => ({
    identities: new Map<string, { key: number; visited: boolean }>(),
    nextKey: 0,
  }));
  let identities = editorState.identities;
  if (
    identities.size !== canvases.length ||
    canvases.some((canvas) => !identities.has(canvas.id)) ||
    (active && !identities.get(active.id)?.visited)
  ) {
    identities = new Map();
    let nextKey = editorState.nextKey;
    for (const canvas of canvases) {
      const previous = editorState.identities.get(canvas.id);
      identities.set(canvas.id, {
        key: previous?.key ?? nextKey++,
        visited: previous?.visited || canvas.id === active?.id,
      });
    }
    setEditorState({ identities, nextKey });
  }
  const editorRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  // Where focus goes when the control that had it goes away (FABLE-2702 must-fix 4).
  const [refocus, setRefocus] = useState<{ to: "chip" | "add"; n: number } | null>(null);
  const [activation, setActivation] = useState(0);
  // Whether each canvas's Source is open (by its client identity), so the phone bar can open it.
  const [sourceOpen, setSourceOpenMap] = useState<ReadonlyMap<number, boolean>>(new Map());
  const sourceOpenOf = (canvas: Canvas) =>
    sourceOpen.get(identities.get(canvas.id)?.key ?? -1) ?? initialSourceOpen(canvas);
  const setSourceOpen = (canvas: Canvas, open: boolean) => {
    const key = identities.get(canvas.id)?.key;
    if (key !== undefined) setSourceOpenMap((previous) => new Map(previous).set(key, open));
  };
  // The toast's Undo runs after later edits: it restores into the canvases as they are then.
  const latest = useRef({ canvases, onChange });
  useEffect(() => {
    latest.current = { canvases, onChange };
  });
  const refusal = useMemo(() => (error ? refusalSentences(t, error, canvases) : []), [t, error, canvases]);

  const add = (lines: readonly CanvasBoardLine[] = templateLines ?? []) => {
    if (canvases.length >= MAX_CANVASES) return null;
    const id = nextCanvasId(canvases);
    // Half the board, at the first place that hides no text (L8-2, 508:164059).
    const area = placeNewCanvas({ lines, rows: gridRows, cols: gridCols });
    onChange([...canvases, makeCanvas(id, area)]);
    setActiveId(id);
    return id;
  };

  useImperativeHandle(ref, () => ({
    activateCanvas(id) {
      if (!canvases.some((canvas) => canvas.id === id)) return;
      setActiveId(id);
      setActivation((previous) => previous + 1);
    },
    add,
    showTab() {
      if (active) setSourceOpen(active, true);
    },
    undo: () => onUndo?.(),
    redo: () => onRedo?.(),
    activeId: () => active?.id ?? null,
  }));

  // Selecting brings the canvas's settings into view; it moves no focus (L8-3),
  // unless the control that had it went away (Enter on a region in Text, which
  // then hides): then the canvas's chip, never a field that typing would change.
  useEffect(() => {
    if (activation === 0) return;
    editorRef.current?.scrollIntoView({ block: "nearest" });
    const focused = document.activeElement;
    if (!focused || focused === document.body || !focused.isConnected) {
      panelRef.current?.querySelector<HTMLElement>('[data-slot="canvas-chips"] [aria-pressed="true"]')?.focus();
    }
  }, [activation]);
  useEffect(() => {
    if (!refocus) return;
    if (refocus.to === "add") addRef.current?.focus();
    else panelRef.current?.querySelector<HTMLElement>('[data-slot="canvas-chips"] [aria-pressed="true"]')?.focus();
  }, [refocus]);
  const replace = (id: string, next: Canvas, options?: CanvasChangeOptions) => {
    if (next.id !== id) {
      setEditorState((previous) => {
        const nextIdentities = new Map(previous.identities);
        const identity = nextIdentities.get(id);
        if (identity) {
          nextIdentities.delete(id);
          nextIdentities.set(next.id, identity);
        }
        return { ...previous, identities: nextIdentities };
      });
    }
    onChange(
      canvases.map((c) => (c.id === id ? next : c)),
      options,
    );
  };
  const remove = (id: string) => {
    const index = canvases.findIndex((c) => c.id === id);
    if (index === -1) return;
    const removed = canvases[index];
    const rest = canvases.filter((c) => c.id !== id);
    onChange(rest);
    setActiveId(rest[0]?.id ?? null);
    // The Delete button stays for the next canvas; with none left, focus goes to Add canvas.
    if (rest.length === 0) setRefocus((previous) => ({ to: "add", n: (previous?.n ?? 0) + 1 }));
    // L1-6: nothing vanishes without a way back. Undo puts it back where it was.
    toast(t("deleted", { name: removed.id }), {
      action: {
        label: t("undo"),
        onClick: () => {
          const { canvases: now, onChange: change } = latest.current;
          if (now.length >= MAX_CANVASES) {
            toast.error(t("limitReached", { max: MAX_CANVASES }));
            return;
          }
          // A canvas added since may have taken the name.
          const restored = now.some((c) => c.id === removed.id) ? { ...removed, id: nextCanvasId(now) } : removed;
          const next = [...now];
          next.splice(Math.min(index, now.length), 0, restored);
          change(next);
          setActiveId(restored.id);
        },
      },
    });
  };

  return (
    <Stack
      gap="3"
      ref={panelRef}
      data-testid="canvases-panel"
      onKeyDown={(e) => {
        // Ctrl/⌘+Z and redo anywhere on the canvas form (the rail, the colour
        // row, a chip) are the selected canvas's, never the browser's undo of
        // the hidden template (FABLE-2702 must-fix 2). Text fields keep theirs.
        const key = e.key.toLowerCase();
        if (!(e.ctrlKey || e.metaKey) || e.altKey || (key !== "z" && key !== "y") || typesText(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
        if (key === "y" || e.shiftKey) onRedo?.();
        else onUndo?.();
      }}
    >
      <Flex align="center" justify="between" gap="2" className="flex-wrap">
        <Stack gap="0.5">
          <Heading level={3} className="text-sm font-medium">
            {t("title")}
          </Heading>
          <Text size="xs" tone="muted">
            {t("description")}
          </Text>
        </Stack>
        <Button
          ref={addRef}
          size="sm"
          variant="outline"
          onClick={() => add()}
          disabled={canvases.length >= MAX_CANVASES}
        >
          <Plus aria-hidden="true" />
          {t("add")}
        </Button>
      </Flex>
      {canvases.length >= MAX_CANVASES && (
        <Text size="xs" tone="muted">
          {t("limitReached", { max: MAX_CANVASES })}
        </Text>
      )}
      {refusal.length > 0 && (
        <Stack gap="0.5" role="alert" data-testid="canvas-error">
          {refusal.map((sentence) => (
            <Text key={sentence} size="xs" tone="destructive">
              {sentence}
            </Text>
          ))}
        </Stack>
      )}
      {issues.length > 0 && (
        <Stack
          gap="0.5"
          data-testid="canvas-issues"
          className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2"
        >
          <Text size="xs" weight="medium" tone="warning">
            {t("issuesTitle")}
          </Text>
          {issues.map((issue, i) => {
            const ref = shapeFieldFromPath(issue.path);
            const canvas = canvases.find((c) => c.id === issue.canvas_id);
            const field = ref && fieldSentence(t, canvas, ref.shapeIndex, ref.field);
            const sentence =
              ref &&
              field &&
              t("shapeProblem", { canvas: issue.canvas_id, index: ref.shapeIndex + 1, sentence: field });
            return (
              <Text key={i} size="xs" tone="warning">
                {sentence || t("issue", { canvas: issue.canvas_id, path: issue.path, message: issue.message })}
              </Text>
            );
          })}
        </Stack>
      )}

      {canvases.length === 0 ? (
        <Text size="sm" tone="muted">
          {t("empty")}
        </Text>
      ) : (
        <>
          <Flex align="center" gap="2" className="flex-wrap">
            <ToggleGroup
              data-slot="canvas-chips"
              aria-label={t("listLabel")}
              value={active ? [active.id] : []}
              onValueChange={(values) => values[0] && setActiveId(values[0])}
              className="flex-wrap"
            >
              {canvases.map((c) => (
                <Toggle
                  key={c.id}
                  value={c.id}
                  size="sm"
                  variant="outline"
                  aria-label={t("selectCanvas", { id: c.id })}
                >
                  {c.id}
                </Toggle>
              ))}
            </ToggleGroup>
            {/* Quiet, beside the chips: a deleted canvas comes back with Undo (L8-7, 496:81282). */}
            {active && (
              <Button
                size="sm"
                variant="ghost"
                className="ms-auto text-muted-foreground pointer-coarse:h-11"
                onClick={() => remove(active.id)}
                aria-label={t("deleteCanvasAria", { id: active.id })}
              >
                <Trash2 aria-hidden="true" />
                {t("delete")}
              </Button>
            )}
          </Flex>
          {canvases.map((canvas, index) => {
            const identity = identities.get(canvas.id)!;
            if (!identity.visited) return null;
            const isActive = canvas.id === active?.id;
            return (
              <Box key={identity.key} hidden={!isActive} ref={isActive ? editorRef : undefined}>
                <CanvasEditor
                  canvas={canvas}
                  canvases={canvases}
                  gridRows={gridRows}
                  gridCols={gridCols}
                  board={board}
                  templateLines={templateLines}
                  sourceOpen={sourceOpenOf(canvas)}
                  onSourceOpenChange={(open) => setSourceOpen(canvas, open)}
                  paintPanel={isActive ? paintPanel : undefined}
                  onUndo={onUndo}
                  onRedo={onRedo}
                  canUndo={canUndo}
                  canRedo={canRedo}
                  matchPending={matchPendingId === canvas.id}
                  shapeIndex={isActive ? shapeIndex : null}
                  onShapeIndexChange={setShapeIndex}
                  geometry={geometry?.[canvas.id]}
                  editTextSignal={editTextSignal}
                  shapesOnStage={shapesOnStage}
                  textEditIndex={isActive ? textEditIndex : null}
                  onTextCommit={onTextCommit}
                  textPickerSignal={textPickerSignal}
                  onFocusTextDone={onFocusTextDone}
                  onMatchPendingChange={(pending) => onMatchPendingChange?.(pending ? canvas.id : null)}
                  fieldProblems={isActive ? flaggedFields(t, canvas, index, issues, error) : undefined}
                  onChange={(next, options) => {
                    replace(canvas.id, next, options);
                    if (next.id !== canvas.id) setActiveId(next.id);
                  }}
                />
              </Box>
            );
          })}
        </>
      )}
    </Stack>
  );
});

interface CanvasEditorProps {
  canvas: Canvas;
  canvases: Canvas[];
  gridRows: number;
  gridCols: number;
  board: PixelBoard;
  templateLines: readonly CanvasBoardLine[] | undefined;
  sourceOpen: boolean;
  onSourceOpenChange: (open: boolean) => void;
  paintPanel?: ReactNode;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo: boolean;
  canRedo: boolean;
  matchPending: boolean;
  onMatchPendingChange: (pending: boolean) => void;
  fieldProblems?: ReadonlyMap<string, string>;
  onChange: (canvas: Canvas, options?: CanvasChangeOptions) => void;
  shapeIndex: number | null;
  onShapeIndexChange: (index: number | null) => void;
  geometry?: CanvasGeometry;
  editTextSignal: number;
  shapesOnStage: boolean;
  textEditIndex: number | null;
  onTextCommit?: () => void;
  textPickerSignal: number;
  onFocusTextDone?: () => void;
}

function CanvasEditor({
  canvas,
  canvases,
  gridRows,
  gridCols,
  board,
  templateLines,
  sourceOpen,
  onSourceOpenChange,
  paintPanel,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  matchPending,
  onMatchPendingChange,
  fieldProblems,
  onChange,
  shapeIndex,
  onShapeIndexChange,
  geometry,
  editTextSignal,
  shapesOnStage,
  textEditIndex,
  onTextCommit,
  textPickerSignal,
  onFocusTextDone,
}: CanvasEditorProps) {
  const t = useTranslations("canvasEditor");
  const tShapes = useTranslations("canvasShapes");
  // Selecting a shape brings its fields into view (they sit under the pad), moving
  // no focus: the stage keeps it (FABLE-2708 must-fix 7).
  const selectionRef = useRef<HTMLDivElement>(null);
  const selectedShape = shapeIndex !== null ? canvas.content?.shapes?.[shapeIndex] : undefined;
  const selected = !!selectedShape;
  useEffect(() => {
    if (shapesOnStage || shapeIndex === null) return;
    selectionRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [shapeIndex, shapesOnStage]);
  // The tallest the selection has been: its place is kept at that height once deselected.
  const [reservedHeight, setReservedHeight] = useState(0);
  useLayoutEffect(() => {
    if (!selected) return;
    const height = selectionRef.current?.offsetHeight ?? 0;
    if (height > reservedHeight) setReservedHeight(height);
  });
  const idFieldId = useId();
  const scaleId = useId();
  // The name as typed; the id is derived from it (L8-7).
  const [nameDraft, setNameDraft] = useState(canvas.id);
  const derivedId = canvasIdFromName(nameDraft);
  // A new id from outside (another canvas picked, an AI edit) resets the draft;
  // the id this field just derived does not.
  const [seenId, setSeenId] = useState(canvas.id);
  if (seenId !== canvas.id) {
    setSeenId(canvas.id);
    if (derivedId !== canvas.id) setNameDraft(canvas.id);
  }
  const idTaken = canvases.some((c) => c !== canvas && c.id === derivedId);
  const idValid = CANVAS_ID.test(derivedId) && !idTaken;

  // Which start field last shrank the size to keep the canvas on the board
  // (FABLE-2695), and the size it had before: moving the start back gives it
  // back, so undoing the start undoes the shrink with it (FOLLOWUPS-WAVE2).
  const [fitNote, setFitNote] = useState<{ field: "row" | "col"; size: number; from: number } | null>(null);
  // Fields and steppers move the canvas *with* its content (R4); 1:1 content keeps following its size.
  const placeArea = (area: CanvasArea) => areaEdit(canvas, area, board, "move-with-canvas").canvas;
  const setArea = (area: CanvasArea) => {
    setFitNote(null);
    onChange(placeArea(area));
  };
  /** A new Row or Column: the size shrinks so the canvas still ends on the board, and the field says so. */
  const setStart = (field: "row" | "col", start: number) => {
    const sizeKey = field === "row" ? "rows" : "cols";
    const limit = field === "row" ? gridRows : gridCols;
    const wanted = fitNote?.field === field ? fitNote.from : canvas.area[sizeKey];
    const size = Math.min(wanted, Math.max(1, limit - start + 1));
    onChange(placeArea({ ...canvas.area, [field]: start, [sizeKey]: size }));
    setFitNote(size !== wanted ? { field, size, from: wanted } : null);
  };
  // What a Hide canvas covers of the page's text, in one line (L8-2).
  const covered = canvas.text === "flow" || !templateLines ? null : coveredText(canvas.area, templateLines, gridCols);
  const fitText = (field: "row" | "col") =>
    fitNote?.field === field
      ? t("areaFitted", { field: t(field === "row" ? "areaRows" : "areaCols"), value: fitNote.size })
      : undefined;
  const setContent = (content: CanvasContent, step?: string) =>
    onChange({ ...canvas, content }, step ? { key: step } : undefined);
  const bleed = canvas.bleed ?? [];
  const allBleed = bleed.includes("all");
  const toggleSide = (side: Exclude<CanvasBleedSide, "all">, on: boolean) => {
    const sides = new Set<CanvasBleedSide>(allBleed ? SIDES : bleed);
    if (on) sides.add(side);
    else sides.delete(side);
    sides.delete("all");
    // Extending the top or left moves the origin: the content shifts back to stay on the board (R4).
    const next: CanvasBleedSide[] = sides.size === SIDES.length ? ["all"] : SIDES.filter((s) => sides.has(s));
    onChange(setBleedKeepingContent(canvas, next, board).canvas);
  };

  const sourceRef = useRef<HTMLDivElement>(null);
  const sourceId = useId();
  const padSize = (() => {
    const size = canvas.content?.size;
    if (size) return { width: size[0], height: size[1] };
    return canvasPixelSize(canvas, board) ?? { width: 32, height: 32 };
  })();
  const padWidth = Math.min(MAX_PIXELS, padSize.width);
  const padHeight = Math.min(MAX_PIXELS, padSize.height);
  // Canvas kinds (spec M11): a source canvas's art comes from a variable; a
  // content size that isn't the canvas's is fitted (letterboxed) and can't be
  // edited 1:1 until it matches.
  const fromSource = !!canvas.source?.trim();
  const pixelSize = canvasPixelSize(canvas, board);
  const contentSize = canvas.content?.size;
  const mismatch =
    !fromSource &&
    !!contentSize &&
    !!pixelSize &&
    (contentSize[0] !== pixelSize.width || contentSize[1] !== pixelSize.height);
  const settingsRef = useRef<HTMLDivElement>(null);
  const matchSize = () => {
    if (!pixelSize) return;
    onChange({ ...canvas, content: { ...(canvas.content ?? {}), size: [pixelSize.width, pixelSize.height] } });
    onMatchPendingChange(false);
    // The card goes with the mismatch: focus goes to the Canvas section, never <body>.
    requestAnimationFrame(() => settingsRef.current?.focus());
  };

  return (
    <Stack gap="3" className="rounded-md border p-3" data-testid={`canvas-editor-${canvas.id}`}>
      {/* A2: Layers, then the selected shape's inspector (3.11); on the phone they're the stage's sheets. */}
      {!shapesOnStage && (
        <CanvasLayersList
          canvasId={canvas.id}
          shapes={canvas.content?.shapes ?? []}
          geometry={geometry?.shapes}
          pixelsPainted={paintedCount(canvas.content?.pixels)}
          selected={shapeIndex}
          onSelect={onShapeIndexChange}
          editable={!fromSource && !mismatch}
          contentSize={contentSize ?? (pixelSize ? [pixelSize.width, pixelSize.height] : undefined)}
          onChange={(change: LayerChange) => setContent({ ...(canvas.content ?? {}), shapes: change.shapes })}
          onClearPixels={() =>
            setContent({
              ...(canvas.content ?? {}),
              pixels: (canvas.content?.pixels ?? []).map((row) => row.replace(/[^.]/g, ".")),
            })
          }
        />
      )}
      {/* The selection's place is kept when the shape is deselected (its tallest height so
          far), so the column never shrinks under the stage beside it: shrinking a scrolled
          column moved the sticky stage mid-gesture (FABLE-2708 must-fix 11). */}
      {!shapesOnStage && (selected || reservedHeight > 0 || !!paintPanel) && (
        <Box
          ref={selectionRef}
          className="scroll-mt-4 border-t pt-3"
          data-slot={paintPanel ? "canvas-paint-slot" : selected ? "canvas-selection" : "canvas-selection-empty"}
          style={{ minHeight: reservedHeight || undefined }}
        >
          {paintPanel ? (
            paintPanel
          ) : selectedShape && shapeIndex !== null ? (
            <CanvasShapeInspector
              key={shapeIndex}
              shape={selectedShape}
              index={shapeIndex}
              geometry={geometry?.shapes.filter((entry) => entry.index === shapeIndex)}
              fieldProblems={fieldProblems}
              focusTextSignal={editTextSignal}
              textEditing={textEditIndex === shapeIndex}
              onTextCommit={onTextCommit}
              // The inspector opens its picker on a *change* of this, never on mount (FABLE-2711 must-fix 6).
              textPickerSignal={textPickerSignal}
              onFocusTextDone={onFocusTextDone}
              contentSize={contentSize ?? (pixelSize ? [pixelSize.width, pixelSize.height] : undefined)}
              title={
                <Text size="sm" weight="medium">
                  {shapeLabel(canvas.content?.shapes ?? [], shapeIndex, tShapes, t)}
                </Text>
              }
              onChange={(next, options) => {
                const shapes = (canvas.content?.shapes ?? []).map((shape, i) => (i === shapeIndex ? next : shape));
                onChange({ ...canvas, content: { ...(canvas.content ?? {}), shapes } }, options);
              }}
            />
          ) : (
            <Text size="xs" tone="muted">
              {tShapes("selectHint")}
            </Text>
          )}
        </Box>
      )}

      <Stack
        ref={settingsRef}
        tabIndex={-1}
        gap="3"
        data-slot="canvas-settings"
        className="border-t pt-3 outline-none"
        aria-label={t("canvasSection")}
      >
        <Heading level={4} className="text-sm font-medium">
          {t("canvasSection")}
        </Heading>
        {fromSource && (
          <Flex align="center" gap="2" className="flex-wrap" data-testid="canvas-from-source">
            <Text size="xs" tone="muted">
              {t("fromSource")}
            </Text>
            <Text size="xs" className="rounded bg-muted px-1.5 py-0.5 font-mono">
              {canvas.source}
            </Text>
            <Button
              size="sm"
              variant="link"
              className="h-auto p-0 text-xs pointer-coarse:min-h-11"
              onClick={() => {
                onSourceOpenChange(true);
                requestAnimationFrame(() => sourceRef.current?.scrollIntoView?.({ block: "nearest" }));
              }}
            >
              {t("editInSource")}
            </Button>
          </Flex>
        )}
        {mismatch && contentSize && pixelSize && (
          <Stack gap="1.5" data-testid="canvas-size-mismatch" className="rounded-md border border-dashed px-3 py-2">
            <Text size="xs" tone="muted">
              {t("sizeMismatch", {
                width: contentSize[0],
                height: contentSize[1],
                canvasWidth: pixelSize.width,
                canvasHeight: pixelSize.height,
              })}
            </Text>
            {matchPending ? (
              <Flex align="center" gap="2" className="flex-wrap">
                <Text size="xs">{t("matchPreview")}</Text>
                <Button size="sm" onClick={matchSize} className="pointer-coarse:h-11">
                  {t("matchConfirm")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onMatchPendingChange(false)}
                  className="pointer-coarse:h-11"
                >
                  {t("matchCancel")}
                </Button>
              </Flex>
            ) : (
              <Button
                size="sm"
                variant="outline"
                className="w-fit pointer-coarse:h-11"
                onClick={() => onMatchPendingChange(true)}
              >
                {t("matchSize")}
              </Button>
            )}
          </Stack>
        )}
        <Stack gap="1">
          <Label htmlFor={idFieldId} className="text-xs">
            {t("nameLabel")}
          </Label>
          <Input
            id={idFieldId}
            value={nameDraft}
            aria-invalid={idValid ? undefined : true}
            aria-describedby={`${idFieldId}-hint`}
            className="h-8 w-48 text-xs pointer-coarse:h-11"
            onChange={(e) => {
              const value = e.target.value;
              setNameDraft(value);
              const id = canvasIdFromName(value);
              if (CANVAS_ID.test(id) && !canvases.some((c) => c !== canvas && c.id === id)) {
                onChange({ ...canvas, id });
              }
            }}
          />
          <Text id={`${idFieldId}-hint`} size="xs" tone={idValid ? "muted" : "destructive"}>
            {idValid ? t("nameSavedAs", { id: derivedId }) : t("nameInvalid")}
          </Text>
        </Stack>

        <Stack gap="2">
          <Text size="xs" weight="medium">
            {t("areaLabel")}
          </Text>
          <Text size="xs" tone="muted">
            {t("areaOnStageHint")}
          </Text>
          {/* Two per row: − value + needs the room the 22rem panel has for two (FABLE-2706 must-fix 2). */}
          <Grid cols="2" gap="2" data-slot="canvas-area-fields">
            <AreaField
              label={t("areaRow")}
              value={canvas.area.row}
              max={gridRows}
              note={fitText("row")}
              onChange={(row) => setStart("row", row)}
            />
            <AreaField
              label={t("areaCol")}
              value={canvas.area.col}
              max={gridCols}
              note={fitText("col")}
              onChange={(col) => setStart("col", col)}
            />
            <AreaField
              label={t("areaRows")}
              value={canvas.area.rows}
              max={Math.max(1, gridRows - canvas.area.row + 1)}
              onChange={(rows) => setArea({ ...canvas.area, rows })}
            />
            <AreaField
              label={t("areaCols")}
              value={canvas.area.cols}
              max={Math.max(1, gridCols - canvas.area.col + 1)}
              onChange={(cols) => setArea({ ...canvas.area, cols })}
            />
          </Grid>
        </Stack>

        <Flex gap="4" className="flex-wrap">
          <Stack gap="1" role="group" aria-labelledby={`${idFieldId}-bleed`}>
            <Text id={`${idFieldId}-bleed`} size="xs" weight="medium">
              {t("bleedLabel")}
            </Text>
            <Flex gap="3" className="flex-wrap pointer-coarse:gap-1">
              {SIDES.map((side) => {
                const id = `${idFieldId}-bleed-${side}`;
                return (
                  // On touch the box and its label are one 44 px row (FABLE-2695).
                  <Label
                    key={side}
                    htmlFor={id}
                    className="flex items-center gap-1.5 text-xs pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:pr-2"
                  >
                    <Checkbox
                      id={id}
                      checked={allBleed || bleed.includes(side)}
                      onChange={(e) => toggleSide(side, e.target.checked)}
                    />
                    {t(`bleed.${side}`)}
                  </Label>
                );
              })}
            </Flex>
          </Stack>
          <Stack gap="1">
            <Label htmlFor={scaleId} className="text-xs">
              {t("scaleLabel")}
            </Label>
            <Select
              value={String(canvas.scale ?? 1)}
              onValueChange={(v) => v && onChange({ ...canvas, scale: Number(v) })}
            >
              <SelectTrigger id={scaleId} className="h-8 w-28 text-xs" aria-label={t("scaleLabel")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Array.from({ length: MAX_SCALE }, (_, i) => i + 1).map((n) => (
                  <SelectItem key={n} value={String(n)} className="text-xs">
                    {t("scaleOption", { n })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Stack>
          <Stack gap="1" data-slot="canvas-text-mode">
            <Text size="xs" weight="medium" id={`${idFieldId}-text`}>
              {t("textModeLabel")}
            </Text>
            <ToggleGroup
              aria-labelledby={`${idFieldId}-text`}
              segmented
              value={[canvas.text ?? "hide"]}
              onValueChange={(values) => values[0] && onChange({ ...canvas, text: values[0] as "hide" | "flow" })}
            >
              <Toggle value="hide" size="sm">
                {t("textHide")}
              </Toggle>
              <Toggle value="flow" size="sm" data-text-mode="flow">
                {t("textFlow")}
              </Toggle>
            </ToggleGroup>
            {covered && (
              // One quiet line: no icon, no colour, one action (508:164059).
              <Flex
                align="center"
                gap="1"
                className="w-fit flex-wrap rounded-md border px-2.5 py-1"
                data-testid="canvas-covers"
              >
                <Text size="xs" tone="muted">
                  {t(covered.first === covered.last ? "coversLine" : "coversLines", {
                    text: covered.text,
                    first: covered.first,
                    last: covered.last,
                  })}
                </Text>
                <Text size="xs" tone="muted" aria-hidden="true">
                  ·
                </Text>
                <Button
                  size="sm"
                  variant="link"
                  className="h-auto p-0 text-xs text-foreground underline pointer-coarse:min-h-11"
                  onClick={(e) => {
                    // The line goes; focus moves to the switch, which now shows the choice.
                    const flow = e.currentTarget
                      .closest('[data-slot="canvas-text-mode"]')
                      ?.querySelector<HTMLElement>('[data-text-mode="flow"]');
                    onChange({ ...canvas, text: "flow" });
                    flow?.focus();
                  }}
                >
                  {t("textFlow")}
                </Button>
              </Flex>
            )}
          </Stack>
        </Flex>
      </Stack>
      {/* Source (C): the one editor left of the old tabs, a section that opens; Layers, the
          selection and the Canvas settings stay first, in view beside the stage. */}
      <Stack gap="2" ref={sourceRef} data-slot="canvas-source-section" className="scroll-mt-4 border-t pt-3">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-expanded={sourceOpen}
          aria-controls={sourceId}
          onClick={() => onSourceOpenChange(!sourceOpen)}
          className="justify-start gap-1.5 self-start px-1 pointer-coarse:min-h-11"
        >
          {sourceOpen ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
          {t("tabSource")}
        </Button>
        {/* Kept mounted while closed: an unfinished JSON draft survives closing it. */}
        <Stack id={sourceId} gap="3" hidden={!sourceOpen}>
          <CanvasSourcePicker source={canvas.source} onChange={(source) => onChange({ ...canvas, source })} />
          {!fromSource && (
            <ShapesJsonEditor
              shapes={canvas.content?.shapes ?? []}
              onChange={(shapes) => setContent({ ...(canvas.content ?? {}), shapes })}
              onInvalidChange={() => {}}
            />
          )}
        </Stack>
      </Stack>
    </Stack>
  );
}

function AreaField({
  label,
  value,
  max,
  note,
  onChange,
}: {
  label: string;
  value: number;
  max: number;
  /** A sentence from the editor about this field (the size it shrank to keep the canvas on the board). */
  note?: string;
  onChange: (value: number) => void;
}) {
  const t = useTranslations("canvasEditor");
  const id = useId();
  const sentenceId = `${id}-range`;
  // Typed text is kept as typed; a value from outside (the picker) replaces it.
  const [draft, setDraft] = useState(String(value));
  const [seen, setSeen] = useState(value);
  // "refused": the typed value is not used; "clamped": it was brought inside the board.
  const [problem, setProblem] = useState<"refused" | "clamped" | null>(null);
  // The value this field last sent: anything else arriving came from elsewhere.
  const [sent, setSent] = useState<number | null>(null);
  if (seen !== value) {
    setSeen(value);
    setDraft(String(value));
    // Changed from elsewhere (the picker, another field): this field's sentence is stale.
    if (value !== sent) setProblem(null);
  }
  const commit = (n: number) => {
    setSent(n);
    onChange(n);
  };
  const sentence = problem ? t("areaRange", { field: label, min: 1, max }) : (note ?? null);
  return (
    <Stack gap="1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      {/* − value + : the stepper is the precise path and a single-pointer way to do
          what a drag on the stage does (WCAG 2.5.7). */}
      <Flex align="center" gap="1">
        <Button
          type="button"
          size="icon-sm"
          variant="outline"
          className="shrink-0 pointer-coarse:size-11"
          aria-label={t("areaStepDown", { field: label })}
          disabled={value <= 1}
          onClick={() => commit(Math.max(1, value - 1))}
        >
          <Minus aria-hidden="true" />
        </Button>
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          min={1}
          max={max}
          value={draft}
          aria-invalid={problem === "refused" ? true : undefined}
          aria-describedby={sentence ? sentenceId : undefined}
          className="h-8 min-w-0 text-xs pointer-coarse:h-11"
          onChange={(e) => {
            const raw = e.target.value;
            setDraft(raw);
            if (raw.trim() === "") {
              setProblem(null);
              return;
            }
            const n = Number(raw);
            if (!Number.isInteger(n) || n < 1) {
              setProblem("refused");
              return;
            }
            if (n > max) {
              // L1-7: past the board is brought back to its edge, and the field says so.
              setProblem("clamped");
              setDraft(String(max));
              if (max !== value) commit(max);
              return;
            }
            setProblem(null);
            commit(n);
          }}
          onBlur={() => {
            if (problem === "refused" || draft.trim() === "") {
              setDraft(String(value));
              setProblem(null);
            }
          }}
        />
        <Button
          type="button"
          size="icon-sm"
          variant="outline"
          className="shrink-0 pointer-coarse:size-11"
          aria-label={t("areaStepUp", { field: label })}
          disabled={value >= max}
          onClick={() => commit(Math.min(max, value + 1))}
        >
          <Plus aria-hidden="true" />
        </Button>
      </Flex>
      {sentence && (
        <Text id={sentenceId} size="xs" tone={problem === "refused" ? "destructive" : "muted"}>
          {sentence}
        </Text>
      )}
    </Stack>
  );
}
