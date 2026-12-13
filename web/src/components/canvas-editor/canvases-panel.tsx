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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Text,
  Toggle,
  ToggleGroup,
} from "@fiestaboard/ui";
import { Plus, Trash2 } from "lucide-react";
import { forwardRef, type RefObject, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { CanvasAreaPicker } from "@/components/canvas-editor/canvas-area-picker";
import { CanvasDrawTab } from "@/components/canvas-editor/canvas-draw-tab";
import {
  fieldKindOf,
  refusalEntries,
  type RefusalEntry,
  shapeFieldFromPath,
} from "@/components/canvas-editor/canvas-field-checks";
import {
  CanvasShapesEditor,
  fieldProblemSentence,
  impliedProblem,
  SHAPE_FIELDS,
  shapeFieldLabel,
} from "@/components/canvas-editor/canvas-shapes-editor";
import { CanvasSourcePicker } from "@/components/canvas-editor/canvas-source-picker";
import { CanvasLayers } from "@/components/complex-editing/canvas-layers";
import { useTranslations } from "@/i18n/translations";
import type { Canvas, CanvasArea, CanvasBleedSide, CanvasContent, CanvasIssue } from "@/lib/api";
import {
  canvasPixelSize,
  makeCanvas,
  MAX_CANVASES,
  MAX_PIXELS,
  MAX_SCALE,
  nextCanvasId,
  type PixelBoard,
} from "@/lib/canvas-editing";

const SIDES: Exclude<CanvasBleedSide, "all">[] = ["top", "left", "right", "bottom"];
const CANVAS_ID = /^[a-z0-9_-]{1,16}$/;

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

function initialCanvasTab(canvas: Canvas): "draw" | "shapes" | "source" {
  if (canvas.source?.trim()) return "source";
  const hasPixels = canvas.content?.pixels?.some((row) => /[^.]/.test(row));
  return canvas.content?.shapes?.length && !hasPixels ? "shapes" : "draw";
}

interface CanvasesPanelProps {
  canvases: Canvas[];
  onChange: (canvases: Canvas[]) => void;
  /** The page's character grid. */
  gridRows: number;
  gridCols: number;
  /** The pixel board the page is previewed on. */
  board: PixelBoard;
  /** Problems the last preview met drawing the canvases. */
  issues: CanvasIssue[];
  /** Core's refusal of the canvases (a 422 from the preview), if any. */
  error: string | null;
}

export interface CanvasesPanelHandle {
  /** Select an existing canvas and bring its settings into keyboard focus. */
  activateCanvas: (id: string) => void;
}

export const CanvasesPanel = forwardRef<CanvasesPanelHandle, CanvasesPanelProps>(function CanvasesPanel(
  { canvases, onChange, gridRows, gridCols, board, issues, error },
  ref,
) {
  const t = useTranslations("canvasEditor");
  const [activeId, setActiveId] = useState<string | null>(canvases[0]?.id ?? null);
  const active = canvases.find((c) => c.id === activeId) ?? canvases[0] ?? null;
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
  const idInputRef = useRef<HTMLInputElement>(null);
  const [activation, setActivation] = useState(0);
  // The toast's Undo runs after later edits: it restores into the canvases as they are then.
  const latest = useRef({ canvases, onChange });
  useEffect(() => {
    latest.current = { canvases, onChange };
  });
  const refusal = useMemo(() => (error ? refusalSentences(t, error, canvases) : []), [t, error, canvases]);

  useImperativeHandle(
    ref,
    () => ({
      activateCanvas(id) {
        if (!canvases.some((canvas) => canvas.id === id)) return;
        setActiveId(id);
        setActivation((previous) => previous + 1);
      },
    }),
    [canvases],
  );

  useEffect(() => {
    if (activation === 0) return;
    idInputRef.current?.scrollIntoView({ block: "nearest" });
    idInputRef.current?.focus({ preventScroll: true });
  }, [activation]);

  const add = () => {
    const id = nextCanvasId(canvases);
    // Starts over the top-left half of the board: easy to see, easy to move.
    const area = {
      row: 1,
      col: 1,
      rows: Math.max(1, Math.ceil(gridRows / 2)),
      cols: Math.max(1, Math.ceil(gridCols / 2)),
    };
    onChange([...canvases, makeCanvas(id, area)]);
    setActiveId(id);
  };
  const replace = (id: string, next: Canvas) => {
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
    onChange(canvases.map((c) => (c.id === id ? next : c)));
  };
  const remove = (id: string) => {
    const index = canvases.findIndex((c) => c.id === id);
    if (index === -1) return;
    const removed = canvases[index];
    const rest = canvases.filter((c) => c.id !== id);
    onChange(rest);
    setActiveId(rest[0]?.id ?? null);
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
    <Stack gap="3" data-testid="canvases-panel">
      <Flex align="center" justify="between" gap="2" className="flex-wrap">
        <Stack gap="0.5">
          <Heading level={3} className="text-sm font-medium">
            {t("title")}
          </Heading>
          <Text size="xs" tone="muted">
            {t("description")}
          </Text>
        </Stack>
        <Button size="sm" variant="outline" onClick={add} disabled={canvases.length >= MAX_CANVASES}>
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
          <ToggleGroup
            aria-label={t("listLabel")}
            value={active ? [active.id] : []}
            onValueChange={(values) => values[0] && setActiveId(values[0])}
            className="flex-wrap"
          >
            {canvases.map((c) => (
              <Toggle key={c.id} value={c.id} size="sm" variant="outline" aria-label={t("selectCanvas", { id: c.id })}>
                {c.id}
              </Toggle>
            ))}
          </ToggleGroup>
          {canvases.map((canvas, index) => {
            const identity = identities.get(canvas.id)!;
            if (!identity.visited) return null;
            const isActive = canvas.id === active?.id;
            return (
              <Box key={identity.key} hidden={!isActive}>
                <CanvasEditor
                  idInputRef={isActive ? idInputRef : undefined}
                  canvas={canvas}
                  canvases={canvases}
                  gridRows={gridRows}
                  gridCols={gridCols}
                  board={board}
                  fieldProblems={isActive ? flaggedFields(t, canvas, index, issues, error) : undefined}
                  onChange={(next) => {
                    replace(canvas.id, next);
                    if (next.id !== canvas.id) setActiveId(next.id);
                  }}
                  onDelete={() => remove(canvas.id)}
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
  idInputRef: RefObject<HTMLInputElement | null> | undefined;
  canvas: Canvas;
  canvases: Canvas[];
  gridRows: number;
  gridCols: number;
  board: PixelBoard;
  fieldProblems?: ReadonlyMap<string, string>;
  onChange: (canvas: Canvas) => void;
  onDelete: () => void;
}

function CanvasEditor({
  idInputRef,
  canvas,
  canvases,
  gridRows,
  gridCols,
  board,
  fieldProblems,
  onChange,
  onDelete,
}: CanvasEditorProps) {
  const t = useTranslations("canvasEditor");
  const idFieldId = useId();
  const scaleId = useId();
  const [idDraft, setIdDraft] = useState(canvas.id);
  // A new id from outside (another canvas picked, an AI edit) resets the draft.
  const [seenId, setSeenId] = useState(canvas.id);
  if (seenId !== canvas.id) {
    setSeenId(canvas.id);
    setIdDraft(canvas.id);
  }
  const idTaken = canvases.some((c) => c !== canvas && c.id === idDraft);
  const idValid = CANVAS_ID.test(idDraft) && !idTaken;

  // Which start field last shrank the size to keep the canvas on the board (FABLE-2695).
  const [fitNote, setFitNote] = useState<{ field: "row" | "col"; size: number } | null>(null);
  const setArea = (area: CanvasArea) => {
    setFitNote(null);
    onChange({ ...canvas, area });
  };
  /** A new Row or Column: the size shrinks so the canvas still ends on the board, and the field says so. */
  const setStart = (field: "row" | "col", start: number) => {
    const sizeKey = field === "row" ? "rows" : "cols";
    const limit = field === "row" ? gridRows : gridCols;
    const size = Math.min(canvas.area[sizeKey], Math.max(1, limit - start + 1));
    onChange({ ...canvas, area: { ...canvas.area, [field]: start, [sizeKey]: size } });
    setFitNote(size !== canvas.area[sizeKey] ? { field, size } : null);
  };
  const fitText = (field: "row" | "col") =>
    fitNote?.field === field
      ? t("areaFitted", { field: t(field === "row" ? "areaRows" : "areaCols"), value: fitNote.size })
      : undefined;
  const setContent = (content: CanvasContent) => onChange({ ...canvas, content });
  const bleed = canvas.bleed ?? [];
  const allBleed = bleed.includes("all");
  const toggleSide = (side: Exclude<CanvasBleedSide, "all">, on: boolean) => {
    const sides = new Set<CanvasBleedSide>(allBleed ? SIDES : bleed);
    if (on) sides.add(side);
    else sides.delete(side);
    sides.delete("all");
    onChange({ ...canvas, bleed: sides.size === SIDES.length ? ["all"] : SIDES.filter((s) => sides.has(s)) });
  };

  const padSize = (() => {
    const size = canvas.content?.size;
    if (size) return { width: size[0], height: size[1] };
    return canvasPixelSize(canvas, board) ?? { width: 32, height: 32 };
  })();
  const padWidth = Math.min(MAX_PIXELS, padSize.width);
  const padHeight = Math.min(MAX_PIXELS, padSize.height);

  return (
    <Stack gap="3" className="rounded-md border p-3" data-testid={`canvas-editor-${canvas.id}`}>
      <Flex align="end" justify="between" gap="2" className="flex-wrap">
        <Stack gap="1">
          <Label htmlFor={idFieldId} className="text-xs">
            {t("idLabel")}
          </Label>
          <Input
            ref={idInputRef}
            id={idFieldId}
            value={idDraft}
            aria-invalid={idValid ? undefined : true}
            aria-describedby={`${idFieldId}-hint`}
            className="h-8 w-40 font-mono text-xs"
            onChange={(e) => {
              const value = e.target.value;
              setIdDraft(value);
              if (CANVAS_ID.test(value) && !canvases.some((c) => c !== canvas && c.id === value)) {
                onChange({ ...canvas, id: value });
              }
            }}
          />
          <Text id={`${idFieldId}-hint`} size="xs" tone={idValid ? "muted" : "destructive"}>
            {idValid ? t("idHint") : t("idInvalid")}
          </Text>
        </Stack>
        <Button
          size="sm"
          variant="destructive"
          className="pointer-coarse:h-11"
          onClick={onDelete}
          aria-label={t("deleteCanvasAria", { id: canvas.id })}
        >
          <Trash2 aria-hidden="true" />
          {t("delete")}
        </Button>
      </Flex>

      <Stack gap="2">
        <Text size="xs" weight="medium">
          {t("areaLabel")}
        </Text>
        <Grid cols="2" sm="4" gap="2">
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
        <CanvasAreaPicker
          rows={gridRows}
          cols={gridCols}
          canvases={canvases}
          activeId={canvas.id}
          onAreaChange={setArea}
        />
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
        <Stack gap="1">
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
            <Toggle value="flow" size="sm">
              {t("textFlow")}
            </Toggle>
          </ToggleGroup>
        </Stack>
      </Flex>

      <Tabs defaultValue={initialCanvasTab(canvas)}>
        <TabsList>
          <TabsTrigger value="draw">{t("tabDraw")}</TabsTrigger>
          <TabsTrigger value="shapes">{t("tabShapes")}</TabsTrigger>
          <TabsTrigger value="source">{t("tabSource")}</TabsTrigger>
        </TabsList>
        <TabsContent value="draw" className="pt-3" keepMounted>
          <CanvasDrawTab
            content={canvas.content}
            source={canvas.source}
            width={padWidth}
            height={padHeight}
            onContentChange={setContent}
          />
        </TabsContent>
        <TabsContent value="shapes" className="pt-3" keepMounted>
          <CanvasShapesEditor
            shapes={canvas.content?.shapes ?? []}
            fieldProblems={fieldProblems}
            onChange={(shapes) => setContent({ ...(canvas.content ?? {}), shapes })}
          />
        </TabsContent>
        <TabsContent value="source" className="pt-3">
          <CanvasSourcePicker source={canvas.source} onChange={(source) => onChange({ ...canvas, source })} />
        </TabsContent>
      </Tabs>
      <CanvasLayers
        canvasId={canvas.id}
        shapes={canvas.content?.shapes ?? []}
        onShapesChange={(shapes) => setContent({ ...(canvas.content ?? {}), shapes })}
      />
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
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={1}
        max={max}
        value={draft}
        aria-invalid={problem === "refused" ? true : undefined}
        aria-describedby={sentence ? sentenceId : undefined}
        className="h-8 text-xs pointer-coarse:h-11"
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
      {sentence && (
        <Text id={sentenceId} size="xs" tone={problem === "refused" ? "destructive" : "muted"}>
          {sentence}
        </Text>
      )}
    </Stack>
  );
}
