/**
 * FormulaEditorPanel — tabbed formula expression editor.
 *
 * Used in two contexts:
 *  1. Toolbar "Formulas" button  (mode="create")
 *  2. Formula pill click          (mode="edit")   — Cancel shown
 *
 * The confirm button reads "Insert formula" for a new formula and "Update
 * formula" for an existing one, as the page editor's formula editor does (W-5).
 *
 * Tabs:
 *  - Functions: collapsible, by category — click scaffolds NAME() into the input
 *  - Variables: VariablePickerContent adapter — click inserts bare token at cursor
 */
"use client";

import { history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import {
  Box,
  Button,
  Flex,
  List,
  ListItem,
  SegmentedControl,
  SegmentedControlItem,
  Skeleton,
  Stack,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Text,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@fiestaboard/ui";
import { Spinner } from "@fiestaboard/ui/components/feedback/spinner";
import { tags } from "@lezer/highlight";
import { useQuery } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import {
  ArrowLeftRight,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitBranch,
  Hash,
  List as ListIcon,
  Palette,
  Sigma,
  Type as TypeIcon,
  XCircle,
} from "lucide-react";
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { ShortcutKeys } from "@/components/editor-shortcut-list";
import { useTranslations } from "@/i18n/translations";
import { api } from "@/lib/api";
import { ariaKeyShortcuts, codeMirrorKey, EDITOR_SHORTCUTS } from "@/lib/editor-shortcuts";
import { cn } from "@/lib/utils";

import { categoriesToRender } from "./formula-categories";

// Lazy-loaded — see TemplateEditorToolbar.tsx for why: it pulls in
// lucide-react's full `icons` barrel. Dynamically importing it here too
// (rather than statically) means the "Variables" tab shares one chunk with
// the toolbar's Variables dropdown instead of duplicating the barrel into
// this already-CodeMirror-heavy formula panel chunk (#1575).
const VariablePickerContent = lazy(() =>
  import("./VariablePickerContent").then((m) => ({ default: m.VariablePickerContent })),
);

// ─── Formula pretty-printer ────────────────────────────────────────────────────

/** Expand a flat expression to a multi-line, indented string for display. */
function formatFormula(expr: string): string {
  let result = "";
  let depth = 0;
  let inString = false;
  let skipSpaces = false;
  const IND = "  ";

  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];

    if (inString) {
      result += ch;
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      skipSpaces = false;
      result += ch;
      continue;
    }

    if (skipSpaces && ch === " ") continue;
    skipSpaces = false;

    if (ch === "(") {
      depth++;
      result += "(\n" + IND.repeat(depth);
      skipSpaces = true;
    } else if (ch === ")") {
      depth--;
      result += "\n" + IND.repeat(depth) + ")";
    } else if (ch === ",") {
      result += ",\n" + IND.repeat(depth);
      skipSpaces = true;
    } else {
      result += ch;
    }
  }

  return result.trim();
}

/** Collapse a formatted expression back to a flat single-line string. */
function unformatFormula(str: string): string {
  let result = "";
  let inString = false;
  let prevWasNewline = false;

  for (const ch of str) {
    if (inString) {
      result += ch;
      if (ch === '"') inString = false;
      prevWasNewline = false;
    } else if (ch === '"') {
      inString = true;
      result += ch;
      prevWasNewline = false;
    } else if (ch === "\n") {
      prevWasNewline = true;
    } else if (ch === " " && prevWasNewline) {
      // skip indentation spaces after newlines
    } else {
      result += ch;
      prevWasNewline = false;
    }
  }

  return result.trim();
}

// ─── CodeMirror language + theme ──────────────────────────────────────────────

const formulaStreamLang = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match(/"[^"]*"/)) return "string";
    if (stream.match(/\d+\.?\d*/)) return "number";
    // Lowercase variable path (e.g. date_time.hour, weather.temperature)
    if (stream.match(/[a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)*/)) return "variable";
    // Function name (uppercase, e.g. IF, COLOR, AND)
    if (stream.match(/[A-Z][A-Z0-9_]*/)) return "function";
    // Comparison + arithmetic operators
    if (stream.match(/[<>]=?|[!=]=|[+\-*/]/)) return "operator";
    // Parens and commas
    if (stream.match(/[(),]/)) return "punctuation";
    stream.next();
    return null;
  },
  tokenTable: {
    string: tags.string,
    number: tags.number,
    variable: tags.variableName,
    function: tags.keyword,
    operator: tags.operator,
    punctuation: tags.punctuation,
  },
});

const formulaHighlighter = HighlightStyle.define([
  { tag: tags.keyword, color: "#8b5cf6", fontWeight: "600" }, // functions — violet
  { tag: tags.string, color: "#16a34a" }, // strings   — green
  { tag: tags.number, color: "#ea580c" }, // numbers   — orange
  { tag: tags.variableName, color: "#0284c7" }, // variables — sky
  { tag: tags.operator, color: "hsl(var(--muted-foreground))" },
  { tag: tags.punctuation, color: "hsl(var(--muted-foreground))" },
]);

const formulaBaseTheme = EditorView.theme({
  "&": {
    fontSize: "0.75rem",
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Courier New", monospace',
    background: "hsl(var(--background))",
    height: "100%",
  },
  ".cm-scroller": { overflow: "auto" },
  ".cm-content": {
    padding: "0.375rem 0.625rem",
    caretColor: "hsl(var(--foreground))",
    color: "hsl(var(--foreground))",
    minHeight: "5rem",
  },
  ".cm-focused": { outline: "none" },
  ".cm-line": { padding: "0" },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "hsl(var(--foreground))",
  },
  ".cm-selectionBackground": {
    background: "hsl(var(--muted)) !important",
  },
  "&.cm-focused .cm-selectionBackground": {
    background: "hsl(var(--accent)) !important",
  },
  ".cm-gutters": { display: "none" },
  ".cm-placeholder": { color: "hsl(var(--muted-foreground))" },
});

/**
 * The sheet layout's expression is one wrapping line inside the amber box
 * (306:38107): no inner fill, padding, minimum height or focus outline (the
 * box shows focus).
 */
const formulaSheetTheme = EditorView.theme({
  "&": { background: "transparent", fontSize: "0.875rem" },
  "&.cm-focused": { outline: "none" },
  ".cm-content": { padding: "0", minHeight: "1.5rem", lineHeight: "1.5rem" },
});

/** Figma 306:38107's chip order; any other category follows. */
const SHEET_CATEGORY_ORDER = ["logic", "math", "text", "date", "color"];

// ─── Category metadata ────────────────────────────────────────────────────────

const CATEGORY_META: Record<string, { icon: LucideIcon; border: string }> = {
  logic: { icon: GitBranch, border: "border-l-violet-400/60" },
  array: { icon: ListIcon, border: "border-l-orange-400/60" },
  date: { icon: CalendarClock, border: "border-l-teal-400/60" },
  math: { icon: Hash, border: "border-l-emerald-400/60" },
  text: { icon: TypeIcon, border: "border-l-sky-400/60" },
  convert: { icon: ArrowLeftRight, border: "border-l-amber-400/60" },
  color: { icon: Palette, border: "border-l-pink-400/60" },
};

// ─── Props ────────────────────────────────────────────────────────────────────

interface FormulaEditorPanelProps {
  /** Pre-populated expression body (no {{= }}). Used in edit mode. */
  initialExpr?: string;
  /** "create" → no Cancel (the host closes it); "edit" → Cancel */
  mode: "create" | "edit";
  /** Called with the bare expression when the user confirms. */
  onConfirm: (expr: string) => void;
  /** Called when the user cancels (edit mode only). */
  onCancel?: () => void;
  /**
   * `sheet`: the phone Formula sheet (Figma 306:38107): one amber expression
   * box, category chips over two-line function rows and one full-width
   * primary action. The sheet's own × closes it. Default `panel`.
   */
  layout?: "panel" | "sheet";
  /** The live result under the expression, given the last valid one (sheet layout). */
  result?: (expression: string | null) => ReactNode;
  /** The sheet's pinned footer (kit `SheetFooter`); the primary action renders there. */
  footer?: HTMLElement | null;
}

/** The Variables chip in the sheet layout's category row. */
const VARIABLES = "variables";

// ─── Component ────────────────────────────────────────────────────────────────

export function FormulaEditorPanel({
  initialExpr = "",
  mode,
  onConfirm,
  onCancel,
  layout = "panel",
  result,
  footer,
}: FormulaEditorPanelProps) {
  const t = useTranslations("formulaEditor");
  const tTemplate = useTranslations("templateEditor");
  const tIde = useTranslations("formulaIde");
  const sheet = layout === "sheet";
  // The sheet shows the expression on one wrapping line, as written.
  const toDoc = useCallback((expression: string) => (sheet ? expression : formatFormula(expression)), [sheet]);
  const [chosenCategory, setCategory] = useState<string | null>(null);
  const expressionLabelId = useId();
  const categoryLabels: Record<string, string> = {
    logic: t("categoryLogic"),
    math: t("categoryMath"),
    text: t("categoryText"),
    convert: t("categoryConversion"),
    color: t("categoryColor"),
    array: t("categoryArray"),
    date: t("categoryDate"),
  };
  const [expr, setExpr] = useState(initialExpr);
  const [validationState, setValidationState] = useState<"idle" | "validating" | "valid" | "invalid">(
    initialExpr ? "validating" : "idle",
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(new Set());

  // CodeMirror refs
  const editorContainerRef = useRef<HTMLElement>(null);
  const viewRef = useRef<EditorView | null>(null);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Mirrors `expr` for the debounced validation callback below, which needs
  // to compare against the *latest* expression, not the one captured in its
  // closure. Refs may only be read/written outside of render (effects,
  // event handlers), so the mirror is synced in an effect rather than
  // assigned inline during render.
  const latestExprRef = useRef(expr);
  useEffect(() => {
    latestExprRef.current = expr;
  }, [expr]);

  // Mirrors the last expression that passed validation. Kept as a ref (not
  // state) because it's read from the CodeMirror Mod-Enter keybinding
  // below, whose closure is created once when the editor mounts and would
  // otherwise see a stale value; `lastValidExpr` state (below) is the
  // render-safe counterpart used for `isConfirmDisabled`.
  const lastValidExprRef = useRef<string | null>(null);
  const [lastValidExpr, setLastValidExpr] = useState<string | null>(null);

  // Always-current snapshot of state for use inside CodeMirror keybinding handlers
  const latestStateRef = useRef({ expr, validationState });
  useEffect(() => {
    latestStateRef.current = { expr, validationState };
  }, [expr, validationState]);

  // ─── Fetch built-in function signatures ──────────────────────────────────

  const { data: fnData, isLoading: loadingFns } = useQuery({
    queryKey: ["formula-functions"],
    queryFn: api.getFormulaFunctions,
    staleTime: Infinity,
  });

  // ─── Debounced validation ─────────────────────────────────────────────────

  /**
   * Schedule the debounced round-trip to the validator. Contains no
   * synchronous state update, so it is safe to call from an effect.
   */
  const scheduleValidation = useCallback((expression: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);

    const trimmed = expression.trim();
    if (!trimmed) return;

    debounceRef.current = setTimeout(async () => {
      if (latestExprRef.current.trim() !== trimmed) return;

      try {
        const result = await api.validateTemplate(`{{= ${trimmed} }}`);
        if (latestExprRef.current.trim() !== trimmed) return;

        if (result.valid) {
          lastValidExprRef.current = trimmed;
          setLastValidExpr(trimmed);
          setValidationState("valid");
          setErrors([]);
        } else {
          lastValidExprRef.current = null;
          setLastValidExpr(null);
          setValidationState("invalid");
          setErrors(result.errors.map((e) => e.message.replace(/^Formula\s+/, "")));
        }
      } catch {
        setValidationState("idle");
        setErrors([]);
      }
    }, 300);
  }, []);

  /**
   * Full validation pass for a new expression: flip the indicator immediately,
   * then schedule the network check. Called from the CodeMirror update
   * handler — the single funnel every doc change goes through — instead of
   * from an effect on `expr` (react-hooks/set-state-in-effect, issue #1568).
   */
  const validate = useCallback(
    (expression: string) => {
      if (!expression.trim()) {
        if (debounceRef.current) clearTimeout(debounceRef.current);
        lastValidExprRef.current = null;
        setLastValidExpr(null);
        setValidationState("idle");
        setErrors([]);
        return;
      }
      setValidationState("validating");
      scheduleValidation(expression);
    },
    [scheduleValidation],
  );

  // Validate whatever the panel opened with. `validationState` already starts
  // at "validating" for a non-empty initialExpr, so only the network half is
  // needed here — no synchronous state update in the effect body.
  useEffect(() => {
    scheduleValidation(initialExpr);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [initialExpr, scheduleValidation]);

  // ─── CodeMirror initialisation ────────────────────────────────────────────

  useEffect(() => {
    if (!editorContainerRef.current) return;

    const view = new EditorView({
      state: EditorState.create({
        doc: toDoc(initialExpr),
        extensions: [
          formulaStreamLang,
          syntaxHighlighting(formulaHighlighter),
          // Earlier extensions take precedence: the sheet theme overrides the base.
          ...(sheet ? [formulaSheetTheme] : []),
          formulaBaseTheme,
          EditorView.contentAttributes.of({ "aria-labelledby": expressionLabelId }),
          history(),
          EditorView.lineWrapping,
          keymap.of([
            ...historyKeymap,
            indentWithTab,
            {
              key: codeMirrorKey(EDITOR_SHORTCUTS.applyFormula),
              run: () => {
                const { expr: e, validationState: vs } = latestStateRef.current;
                const trimmed = e.trim();
                if (!trimmed || vs !== "valid" || lastValidExprRef.current !== trimmed) return false;
                onConfirm(trimmed);
                return true;
              },
            },
          ]),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return;
            const raw = unformatFormula(update.state.doc.toString());
            setExpr(raw);
            // Every path that changes the document — typing, the function
            // scaffold button, the variable picker — dispatches through here,
            // so this is the one place validation has to be kicked from.
            validate(raw);
          }),
          EditorView.domEventHandlers({
            // Prevent clicks inside the editor from bubbling up to the pill/editor
            mousedown: (e) => e.stopPropagation(),
          }),
        ],
      }),
      parent: editorContainerRef.current,
    });

    viewRef.current = view;
    view.focus();
    if (mode === "edit" && initialExpr) {
      view.dispatch({
        selection: { anchor: 0, head: view.state.doc.length },
      });
    }

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push external expr changes (function/variable clicks) into the editor
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentRaw = unformatFormula(view.state.doc.toString());
    if (currentRaw === expr) return;

    const formatted = toDoc(expr);
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: formatted },
      selection: { anchor: formatted.length },
    });
  }, [expr, toDoc]);

  // ─── Handlers ─────────────────────────────────────────────────────────────

  const handleConfirm = () => {
    const trimmed = expr.trim();
    if (!trimmed || validationState !== "valid" || lastValidExprRef.current !== trimmed) return;
    onConfirm(trimmed);
  };

  // Scaffold a function call into the editor at the current cursor
  const handleFunctionClick = (name: string) => {
    const scaffold = `${name}()`;
    const view = viewRef.current;
    if (!view) return;

    const formatted = toDoc(scaffold);
    // Place cursor on the inner line (between opening paren and closing paren)
    const firstNewline = formatted.indexOf("\n");
    const innerEnd = firstNewline >= 0 ? formatted.indexOf("\n", firstNewline + 1) : -1;
    const cursorPos = sheet ? formatted.length - 1 : innerEnd >= 0 ? innerEnd : formatted.length;

    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: formatted },
      selection: { anchor: cursorPos },
    });
    view.focus();
    setExpr(scaffold);
  };

  // Insert a variable token at the current cursor position in the editor
  const handleVariableInsert = (variable: string) => {
    const token = variable.replace(/^\{\{/, "").replace(/\}\}$/, "");
    const view = viewRef.current;
    if (!view) return;

    const cursor = view.state.selection.main.head;
    view.dispatch({
      changes: { from: cursor, to: cursor, insert: token },
      selection: { anchor: cursor + token.length },
    });
    view.focus();
    const raw = unformatFormula(view.state.doc.toString());
    setExpr(raw);
  };

  const toggleCategory = (cat: string) => {
    setCollapsedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  const isConfirmDisabled = !expr.trim() || validationState !== "valid" || lastValidExpr !== expr.trim();

  // ─── Group functions by category ─────────────────────────────────────────

  const grouped: Record<string, Array<{ name: string; signature: string; summary: string }>> = {};
  if (fnData?.functions) {
    for (const [name, info] of Object.entries(fnData.functions)) {
      const cat = info.category;
      if (!grouped[cat]) grouped[cat] = [];
      grouped[cat].push({ name, signature: info.signature, summary: info.summary });
    }
    for (const cat of Object.keys(grouped)) {
      grouped[cat].sort((a, b) => a.name.localeCompare(b.name));
    }
  }

  // ─── Render ───────────────────────────────────────────────────────────────

  if (sheet) {
    const action = (
      <Button
        size="touch"
        onClick={handleConfirm}
        disabled={isConfirmDisabled}
        aria-keyshortcuts={ariaKeyShortcuts(EDITOR_SHORTCUTS.applyFormula)}
        className="w-full"
      >
        <Sigma />
        {mode === "create" ? tTemplate("insertFormula") : tIde("updateFormula")}
      </Button>
    );
    const rank = (cat: string) => {
      const at = SHEET_CATEGORY_ORDER.indexOf(cat);
      return at < 0 ? SHEET_CATEGORY_ORDER.length : at;
    };
    const categories = categoriesToRender(grouped).sort((a, b) => rank(a) - rank(b));
    const category =
      chosenCategory !== null && (chosenCategory === VARIABLES || categories.includes(chosenCategory))
        ? chosenCategory
        : (categories[0] ?? (loadingFns ? "" : VARIABLES));
    return (
      <Stack gap="4" className="pb-1">
        <Stack
          gap="2"
          data-testid="formula-expression-box"
          className={cn(
            "rounded-lg border-2 border-brand px-3 py-2.5 focus-within:ring-[3px] focus-within:ring-ring/50",
            validationState === "invalid" && "border-destructive",
          )}
        >
          <Text id={expressionLabelId} className="sr-only">
            {t("formulaExpression")}
          </Text>
          <Flex align="start" gap="1.5" className="font-mono text-sm">
            <Text as="span" aria-hidden="true" className="font-mono text-sm leading-6">
              =
            </Text>
            <Box ref={editorContainerRef} className="min-w-0 flex-1" />
          </Flex>
          {validationState === "invalid" && errors.length > 0 ? (
            <List className="space-y-0.5">
              {errors.map((msg, i) => (
                <ListItem key={i} className="flex items-start gap-1">
                  <XCircle className="mt-0.5 size-3 shrink-0 text-destructive" />
                  <Text as="span" size="xs" tone="destructive">
                    {msg}
                  </Text>
                </ListItem>
              ))}
            </List>
          ) : (
            // A persistent live region, so the first result is announced too.
            <Box aria-live="polite" data-testid="formula-result-region">
              {result?.(lastValidExpr)}
            </Box>
          )}
        </Stack>

        {/* The chips wrap rather than scroll, so every category (and Variables) stays in view at 390. */}
        <SegmentedControl
          size="touch"
          aria-label={t("functionsTab")}
          value={category}
          onValueChange={(value) => setCategory(String(value))}
        >
          {categories.map((cat) => (
            <SegmentedControlItem key={cat} value={cat}>
              {categoryLabels[cat] ?? cat}
            </SegmentedControlItem>
          ))}
          <SegmentedControlItem value={VARIABLES}>{t("variablesTab")}</SegmentedControlItem>
        </SegmentedControl>

        {category === VARIABLES ? (
          <Suspense fallback={<Skeleton className="h-24 w-full" />}>
            <VariablePickerContent
              onInsert={handleVariableInsert}
              maxHeight="320px"
              autoFocusSearch={false}
              className="w-full min-w-0"
            />
          </Suspense>
        ) : (
          <Stack gap="0">
            {loadingFns && (
              <Text size="xs" tone="muted">
                {t("loading")}
              </Text>
            )}
            {(grouped[category] ?? []).map((fn) => (
              <Button
                key={fn.name}
                variant="ghost"
                onClick={() => handleFunctionClick(fn.name)}
                className="h-auto min-h-touch w-full flex-col items-start gap-0.5 rounded-md px-0 py-2 text-left whitespace-normal"
              >
                <Text as="span" size="sm" className="font-mono">
                  {fn.signature}
                </Text>
                <Text as="span" size="xs" tone="muted">
                  {fn.summary}
                </Text>
              </Button>
            ))}
          </Stack>
        )}

        {/* In the sheet's pinned footer, so it stays put while the function list scrolls. */}
        {footer ? createPortal(action, footer) : action}
      </Stack>
    );
  }

  return (
    <TooltipProvider>
      {/* Root: stacked on mobile, side-by-side on desktop */}
      <Flex direction="col" className="sm:flex-row w-full sm:h-[560px]">
        {/* ── LEFT COLUMN (desktop) / BOTTOM (mobile): Functions + Variables selector ── */}
        <Box
          className={cn(
            "order-2 sm:order-1",
            "sm:w-[260px] sm:flex-shrink-0",
            "border-t sm:border-t-0 sm:border-r border-border",
            "sm:overflow-y-auto",
          )}
        >
          <Tabs defaultValue="functions">
            {/* Tab switcher — sticky on desktop so it stays visible while scrolling the list */}
            <Box className="px-3 pt-2 pb-1 sm:sticky sm:top-0 sm:bg-popover sm:z-10 sm:border-b sm:border-border/50">
              <TabsList className="h-8 w-full bg-muted p-0.5">
                <TabsTrigger
                  value="functions"
                  className="flex-1 h-full text-xs px-2 data-[active]:bg-background data-[active]:shadow-sm"
                >
                  {t("functionsTab")}
                </TabsTrigger>
                <TabsTrigger
                  value="variables"
                  className="flex-1 h-full text-xs px-2 data-[active]:bg-background data-[active]:shadow-sm"
                >
                  {t("variablesTab")}
                </TabsTrigger>
              </TabsList>
            </Box>

            {/* ── Functions tab ── */}
            <TabsContent value="functions" className="mt-0">
              {loadingFns && (
                <Text size="xs" tone="muted" className="px-3 py-2">
                  {t("loading") ?? "Loading…"}
                </Text>
              )}
              {/* Parent column (desktop) or modal (mobile) scrolls — don't nest a scroll here. */}
              <Stack gap="1" className="px-2 pb-2">
                {categoriesToRender(grouped).map((cat) => {
                  const isCollapsed = collapsedCategories.has(cat);
                  const fns = grouped[cat] ?? [];
                  const meta = CATEGORY_META[cat];
                  const IconComp = meta?.icon;
                  return (
                    <Box key={cat} className={cn("overflow-hidden border-l-2", meta?.border ?? "border-border/0")}>
                      <button
                        type="button"
                        onClick={() => toggleCategory(cat)}
                        className={cn(
                          "flex items-center justify-between w-full px-2 py-1.5 text-[11px] font-semibold transition-colors",
                          "bg-muted/40 hover:bg-muted/70 text-foreground",
                        )}
                      >
                        {/* Category color remains in the border; labels use the
                            shared foreground token for contrast in both themes. */}
                        <Text
                          as="span"
                          weight="semibold"
                          className="flex items-center gap-1.5 text-[11px] text-foreground"
                        >
                          {IconComp && <IconComp className="w-3 h-3" />}
                          {categoryLabels[cat] ?? cat}
                        </Text>
                        {isCollapsed ? (
                          <ChevronRight className="w-3 h-3 text-muted-foreground" />
                        ) : (
                          <ChevronDown className="w-3 h-3 text-muted-foreground" />
                        )}
                      </button>

                      {!isCollapsed && (
                        <Box className="py-0.5">
                          {fns.map((fn) => (
                            <Tooltip key={fn.name}>
                              <TooltipTrigger asChild>
                                <button
                                  type="button"
                                  onClick={() => handleFunctionClick(fn.name)}
                                  className="w-full text-left px-3 py-1 text-xs hover:bg-accent hover:text-accent-foreground transition-colors flex items-baseline gap-2 group"
                                >
                                  <Text
                                    as="span"
                                    size="xs"
                                    weight="semibold"
                                    className="font-mono flex-shrink-0 group-hover:text-accent-foreground"
                                  >
                                    {fn.name}
                                  </Text>
                                  <Text
                                    as="span"
                                    tone="muted"
                                    className="font-mono text-[10px] truncate group-hover:text-accent-foreground/70"
                                  >
                                    {fn.signature}
                                  </Text>
                                </button>
                              </TooltipTrigger>
                              <TooltipContent side="right" className="max-w-[220px]">
                                <Text size="xs" weight="semibold" className="font-mono">
                                  {fn.signature}
                                </Text>
                                <Text size="xs" tone="muted" className="mt-0.5">
                                  {fn.summary}
                                </Text>
                              </TooltipContent>
                            </Tooltip>
                          ))}
                        </Box>
                      )}
                    </Box>
                  );
                })}
              </Stack>
            </TabsContent>

            {/* ── Variables tab ── */}
            <TabsContent value="variables" className="mt-0">
              {/* sm:min-w-0 overrides the component's own min-w to fit the column */}
              <Suspense
                fallback={
                  <Box className="p-3 min-w-[300px]">
                    <Skeleton className="h-4 w-full mb-2" />
                    <Skeleton className="h-4 w-3/4 mb-2" />
                    <Skeleton className="h-4 w-1/2" />
                  </Box>
                }
              >
                <VariablePickerContent
                  onInsert={handleVariableInsert}
                  maxHeight="400px"
                  autoFocusSearch={false}
                  className="sm:w-full sm:min-w-0"
                />
              </Suspense>
            </TabsContent>
          </Tabs>
        </Box>

        {/* ── RIGHT COLUMN (desktop) / TOP (mobile): Expression editor + action buttons ── */}
        <Flex direction="col" className="order-1 sm:order-2 flex-1 min-w-0 sm:overflow-hidden">
          {/* Desktop: flex column fills, editor sizes within. Mobile: parent modal scrolls — no nested scroll. */}
          <Stack gap="1.5" className="px-3 pt-3 pb-2.5 sm:flex-1 sm:flex sm:flex-col sm:overflow-hidden">
            <Text
              id={expressionLabelId}
              className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest"
            >
              {t("formulaExpression")}
            </Text>

            {/* Editor container — border changes colour with validation state */}
            <Box
              className={cn(
                "rounded-md border overflow-hidden sm:flex-1 sm:flex sm:flex-col sm:min-h-0",
                validationState === "invalid" && "border-destructive",
                validationState === "valid" && "border-green-500",
                validationState !== "invalid" && validationState !== "valid" && "border-border",
              )}
            >
              {/* Top chrome: {{= prefix + validation icon */}
              <Flex
                align="center"
                justify="between"
                className={cn(
                  "px-2.5 py-1 border-b sm:flex-shrink-0",
                  "bg-muted/20 select-none",
                  validationState === "invalid" && "border-destructive/40",
                  validationState === "valid" && "border-green-500/40",
                  validationState !== "invalid" && validationState !== "valid" && "border-border",
                )}
              >
                <Text as="span" className="text-[10px] text-muted-foreground/50 font-mono">
                  {"{{="}
                </Text>
                <Text as="span" className="flex items-center">
                  {validationState === "valid" && expr.trim() ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-green-500" />
                  ) : validationState === "invalid" ? (
                    <XCircle className="w-3.5 h-3.5 text-destructive" />
                  ) : validationState === "validating" ? (
                    <Spinner size="sm" className="text-muted-foreground/50" label={null} />
                  ) : null}
                </Text>
              </Flex>

              {/* CodeMirror mounts here */}
              <Box ref={editorContainerRef} className="sm:flex-1 sm:min-h-0 sm:overflow-hidden" />

              {/* Bottom chrome: }} */}
              <Box
                className={cn(
                  "px-2.5 py-1 border-t bg-muted/20 select-none sm:flex-shrink-0",
                  validationState === "invalid" && "border-destructive/40",
                  validationState === "valid" && "border-green-500/40",
                  validationState !== "invalid" && validationState !== "valid" && "border-border",
                )}
              >
                <Text as="span" className="text-[10px] text-muted-foreground/50 font-mono">
                  {"}}"}
                </Text>
              </Box>
            </Box>

            {/* Error messages */}
            {validationState === "invalid" && errors.length > 0 && (
              <List className="space-y-0.5">
                {errors.map((msg, i) => (
                  <ListItem key={i} className="flex items-start gap-1 text-[10px] text-destructive">
                    <XCircle className="w-3 h-3 flex-shrink-0 mt-0.5" />
                    <Text as="span" tone="destructive" className="text-[10px]">
                      {msg}
                    </Text>
                  </ListItem>
                ))}
              </List>
            )}
          </Stack>

          {/* Action buttons — pinned to bottom of right column */}
          <Flex justify="end" gap="2" className="flex-shrink-0 border-t border-border px-3 py-2">
            {mode === "edit" && onCancel && (
              <button
                type="button"
                onClick={onCancel}
                className="px-3 py-1.5 rounded-md text-xs font-medium transition-colors border border-border hover:bg-muted/50"
              >
                {t("cancel")}
              </button>
            )}
            <button
              type="button"
              onClick={handleConfirm}
              disabled={isConfirmDisabled}
              aria-keyshortcuts={ariaKeyShortcuts(EDITOR_SHORTCUTS.applyFormula)}
              className={cn(
                "px-3 py-1.5 rounded-md text-xs font-medium transition-colors",
                "bg-primary text-primary-foreground hover:bg-primary/90",
                "disabled:opacity-50 disabled:cursor-not-allowed",
                "flex items-center gap-1.5",
              )}
            >
              {/* One vocabulary with the page editor's formula editor (W-5). */}
              {initialExpr ? tIde("updateFormula") : tTemplate("insertFormula")}
              <ShortcutKeys shortcut={EDITOR_SHORTCUTS.applyFormula} className="hidden sm:inline-flex" />
            </button>
          </Flex>
        </Flex>
      </Flex>
    </TooltipProvider>
  );
}
