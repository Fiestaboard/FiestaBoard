"use client";

import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  type BoardPreviewMode,
  Box,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CopyButton,
  DEFAULT_EDITOR_PREVIEW_LABELS,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EditorPreview,
  EmptyState,
  Flex,
  ListRow,
  ListRowChevron,
  Popover,
  PopoverContent,
  PopoverTrigger,
  readStoredBoardPreviewMode,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Stack,
  Switch,
  Text,
  Textarea,
  TextLink,
  toast as kitToast,
  ToolbarDropdown,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  writeStoredBoardPreviewMode,
} from "@fiestaboard/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TiptapEditorHTMLElement } from "@tiptap/react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  CircleHelp,
  Download,
  Ellipsis,
  FileQuestion,
  Play,
  Save,
  Send,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Upload,
  Variable,
  Zap,
} from "lucide-react";
import {
  type ComponentType,
  createElement,
  type CSSProperties,
  forwardRef,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import { BoardSizeIndicator } from "@/components/board-size-indicator";
import { useFitShrinks } from "@/components/board-viewport";
import { type BoundPrompt, CanvasBoundPrompt, promptApplies } from "@/components/canvas-editor/canvas-bound-prompt";
import { CanvasLayersList, shapeLabel } from "@/components/canvas-editor/canvas-layers-list";
import { BOARD_SWATCHES, CanvasPaintPanel } from "@/components/canvas-editor/canvas-paint-panel";
import { CanvasPhoneShell } from "@/components/canvas-editor/canvas-phone-shell";
import { type CanvasBoardLine, coveredText } from "@/components/canvas-editor/canvas-placement";
import { CanvasQuickStarts, CanvasShapesRow } from "@/components/canvas-editor/canvas-quick-starts";
import { CanvasShapeInspector } from "@/components/canvas-editor/canvas-shape-inspector";
import { defaultShape, type ShapeType } from "@/components/canvas-editor/canvas-shapes-editor";
import {
  CanvasStage,
  type CanvasStageProps,
  type StageState,
  type StageTool,
} from "@/components/canvas-editor/canvas-stage";
import {
  CanvasAreaStepper,
  CanvasEmptyState,
  CanvasMenuPill,
  StageUndoRedo,
} from "@/components/canvas-editor/canvas-stage-controls";
import type { PaintChange, PaintSettings } from "@/components/canvas-editor/canvas-stage-paint";
import { CanvasTextInput } from "@/components/canvas-editor/canvas-text-input";
import {
  type CanvasChangeOptions,
  CanvasesPanel,
  type CanvasesPanelHandle,
  typesText as isTypingField,
} from "@/components/canvas-editor/canvases-panel";
import { CanvasTouchBar, type InterimSheet } from "@/components/canvas-touch-bar";
import { LineOverflowWarnings } from "@/components/complex-editing/line-overflow-warnings";
import { PreviewCutMarkers } from "@/components/complex-editing/preview-cut-markers";
import { useComplexEditing } from "@/components/complex-editing/use-complex-editing";
import { useCurrentBoard } from "@/components/current-board-context";
import { DevicePreview } from "@/components/device-preview";
import type { StrokeCell } from "@/components/drawable-board-preview";
import { DrawableBoardPreview } from "@/components/drawable-board-preview";
import { closeMoreThen, MoreSection } from "@/components/editor-more-rows";
import { EditorShortcutList, useEditorShortcutList } from "@/components/editor-shortcut-list";
import { EditorAnchoredTool } from "@/components/editor-tablet-tools";
import type { CaptionZoomNote } from "@/components/formula-ide/missing-values-card";
import {
  PreviewDataControls,
  PreviewHeaderControls,
  previewHeaderHoldsModes,
  type PreviewZoom,
} from "@/components/formula-ide/preview-data-controls";
import { ChangePageDialog } from "@/components/home/change-page-dialog";
import { boardMeta } from "@/components/home/home-board";
import { scheduleNextChange } from "@/components/home/home-status";
import { useBoardDetail } from "@/components/home/use-home-data";
import { ImportFromBoardDialog } from "@/components/import-from-board-dialog";
import { LedPreviewCap } from "@/components/led-preview-cap";
import { LiveOutputSilenceStrip } from "@/components/live-output-silence-strip";
import { DeletePageDialog } from "@/components/pages/delete-page-dialog";
import { PanelFitNote } from "@/components/panel-fit-note";
import { PlainTemplateToolbar, PlainTemplateVariablePicker } from "@/components/plain-template-toolbar";
import { PlainSyntaxHelp, PlainTextEditor, type PlainTextEditorHandle } from "@/components/plain-text-editor";
import { PreviewTargetPopover } from "@/components/preview-target-popover";
import { ScaledBoardDisplay } from "@/components/scaled-board-display";
import { setChipsShow, useChipsShow } from "@/components/tiptap-template-editor/chips-show";
import { ChipsShowMoreRow, ChipsShowSwitch } from "@/components/tiptap-template-editor/components/ChipsShowSwitch";
import { DisabledToolReasons } from "@/components/tiptap-template-editor/components/disabled-tool-reasons";
import { TemplateCardPlaceholder } from "@/components/tiptap-template-editor/template-card-placeholder";
import { EditorTileColors } from "@/components/tiptap-template-editor/tile-colors-context";
import type {
  DrawHistoryEvent,
  TipTapTemplateEditorHandle,
} from "@/components/tiptap-template-editor/TipTapTemplateEditor";
import type { CellPaint, DrawBrush } from "@/components/tiptap-template-editor/utils/draw-mode";
import {
  brushToCell,
  isPositionalLine,
  paintLine,
  renderPositionalLine,
} from "@/components/tiptap-template-editor/utils/draw-mode";
import {
  getEffectiveBoardColor,
  getEffectiveCode62Glyph,
  queryKeys,
  resolveCode62Glyph,
  useBoardSettings,
  useStatus,
} from "@/hooks/use-board";
import { useBoardAnimationsEnabled } from "@/hooks/use-board-animations";
import { useBoardViewportScroll } from "@/hooks/use-board-viewport-scroll";
import { useBoardVisibleRows } from "@/hooks/use-board-visible-rows";
import { type StageSelection, TYPING_BURST_MS, useCanvasesHistory } from "@/hooks/use-canvases-history";
import { useCloseOnBack } from "@/hooks/use-close-on-back";
import { useDepsChanged } from "@/hooks/use-deps-changed";
import { useEditorScrollMargin } from "@/hooks/use-editor-scroll-margin";
import { useEditorViewportDock } from "@/hooks/use-editor-viewport-dock";
import { useLedPreviewCap } from "@/hooks/use-led-preview-cap";
import { useLineOverflow } from "@/hooks/use-line-overflow";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useDisplayTargets } from "@/hooks/use-panel-targets";
import { usePluginSettings } from "@/hooks/use-plugin-settings";
import { usePreviewReplay } from "@/hooks/use-preview-replay";
import { useSilence } from "@/hooks/use-silence";
import { useTransitionPlugins } from "@/hooks/use-transition-plugins";
import { useLocale, useTranslations } from "@/i18n/translations";
import type { CurrentPageSnapshot, EditorToolCall } from "@/lib/ai-chat-types";
import { anchorProps } from "@/lib/ai-choreography/anchors";
import type { PageDeleteResponse } from "@/lib/api";
import type {
  BoardInstance,
  Canvas,
  CanvasGeometry,
  CanvasIssue,
  CanvasLayerJson,
  CanvasShape,
  CharsetIssue,
  CurrentDisplayResponse,
  DeviceType,
  GridSize,
  LineAlignment,
  LineMetadata,
  Page,
  PageCreate,
  PageType,
  PageUpdate,
  PageUpdateResponse,
  TemplateRenderResponse,
} from "@/lib/api";
import { api } from "@/lib/api";
import { ApiError } from "@/lib/api/core";
import type { RenderDiagnostics } from "@/lib/api/formula-debug";
import type { PageContent } from "@/lib/api/page-history";
import { appUrl } from "@/lib/base-path";
import { MAX_NOTES_PER_AXIS, resolveDimensions } from "@/lib/board-dimensions";
import { areaEdit, paintedCount } from "@/lib/canvas-area-edit";
import { canvasMarkers, canvasPixelSize, MAX_CANVASES, pixelBoardOf } from "@/lib/canvas-editing";
import { canvasOverflows } from "@/lib/canvas-overflows";
import { isPaintTool } from "@/lib/canvas-paint";
import { centredShape, shapesEditable } from "@/lib/canvas-stage-shapes";
import { charsetTokenText, drawnDifferently } from "@/lib/charset-issues";
import {
  isBigBoard,
  measuredNowWidth,
  seamStraddles,
  splitOverflows,
  stoppedDataWraps,
  usedLineCount,
} from "@/lib/complex-editing";
import { focusTemplateCell } from "@/lib/complex-editing-dom";
import {
  boardForShape,
  boardTileColors,
  isLedModel,
  ledEditorCharacterSet,
  ledTransitionPlays,
  resolveBoardModel,
} from "@/lib/device-preview";
import { editTimeTitle, formatEditTime, useNow } from "@/lib/edit-time";
import {
  ariaKeyShortcuts,
  EDITOR_SHORTCUTS,
  isTypingTarget,
  matchesShortcut,
  previewBindsBoardViewportKeys,
} from "@/lib/editor-shortcuts";
import { templateHasFormula } from "@/lib/formula-ide/hints";
import { holdsRestoredText, type KeptText } from "@/lib/ide/edit-state";
import type { CardedLines } from "@/lib/ide/problems";
import { onRovingKeyDown, rovingTabIndex } from "@/lib/ide/roving-group";
import { endEditToasts } from "@/lib/ide/state-toasts";
import { sameTemplate } from "@/lib/ide/template-compare";
import { useLibraryPageState } from "@/lib/library-page-state";
import { applyLineOpInPlace } from "@/lib/line-ops";
import { onLiveOutputMessageChange, writeLiveOutputMessage } from "@/lib/live-output-channel";
import { getDraftKey } from "@/lib/page-draft";
import { encodePageShareString } from "@/lib/page-share";
import { panelsFittingGrid, targetValue } from "@/lib/panel-page-fit";
import { clearPreviewCacheForPage } from "@/lib/preview-cache";
import { isDisplayOffline } from "@/lib/status-banners";
import { cn } from "@/lib/utils";

import { FormulaIdeContext } from "./formula-ide/formula-ide-context";
import { useFormulaIde } from "./formula-ide/use-formula-ide";

// Lazy-loaded — TipTap + ProseMirror + CodeMirror + the lucide-react icon
// barrel push this module past 500 kB minified on their own (see #1575).
// It's route-split from the surrounding page-builder chunk so "plain" text
// editor mode (below) never pays for it, and "rich" mode streams it in
// behind a Suspense fallback instead of blocking the whole page-builder
// chunk's parse/eval. TipTap's useEditor({ immediatelyRender: false })
// handles SSR safely, so deferring the import is safe under RR7 SPA mode.
let loadedTipTap: typeof import("@/components/tiptap-template-editor/TipTapTemplateEditor") | undefined;
const tipTapEditor = () =>
  import("@/components/tiptap-template-editor/TipTapTemplateEditor").then((m) => (loadedTipTap = m));

// The rich editor for a board whose character set draws more than flaps (an
// LED matrix): colour/block spans, icons, mixed case. Split out the same way,
// and only ever loaded when such a board is the target.
const CharsetTemplateEditor = lazy(() =>
  import("@/components/charset-template-editor").then((m) => ({ default: m.CharsetTemplateEditor })),
);

// Web 2.9 (04b) lenses load only for big boards and note arrays on the
// desktop pane, keeping their kit composites off every other editor load.
type PreviewTools = typeof import("@/components/complex-editing/complex-preview-tools");
type TemplateTools = typeof import("@/components/complex-editing/complex-template-tools");
const loadedTools: { preview?: PreviewTools; template?: TemplateTools } = {};
const previewTools = () =>
  import("@/components/complex-editing/complex-preview-tools").then((m) => (loadedTools.preview = m));
const templateTools = () =>
  import("@/components/complex-editing/complex-template-tools").then((m) => (loadedTools.template = m));
/** Whether a chunk the first paint needs is here (loaded on demand). A failed load counts as here. */
function useChunkReady(load: () => Promise<unknown>, needed: boolean) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!needed || ready) return;
    let current = true;
    const done = () => current && setReady(true);
    void load().then(done, done);
    return () => {
      current = false;
    };
  }, [load, needed, ready]);
  return ready;
}
/**
 * Lazy until its chunk is here, then the component itself: once the editor has
 * waited for the chunk, the lenses render in its first paint, with no Suspense
 * round that would push the workspace down a frame later (UX-8-3).
 */
function chunkComponent<P extends object>(load: () => Promise<unknown>, pick: () => ComponentType<P> | undefined) {
  const Lazy = lazy(() => load().then(() => ({ default: pick() as ComponentType<P> })));
  // The loaded export is a module constant, never a component made per render.
  // Chosen once per instance: switching a mounted Lazy to the loaded export
  // would remount it (losing the editor's undo history and focus).
  function ChunkComponent(props: P) {
    const [component] = useState<ComponentType<P>>(() => pick() ?? Lazy);
    return createElement(component, props);
  }
  return ChunkComponent;
}
const TipTapTemplateEditor = chunkComponent(tipTapEditor, () => loadedTipTap?.TipTapTemplateEditor);
const ComplexPreviewRuler = chunkComponent(previewTools, () => loadedTools.preview?.ComplexPreviewRuler);
const ComplexPreviewSeams = chunkComponent(previewTools, () => loadedTools.preview?.ComplexPreviewSeams);
const ComplexPreviewOverview = chunkComponent(previewTools, () => loadedTools.preview?.ComplexPreviewOverview);
const ComplexTemplateHeader = chunkComponent(templateTools, () => loadedTools.template?.ComplexTemplateHeader);
const NoteSeamSummary = chunkComponent(templateTools, () => loadedTools.template?.NoteSeamSummary);
const complexTools = () => Promise.all([previewTools(), templateTools()]);

interface PageBuilderProps {
  pageId?: string; // If provided, edit existing page
  deviceType?: DeviceType; // Device type for new pages
  /** Explicit display chosen in the Pages filter; takes precedence over the sidebar for new pages. */
  targetBoardId?: string;
  /**
   * The displays that show this saved page (Creator IDE, UX-6-1): of the
   * displays it fits, it previews as the first of these, after a live-output
   * target or retarget and before the sidebar's board.
   */
  pageDisplayIds?: readonly string[];
  skipDraft?: boolean; // If true, ignore and clear any saved draft
  onClose: () => void;
  onSave?: () => void;
  /**
   * A new page's first save created it: the route shows its edit URL
   * (BB-B-9). Called once.
   */
  onCreated?: (pageId: string) => void;
  /**
   * Rendered inside the Pages section (section-shell.tsx): the section's
   * breadcrumb is the way back, so the back arrow goes, and the editor sits
   * in the section's card as a block instead of a second card inside it.
   */
  embedded?: boolean;
  /**
   * D4/D6 (Creator IDE): the hub draft's state for the header meta, and while a
   * display shows the page the header's Save draft (04d decision 4: Save draft ·
   * Save & update board).
   */
  draftState?: PageBuilderDraftState;
  /**
   * The workspace columns' slots (BB-E-7): the Explorer column, the end of the
   * template column (Console, Timeline) and the end of the preview column
   * (status row, Inspector). The Creator IDE portals into them, so one grid
   * holds the whole workspace. Omitted, the builder is its two columns.
   */
  workspaceSlots?: PageBuilderWorkspaceSlots;
  /** The Explorer column is open (the shell's D2 state): template and preview then share the width. */
  explorerOpen?: boolean;
  /**
   * The page's board kind as the editor has it, including a new page's
   * adopted display kind (BB-E-11): the shell keys the Explorer's D2 state on
   * it, so the first save never changes it.
   */
  onDeviceTypeChange?: (deviceType: DeviceType) => void;
  /**
   * The editor holds edits the published page doesn't (the header's "Unsaved
   * changes" / "Draft saved"): fired on every change of that state, false once
   * saved or discarded. An autosaved draft still counts as dirty here — it is
   * not published; only the leave guards treat it as safe (X-2). For the tab
   * title's "• " (X-15).
   */
  onDirtyChange?: (dirty: boolean) => void;
}

export interface PageBuilderWorkspaceSlots {
  explorer: (element: HTMLElement | null) => void;
  template: (element: HTMLElement | null) => void;
  preview: (element: HTMLElement | null) => void;
  /** The preview card's foot, ≥ 768 px: the IDE's status line (UX-6-2). */
  status?: (element: HTMLElement | null) => void;
  /** The toolbar row's left end, ≥ 1024 px: the Explorer toggle's fixed place (UX-5-1). */
  toolbarStart?: (element: HTMLElement | null) => void;
}

/** What the header meta says about the hub draft ("Draft restored · Discard", "Draft saved 7:44 AM"). */
export interface PageBuilderDraftState {
  label?: string;
  /**
   * Y-9 (Figma 453:74799): the phone header's second line. `lead` is where the
   * page stands ("Live on Kitchen", "Scheduled", "Not scheduled"); `detail` is
   * when ("until 4:00 PM", "12:00 PM–1:30 PM"), shown while there is no save
   * state to say instead.
   */
  phoneLine?: { lead: string; live: boolean; detail?: string };
  /** Y-9: end this page's timed hold on the display that shows it (More's NOW group). */
  stopShowing?: { board: string; until?: string; stop: () => void };
  /** Where the page is live ("Live on Kitchen"), which is why Save reads Save draft / Save & update board. */
  live?: string;
  /** The display it is live on, by name (the leave guard says it keeps the saved version). */
  liveBoard?: string;
  /** The board `live` names ("Live on Kitchen", "Scheduled on Kitchen"): the meta then doesn't name it twice. */
  liveBoardMeta?: string;
  /**
   * Drop the hub draft and its edits: the published page back in the editor,
   * with an Undo (X-3). Offered beside "Draft restored" and "Draft saved".
   */
  onDiscard?: () => void | Promise<void>;
  /**
   * The hub draft holds exactly what the editor holds now (X-2): nothing would
   * be lost by leaving, so neither the browser nor the editor asks.
   */
  draftHoldsEdits?: () => boolean;
  /** The page's name was saved on its own: the page's revision moved under the draft. */
  onRenamed?: () => void;
  /** Drop the hub draft this session owns (the leave guard's Discard changes). */
  discardDraft?: () => Promise<void>;
  /** When the hub draft that holds exactly these edits was written ("Draft saved 6:15 AM"). */
  draftSavedAt?: string;
  /** Autosave or Save draft is writing the hub draft ("Saving draft…"). */
  savingDraft?: boolean;
  /** Save draft: offered while a display shows the page (D6), so the header pair is Save draft · Save & update board. */
  saveDraft?: () => void;
}

/**
 * Imperative API exposed to the editor host so the AI chat panel can
 * read the page being edited and apply mutations the model returns.
 */
export interface PageBuilderHandle {
  getCurrentPage: () => CurrentPageSnapshot | undefined;
  getPageId: () => string | undefined;
  getDeviceType: () => DeviceType;
  applyToolCall: (call: EditorToolCall) => void;
  /** Persist the current editor content to the API without closing. */
  save: () => Promise<{ id: string } | null>;
  undo: () => void;
  canUndo: () => boolean;
  hasUnsavedChanges: () => boolean;
  /** Reveal the text surface without modifying the draft or beginning staging. */
  revealText: () => void;
  /**
   * The AI walkthrough types a page in for real while the server writes
   * it. Staging takes one snapshot, suspends the draft autosave and locks
   * Save; `discardStaging` restores the snapshot, `reloadFromServer`
   * re-seeds from the saved page. Neither leaves a "Draft restored" behind.
   */
  beginStaging: () => void;
  stageName: (value: string) => void;
  stageLine: (index: number, value: string) => void;
  stageDeviceType: (value: string) => void;
  discardStaging: () => void;
  reloadFromServer: () => Promise<void>;
  /** Mirror to board is on: a display shows these edits (the IDE's Testing state). */
  isMirroring: () => boolean;
  /**
   * The display the editor previews and checks the page as (`previewBoard`):
   * the page's own display for the Creator IDE, not the sidebar's (UX-6-1).
   * `null` while no display fits the page.
   */
  getPreviewBoardId: () => string | null;
  /**
   * Put a hub draft's content in the editor (D4, "Draft restored"). It is
   * unsaved against the saved page: Save still sends the page's revision, so
   * the live page changes only then.
   */
  applyContent: (content: PageContent) => void;
  /** Drop every unsaved edit: the editor shows the saved page again (D4's Discard). */
  discardContent: () => void;
  /**
   * The leave guard's "Discard changes" on a page never saved (Y-3): drop the
   * text kept in this browser for a closed tab, and keep nothing after it.
   */
  discardLocalDraft: () => void;
  /** Ask to delete the page (D6: the Inspector's Page tab, not the header). */
  requestDelete: () => void;
  /**
   * Stage the Inspector Page tab's settings (UX-7-1): they are page content,
   * so they join the unsaved changes and Save writes them.
   */
  setPageSettings: (settings: { duration_seconds?: number; transition_strategy?: string | null }) => void;
  /** Preview and mirror on another display of the page's size (D3: Inspector › Shows on). */
  setPreviewBoard: (boardId: string) => void;
  /** The lines shown as problem cards above the Console (Y-8), so it doesn't list them twice. */
  getCardedLines?: () => CardedLines;
}

interface PageSnapshot {
  name: string;
  deviceType: DeviceType;
  templateLines: string[];
  lineAlignments: LineAlignment[];
  lineWrapEnabled: boolean[];
}

/**
 * Pre-stroke alignment/wrap for the rows a paint stroke touched. Committing
 * a stroke forces those rows to left/no-wrap; since that metadata lives in
 * React state (outside ProseMirror history), undoing the stroke needs this
 * capture to restore it — see handleDrawHistoryEvent.
 */
interface StrokeMetaSnapshot {
  rows: number[];
  alignments: LineAlignment[];
  wraps: boolean[];
  /**
   * Import from board… (DD-W167) replaced every row: undo puts `before` back,
   * redo `after`, whole arrays (the row count can change), instead of the
   * stroke's forced left/no-wrap rows.
   */
  replace?: { before: RowMeta; after: RowMeta };
}

interface RowMeta {
  /** The rows as the host held them: the editor's history restores the same doc, spelled its own way ({{blue}}). */
  lines: string[];
  alignments: LineAlignment[];
  wraps: boolean[];
}

const UNDO_STACK_LIMIT = 5;

/** Charset issues listed one by one; the rest are counted. */
const MAX_CHARSET_ISSUES_SHOWN = 5;

// 1..MAX_NOTES_PER_AXIS choices for the note-array W×H selectors.
const NOTE_AXIS_OPTIONS = Array.from({ length: MAX_NOTES_PER_AXIS }, (_, i) => i + 1);

const EDITOR_MODE_KEY = "fiestaboard_editor_mode";

/**
 * The Template card header width that holds Template, Rich | Plain, Names |
 * Values and `Ln 14, Col 69` (F7-3: the line count is in the card's last row).
 */
const CHIPS_HEADER_MIN = 400;

function getStoredEditorMode(): "rich" | "plain" {
  if (typeof window === "undefined") return "rich";
  try {
    const stored = localStorage.getItem(EDITOR_MODE_KEY);
    if (stored === "rich" || stored === "plain") return stored;
  } catch {}
  return "rich";
}

/**
 * Sentinel used as the radio-group value for "no per-page override". The menu
 * needs a non-empty string; the saved value is `null`.
 */
const TRANSITION_INHERIT = "__inherit__";

/**
 * Built-in transition strategies, paired with their key under the shared
 * `transitionSettings.strategies.*` namespace so the per-page picker and the
 * global settings card always read the same labels.
 */
const BUILT_IN_TRANSITIONS: { value: string; labelKey: string }[] = [
  { value: "column", labelKey: "column" },
  { value: "reverse-column", labelKey: "reverseColumn" },
  { value: "edges-to-center", labelKey: "edgesToCenter" },
  { value: "row", labelKey: "row" },
  { value: "diagonal", labelKey: "diagonal" },
  { value: "random", labelKey: "random" },
];

const PLUGIN_STRATEGY_PREFIX = "plugin:";

/**
 * The geometry fields a page save carries beyond device_type: notes for a
 * note array, the character grid for a panel (required — the API refuses a
 * panel page without it), nothing for a flagship or Note.
 */
function geometryFields(
  deviceType: DeviceType,
  notesWide: number,
  notesTall: number,
  panelGrid: GridSize | null,
): Pick<PageCreate, "notes_wide" | "notes_tall" | "grid_rows" | "grid_cols"> {
  if (deviceType === "note_array") return { notes_wide: notesWide, notes_tall: notesTall };
  if (deviceType === "panel" && panelGrid) return { grid_rows: panelGrid.rows, grid_cols: panelGrid.cols };
  return {};
}

/** A new page with nothing in it: no name of its own, no text, no canvases (FABLE-2684 M1). */
function isBlankNewPage(
  name: string | undefined,
  lines: readonly string[],
  canvases: readonly unknown[],
  untitled: string,
) {
  const unnamed = !name?.trim() || name === untitled;
  return unnamed && lines.every((line) => !line.trim()) && canvases.length === 0;
}

interface DraftData {
  name: string;
  templateLines: string[];
  lineAlignments: LineAlignment[];
  lineWrapEnabled?: boolean[]; // Optional for backward compatibility
  canvases?: Canvas[];
  timestamp: number;
}

/** How long a line the hub calls too long waits for the render's measure (as the Console's first count, #2691). */
const OVERFLOW_MEASURE_WAIT_MS = 3000;

export const PageBuilder = forwardRef<PageBuilderHandle, PageBuilderProps>(function PageBuilder(
  {
    pageId: initialPageId,
    deviceType: deviceTypeProp,
    targetBoardId: targetBoardIdProp,
    pageDisplayIds,
    skipDraft = false,
    onClose,
    onSave,
    onCreated,
    embedded = false,
    draftState,
    workspaceSlots,
    explorerOpen = false,
    onDeviceTypeChange,
    onDirtyChange,
  },
  ref,
) {
  const [createdPageId, setCreatedPageId] = useState<string>();
  const pageId = initialPageId ?? createdPageId;
  const [toolbarContainer, setToolbarContainer] = useState<Element | null>(null);
  // The sticky header + toolbar's height: the preview pane and the Explorer
  // stick just under it. Read before the first paint, then observed.
  const [chromeElement, setChromeElement] = useState<HTMLElement | null>(null);
  const [chromeHeight, setChromeHeight] = useState(0);
  useLayoutEffect(() => {
    if (!chromeElement) return;
    setChromeHeight(Math.round(chromeElement.offsetHeight));
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setChromeHeight(Math.round(chromeElement.offsetHeight)));
    observer.observe(chromeElement);
    return () => observer.disconnect();
  }, [chromeElement]);
  // The sticky preview travels as far down as the template card reaches (BB-E-7).
  // Measured on the card alone, so the formula workbench opening under the
  // card never stretches the preview column (UX-8-3). A CSS variable: no render.
  // On a pixel board's Canvases surface the card is hidden and the canvas form
  // is what scrolls: the preview travels as far as it, so it stays beside the
  // form (LED walk 1 · L1-3, Figma 496:81282).
  const [workspaceElement, setWorkspaceElement] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const column = workspaceElement?.querySelector<HTMLElement>('[data-slot="page-editor-template-column"]');
    if (!workspaceElement || !column || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const shown = (el: HTMLElement | null) => (el && el.getClientRects().length > 0 ? el : null);
      const card =
        shown(column.querySelector<HTMLElement>('[data-slot="page-editor-template-card"]')) ??
        shown(column.querySelector<HTMLElement>('[data-slot="page-editor-canvases-panel"]'));
      const reach = card ? card.getBoundingClientRect().bottom - column.getBoundingClientRect().top : 0;
      workspaceElement.style.setProperty("--template-card-reach", `${Math.max(0, Math.round(reach))}px`);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(column);
    return () => observer.disconnect();
  }, [workspaceElement]);
  // W-9 (UX-3-1): side by side, the template card is at least as tall as the
  // preview card, so the two columns read as one workspace and the card's quiet
  // area takes the clicks under the rows. A CSS variable: no render.
  useLayoutEffect(() => {
    const preview = workspaceElement?.querySelector<HTMLElement>("#page-editor-preview");
    if (!workspaceElement || !preview || typeof ResizeObserver === "undefined") return;
    // The card's bottom meets the preview's, even where the card starts lower (900: FABLE-2677).
    const update = () => {
      const card = workspaceElement.querySelector<HTMLElement>('[data-slot="page-editor-template-card"]');
      const previewBox = preview.getBoundingClientRect();
      const reach = card ? previewBox.bottom - card.getBoundingClientRect().top : previewBox.height;
      workspaceElement.style.setProperty("--preview-card-h", `${Math.max(0, Math.round(reach))}px`);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(preview);
    observer.observe(workspaceElement);
    return () => observer.disconnect();
  }, [workspaceElement]);
  const tTouch = useTranslations("editorTouch");
  const tToolbar = useTranslations("templateEditor");
  const tShortcuts = useTranslations("editorShortcuts");
  const dockedPreview = useMediaQuery("(max-width: 1023px)");
  // 768 px and up: template | preview side by side (UX-4-5, 61:17544).
  const splitWorkspace = useMediaQuery("(min-width: 768px)");
  const sheetPickers = useMediaQuery("(max-width: 639px)");
  const useTouchToolbar = useMediaQuery("(max-width: 767px), (pointer: coarse)");
  // Under 390px Save is its icon, so the page name keeps two readable lines (BB-B-3).
  const narrowHeader = useMediaQuery("(max-width: 389px)");
  // Z-2: under 480 px Names | Values is a More row, not a header switch.
  const chipsInMore = useMediaQuery("(max-width: 479px)");
  // F6-6 (Figma 473:78197): one home per width for Live | Sample | Missing and
  // Names | Values. From 1280 each in its header; 480–1279 both in the preview's
  // View menu; under 480 the View group at the top of More.
  const switchesFromWidth = useMediaQuery("(min-width: 1280px)");
  // Names | Values: its header from 1280 when that header holds it; else View (480 up) or More.
  const chipsShow = useChipsShow();
  // D8 (DD-W157): one breakpoint. From 1280 every header button is labelled;
  // at 1024–1279 Save / Save draft and Export are icon + tooltip, "‹ Pages" is
  // the chevron and an open Explorer overlays the template. The primary keeps
  // its full label at every width; no label ever changes with the width.
  const wideEditor = useMediaQuery("(min-width: 1280px)");
  // ≥ 1280 an open Explorer is the workspace's first column (184:159319); closed, or
  // below 1280 (an overlay, D8), it takes none.
  const explorerColumn = explorerOpen && wideEditor;
  const compactHeader = !dockedPreview && !wideEditor;
  // Save / Save draft is its icon at 1024–1279 and under 390 px (BB-B-3).
  const saveIconOnly = compactHeader || narrowHeader;
  // DD-W166: a phone's live-page header keeps the primary alone; autosave writes
  // the draft, and "Save draft now" (the early flush) is a row in the dock's More.
  const phoneDraftInMore = sheetPickers && !!draftState?.saveDraft;
  const editorContentRef = useRef<HTMLDivElement>(null);
  const dockPreviewRef = useRef<HTMLElement>(null);
  const viewportBottom = useEditorViewportDock(dockedPreview && useTouchToolbar, editorContentRef, dockPreviewRef);
  const [previewMode, setPreviewMode] = useState<BoardPreviewMode>(() => readStoredBoardPreviewMode() ?? "fit");
  const changePreviewMode = (mode: BoardPreviewMode) => {
    setPreviewMode(mode);
    writeStoredBoardPreviewMode(mode);
  };
  const [showPageId, setShowPageId] = useState<string | null>(null);
  // Report a created page once, so its route can show its own URL (BB-B-9).
  const reportedCreatedRef = useRef(false);
  useEffect(() => {
    if (!createdPageId || initialPageId || reportedCreatedRef.current) return;
    reportedCreatedRef.current = true;
    onCreated?.(createdPageId);
  }, [createdPageId, initialPageId, onCreated]);
  const requestShowNowRef = useRef<(savedId?: string) => void>(() => {});
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const t = useTranslations("pageBuilder");
  const tPlain = useTranslations("plainTextEditor");
  const tHeader = useTranslations("editorHeader");
  const tPhone = useTranslations("editorHeaderPhone");
  const tIde = useTranslations("creatorIde");
  const tView = useTranslations("previewView");
  const tBoard = useTranslations("boardDisplay");
  const locale = useLocale();
  // UX-8-1 (306:28127): a new page is called "Untitled page", a real name, so
  // its first Save never waits on the title.
  const untitledName = tHeader("untitledPage");
  const tCommon = useTranslations("common");
  const tNav = useTranslations("navigation");
  const tCanvas = useTranslations("canvasEditor");
  const tLed = useTranslations("ledEditor");
  const tStage = useTranslations("canvasStage");
  const tShapes = useTranslations("canvasShapes");
  const tDisplaySettings = useTranslations("displaySettings");
  const tPanels = useTranslations("fiestaPanels");
  // Shared with the global transition settings card so both surfaces label the
  // built-in strategies identically.
  const tTransitions = useTranslations("transitionSettings");
  const queryClient = useQueryClient();

  // Fetch board settings for display type
  const { data: boardSettings } = useBoardSettings();
  const { data: status } = useStatus();
  const { currentBoardId, currentBoard } = useCurrentBoard();

  // Device type: from prop (new pages), the requested or sidebar board (a new
  // page that asked for no device — see below), or the existing page (editing)
  const [deviceType, setDeviceType] = useState<DeviceType>(deviceTypeProp ?? "flagship");
  // Note-array grid dimensions. Only meaningful when deviceType === "note_array";
  // flagship/note always stay 1×1 so they resolve to their fixed device sizes.
  // Sourced from the existing page (editing), the configured note_array board
  // (new page), or an AI sync — see the effects below.
  const [notesWide, setNotesWide] = useState(1);
  const [notesTall, setNotesTall] = useState(1);
  // Character grid of a "panel" page (a FiestaPanel, fit per character — any
  // rows × cols, not a multiple of a Note). Only meaningful when
  // deviceType === "panel"; sourced from the existing page, the chosen panel,
  // or the configured panel board (new page).
  const [gridRows, setGridRows] = useState<number | null>(null);
  const [gridCols, setGridCols] = useState<number | null>(null);
  // Set when the user picks a FiestaPanel by name in the size picker: the
  // panel's grid is the explicit choice, so the board-seeding effect below
  // must not overwrite it with the selected board's shape. Cleared again when
  // a generic device is chosen, so the seed is back in charge.
  const [panelSizedGrid, setPanelSizedGrid] = useState(false);
  // Every display a page can be sized to by name: FiestaPanels, then any other
  // board with a custom grid (an output plugin's LED matrix, ...).
  const panelTargets = useDisplayTargets();
  const fiestaPanelTargets = useMemo(() => panelTargets.filter((p) => p.kind !== "display"), [panelTargets]);
  const otherDisplayTargets = useMemo(() => panelTargets.filter((p) => p.kind === "display"), [panelTargets]);
  // The board the page is being authored for, when that is known: the display
  // picked by name in the size picker, or — for a new page — the display
  // requested by the Pages filter or selected in the sidebar. Not stored on the page (the grid is the whole
  // relationship); it only decides which of several same-shaped boards the
  // editor previews and checks against, and which name the picker shows.
  const [targetBoardId, setTargetBoardId] = useState<string | null>(null);

  // A NEW page that asked for no particular device (`/pages/new`) starts on
  // the explicitly requested display, else the sidebar's selection — with one display,
  // that display: its device type and its exact geometry (an LED matrix's
  // custom grid included), so it previews and checks as that board from the
  // first keystroke. Taken once; the user can still retarget, and an
  // existing page keeps its own shape. Adjusted during render rather than in
  // an effect so the editor never paints a flagship first (issue #1568).
  const [adoptedCurrentBoard, setAdoptedCurrentBoard] = useState(false);
  const initialTargetBoard = targetBoardIdProp
    ? (boardSettings?.boards?.find((board) => board.id === targetBoardIdProp) ??
      (boardSettings ? currentBoard : undefined))
    : currentBoard;
  const adoptingBoard = !pageId && !deviceTypeProp && !adoptedCurrentBoard ? initialTargetBoard : undefined;
  if (adoptingBoard) {
    setAdoptedCurrentBoard(true);
    setDeviceType(adoptingBoard.device_type);
    if (adoptingBoard.device_type === "note_array") {
      setNotesWide(adoptingBoard.notes_wide ?? 1);
      setNotesTall(adoptingBoard.notes_tall ?? 1);
    } else if (adoptingBoard.device_type === "panel" && adoptingBoard.grid_rows && adoptingBoard.grid_cols) {
      setGridRows(adoptingBoard.grid_rows);
      setGridCols(adoptingBoard.grid_cols);
    }
    setTargetBoardId(adoptingBoard.id);
    // The board's own shape is the choice: the generic seeding below must not
    // replace it with another board's.
    setPanelSizedGrid(true);
  }
  // Before paint, so the Explorer column never draws the wrong kind's state first.
  useLayoutEffect(() => {
    onDeviceTypeChange?.(deviceType);
  }, [deviceType, onDeviceTypeChange]);
  const dims = resolveDimensions(deviceType, notesWide, notesTall, gridRows, gridCols);
  const numLines = dims.rows;
  // The grid a panel render/save needs (the API refuses a panel without one).
  const panelGrid = useMemo<GridSize | null>(
    () => (deviceType === "panel" && gridRows && gridCols ? { rows: gridRows, cols: gridCols } : null),
    [deviceType, gridRows, gridCols],
  );
  // Latest numLines for effects that need it without becoming reactive to it
  // (the load-draft effect below intentionally excludes notesWide/notesTall
  // changes so resizing a note-array grid doesn't reset in-progress edits).
  const numLinesRef = useRef(numLines);
  numLinesRef.current = numLines;

  // Preview board color - defaults to the user's configured board color
  const defaultBoardColor = getEffectiveBoardColor(boardSettings);
  const [previewBoardColor, setPreviewBoardColor] = useState<"black" | "white" | null>(null);
  const effectiveBoardColor = previewBoardColor ?? defaultBoardColor;

  // Which glyph code 62 draws in this preview (issue #1657). A page belongs to
  // a device shape rather than to one board, so this reads the same first board
  // `defaultBoardColor` does; a Note-shaped page always draws the heart.
  const effectiveCode62Glyph = resolveCode62Glyph(deviceType, getEffectiveCode62Glyph(boardSettings));

  // Helper to create arrays of the correct length
  const emptyLines = () => Array.from({ length: numLines }, () => "");
  const defaultAlignments = () => Array.from({ length: numLines }, () => "left" as LineAlignment);
  const defaultWraps = () => Array.from({ length: numLines }, () => false);

  // Form state (immediate - for UI responsiveness)
  const [name, setName] = useState(() => (initialPageId ? "" : untitledName));
  const [templateLines, setTemplateLines] = useState<string[]>(emptyLines());
  const [templateInputStarted, setTemplateInputStarted] = useState(false);
  const [lineAlignments, setLineAlignments] = useState<LineAlignment[]>(defaultAlignments());
  const [lineWrapEnabled, setLineWrapEnabled] = useState<boolean[]>(defaultWraps());
  const [preview, setPreview] = useState<string | null>(null);
  const [lastPreview, setLastPreview] = useState<string | null>(null); // Track last preview for smooth transitions
  const [isTransitioning, setIsTransitioning] = useState(false); // Track if we're transitioning between previews
  const [_pendingPreview, setPendingPreview] = useState<string | null>(null); // Preview waiting to be shown after transition
  const [draftRestored, setDraftRestored] = useState(false);
  const [hasRestoredDraft, setHasRestoredDraft] = useState(false);
  // Settings can arrive after the initial six-row form has mounted. Seed its
  // untouched blank document together with the adopted geometry; user content
  // and restored drafts retain their own rows, including overflow.
  if (
    adoptingBoard &&
    !hasRestoredDraft &&
    !templateInputStarted &&
    templateLines.every((line) => line === "") &&
    lineAlignments.every((alignment) => alignment === "left") &&
    lineWrapEnabled.every((wrap) => !wrap)
  ) {
    const rows = resolveDimensions(
      adoptingBoard.device_type,
      adoptingBoard.notes_wide ?? 1,
      adoptingBoard.notes_tall ?? 1,
      adoptingBoard.grid_rows,
      adoptingBoard.grid_cols,
    ).rows;
    setTemplateLines(Array.from({ length: rows }, () => ""));
    setLineAlignments(Array.from({ length: rows }, () => "left"));
    setLineWrapEnabled(Array.from({ length: rows }, () => false));
  }
  const [editorMode, setEditorMode] = useState<"rich" | "plain">(getStoredEditorMode);
  const [editingSurface, setEditingSurface] = useState<"text" | "canvases">("text");
  // The canvas stage (canvas stage A1): which canvas is active / selected, its
  // tool, a pending Match the canvas size, and the phone's interim editor sheet (R2).
  const [stage, setStage] = useState<StageState>({ activeId: null, selected: false, activated: true });
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const [stageTool, setStageTool] = useState<StageTool>("select");
  // Canvas stage C: the brush's colour and size, and the colours used this session (the swatches).
  // The brush starts in the board's red, the first swatch (FABLE-2712 nit 7).
  const [paint, setPaint] = useState<PaintSettings>({ color: BOARD_SWATCHES[0], size: 1 });
  const [paintRecent, setPaintRecent] = useState<string[]>([]);
  const changePaint = (change: PaintChange) => {
    setPaint((current) => ({ ...current, ...change }));
    const color = change.color;
    if (color) setPaintRecent((recent) => [color, ...recent.filter((c) => c !== color)].slice(0, 8));
  };
  const paintSwatches = [...paintRecent, ...BOARD_SWATCHES.filter((c) => !paintRecent.includes(c))].slice(0, 8);
  const [matchPendingId, setMatchPendingId] = useState<string | null>(null);
  const [interimSheet, setInterimSheet] = useState<InterimSheet | null>(null);
  // The bar item that opened the interim sheet: focus goes back to it.
  const interimOpener = useRef<string | null>(null);
  // One history for every canvases change, whatever made it (R1).
  const canvasHistory = useCanvasesHistory();
  // The desktop stage's height follows the window's (3.11).
  const [windowHeight, setWindowHeight] = useState(() => (typeof window === "undefined" ? 900 : window.innerHeight));
  useEffect(() => {
    const onResize = () => setWindowHeight(window.innerHeight);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Per-page transition override. `null` means "inherit the display's transition"
  // — the backend clears a stored override only when it is sent an explicit
  // null, so this always goes out on the wire (see the save mutation).
  const [transitionStrategy, setTransitionStrategy] = useState<string | null>(null);

  // Pixel canvases (design PIXEL_CANVAS.md §5): stored beside the template,
  // edited only for an LED pixel board, previewed by the server's render
  // (`layers` + `canvas_issues` for the preview board, or its refusal).
  const [canvases, setCanvases] = useState<Canvas[]>([]);
  const canvasesPanelRef = useRef<CanvasesPanelHandle>(null);
  // The preview's 100 ms swap (old render → new), cleared on unmount.
  const previewSwapRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (previewSwapRef.current !== null) clearTimeout(previewSwapRef.current);
    },
    [],
  );
  // L8-3: the canvas a click in Text selected in place (outlined on the template).
  const [textCanvasId, setTextCanvasId] = useState<string | null>(null);
  const [debouncedCanvases, setDebouncedCanvases] = useState<Canvas[]>([]);
  const [previewLayers, setPreviewLayers] = useState<CanvasLayerJson[] | null>(null);
  const [canvasIssues, setCanvasIssues] = useState<CanvasIssue[]>([]);
  // Canvas stage A2: the hub's geometry for the canvases (its boxes, values now), from
  // the preview render. Each request carries a sequence number; an answer older than
  // the newest request sent is dropped. `canvases` is what that request drew, so the
  // stage knows the boxes are current while nothing has changed since.
  const geometrySeq = useRef(0);
  const geometrySent = useRef<{ seq: number; canvases: Canvas[] } | null>(null);
  const [canvasGeometry, setCanvasGeometry] = useState<{
    byId: Readonly<Record<string, CanvasGeometry>>;
    canvases: Canvas[];
  } | null>(null);
  const [boundPrompt, setBoundPrompt] = useState<BoundPrompt | null>(null);
  const [editTextSignal, setEditTextSignal] = useState(0);
  // Canvas stage B: the text being typed (placed by the Text tool, or a double-click on a
  // text). Placing it and typing up to the commit is one undo step (its key); a text placed
  // and committed empty is taken away with its step. The picker can open straight after
  // placing (the Variable quick start).
  const [textEdit, setTextEdit] = useState<{
    canvasId: string;
    index: number;
    key: string;
    placed: boolean;
  } | null>(null);
  const textEditRef = useRef(textEdit);
  const textSeq = useRef(0);
  const [textPickerSignal, setTextPickerSignal] = useState(0);
  const pickerOnPlace = useRef(false);
  // Phone (B): the three-item Shapes row, and the variable list that takes the keyboard's place.
  const [shapesRow, setShapesRow] = useState(false);
  const [textVariables, setTextVariables] = useState<"none" | "list" | "search">("none");
  const phoneTextRef = useRef<HTMLInputElement>(null);
  // A click being swallowed (FABLE-2711 must-fix 1): its listeners go with the editor.
  const swallowDone = useRef<(() => void) | null>(null);
  useEffect(() => () => swallowDone.current?.(), []);
  // The selection leaving the text being typed (a chip, a Layers row, another shape) ends its typing.
  const commitTextEditRef = useRef<((focus: "stage" | "none") => void) | null>(null);
  useEffect(() => {
    const session = textEditRef.current;
    if (!session) return;
    if (stage.activeId !== session.canvasId || stage.shapeIndex !== session.index) commitTextEditRef.current?.("none");
  }, [stage.activeId, stage.shapeIndex]);
  // Read when a text starts: the Variable quick start wants the list, not the keyboard (FABLE-2711 must-fix 7).
  const textVariablesRef = useRef(textVariables);
  textVariablesRef.current = textVariables;
  // The phone's input row takes focus as soon as a text starts (the keyboard comes up, 4.13).
  const textEditKey = textEdit?.key;
  useEffect(() => {
    if (!textEditKey || !useTouchToolbar || textVariablesRef.current !== "none") return;
    const frame = requestAnimationFrame(() => phoneTextRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [textEditKey, useTouchToolbar]);
  // Phone (A2): the Layers sheet, and the inspector's More (every field, at the 40% cap).
  const [layersSheet, setLayersSheet] = useState(false);
  const [inspectorExpanded, setInspectorExpanded] = useState(false);
  // A newly selected shape opens in the peek, unless its Text field was asked for.
  const keepInspectorExpanded = useRef(false);
  const [canvasError, setCanvasError] = useState<string | null>(null);

  // Pencil draw-mode state — see handleStrokeCommit / drawPreviewMessage
  // below for how a painted stroke flows back into templateLines.
  const [drawMode, setDrawMode] = useState(false);
  const [drawBrush, setDrawBrush] = useState<DrawBrush>({ kind: "color", color: "red" });

  const [strokePreviewCells, setStrokePreviewCells] = useState<StrokeCell[]>([]);

  /**
   * The size picker offers two kinds of choice: a generic device type, and a
   * display by name — a FiestaPanel (``panel:<id>``) or any other board with a
   * custom grid, such as an output plugin's LED matrix (``display:<board id>``).
   * Either resolves to a ``panel`` page plus that display's character grid
   * (``grid_rows`` × ``grid_cols``) — nothing is stored on the page to say
   * which display it was made for. The grid is the whole relationship. (A
   * legacy panel whose board is still a Note-block array resolves to a
   * note_array page of its grid, as before.)
   */
  const handleSizeChange = useCallback(
    (value: string) => {
      const panel = panelTargets.find((p) => targetValue(p) === value);
      if (panel) {
        setTargetBoardId(panel.boardId ?? null);
        if (panel.deviceType === "panel") {
          setDeviceType("panel");
          setGridRows(panel.rows);
          setGridCols(panel.cols);
        } else {
          setDeviceType("note_array");
          setNotesWide(panel.notesWide);
          setNotesTall(panel.notesTall);
        }
        setPanelSizedGrid(true);
      } else {
        setDeviceType(value as DeviceType);
        setTargetBoardId(null);
        setPanelSizedGrid(false);
      }
      setDrawMode(false);
    },
    [panelTargets],
  );

  /**
   * What the size picker's trigger shows, and which row is highlighted when it
   * reopens. Derived from the geometry rather than held as its own state: a
   * panel choice resolves to a device type + a grid, so a picker controlled by
   * ``deviceType`` alone would forget which panel had been chosen. Naming the
   * panel whose board this grid matches is also simply truer — that IS the
   * page's shape. A panel page no panel matches any more (its TV was resized
   * or the panel deleted) shows as the bare "panel" option at its own grid.
   * Of several displays with the same grid, the one the page is being
   * authored for wins, then one that shows it (UX-6-1), then the board
   * selected in the sidebar.
   */
  const sizeSelectValue = useMemo(() => {
    const fits = panelsFittingGrid(panelTargets, deviceType, notesWide, notesTall, gridRows, gridCols);
    const preferred = [targetBoardId, ...(pageDisplayIds ?? []), currentBoardId].filter(Boolean);
    const fit = preferred.map((id) => fits.find((p) => p.boardId === id)).find(Boolean) ?? fits[0];
    return fit ? targetValue(fit) : deviceType;
  }, [
    panelTargets,
    deviceType,
    notesWide,
    notesTall,
    gridRows,
    gridCols,
    targetBoardId,
    pageDisplayIds,
    currentBoardId,
  ]);
  const tipTapRef = useRef<TipTapTemplateEditorHandle>(null);
  const plainTextRef = useRef<PlainTextEditorHandle>(null);
  const [plainHistory, setPlainHistory] = useState({ canUndo: false, canRedo: false });
  const [plainSelection, setPlainSelection] = useState(false);
  const richTemplateContainerRef = useRef<HTMLDivElement>(null);
  const plainTemplateContainerRef = useRef<HTMLDivElement>(null);
  // Metadata history keyed to stroke boundaries: done/undone mirror the
  // editor's stroke undo/redo stacks (reported via onDrawHistoryEvent).
  const strokeMetaHistoryRef = useRef<{ done: StrokeMetaSnapshot[]; undone: StrokeMetaSnapshot[] }>({
    done: [],
    undone: [],
  });

  // Snapshot of the page state as loaded from the server, used to detect unsaved changes.
  const [savedSnapshot, setSavedSnapshot] = useState<{
    name: string;
    deviceType: DeviceType;
    geometry: string;
    templateLines: string[];
    lineAlignments: LineAlignment[];
    lineWrapEnabled: boolean[];
    transitionStrategy: string | null;
    /** UX-7-1: the Page tab's duration is page content, saved by Save like the rest. */
    durationSeconds: number;
    canvases: Canvas[];
  } | null>(null);

  // Export dialog
  const [exportOpen, setExportOpen] = useState(false);
  const [exportShareString, setExportShareString] = useState("");

  // Snapshot stack so the AI chat panel can offer a one-click Undo
  // after the model applies a change. Bounded to keep the editor
  // memory footprint small even on long sessions.
  const undoStackRef = useRef<PageSnapshot[]>([]);
  const [undoVersion, setUndoVersion] = useState(0);

  // When the AI applies a tool call we bypass the human-typing debounce
  // on the preview render so the board updates immediately. The
  // preview effect checks this ref and resets it after one run.
  const skipNextPreviewDebounceRef = useRef(false);

  // Refs that mirror the editor form state so imperative handlers
  // (called from the AI chat panel) can read it synchronously without
  // closure staleness across React renders.
  const nameRef = useRef(name);
  // Bind edits to the generation that seeded this draft. A background query
  // refetch must not silently authorize overwriting another editor's save.
  const seededRevisionRef = useRef<string | null | undefined>(undefined);
  const seededProtocolsRef = useRef<Pick<Page, "edit_protocol" | "document_protocol">>({});
  const templateLinesRef = useRef(templateLines);
  const lineAlignmentsRef = useRef(lineAlignments);
  const lineWrapEnabledRef = useRef(lineWrapEnabled);
  const deviceTypeRef = useRef(deviceType);
  const notesWideRef = useRef(notesWide);
  const notesTallRef = useRef(notesTall);
  const panelGridRef = useRef(panelGrid);
  // The Inspector's Page duration (UX-7-1): staged like any edit, saved by Save.
  const [durationSeconds, setDurationSeconds] = useState(300);
  const durationRef = useRef(durationSeconds);
  const applyDuration = useCallback((seconds: number) => {
    durationRef.current = seconds;
    setDurationSeconds(seconds);
  }, []);
  const draftDisplayRef = useRef({ canvases, transitionStrategy, targetBoardId });
  useEffect(() => {
    draftDisplayRef.current = { canvases, transitionStrategy, targetBoardId };
  }, [canvases, transitionStrategy, targetBoardId]);
  useEffect(() => {
    nameRef.current = name;
  }, [name]);
  useEffect(() => {
    templateLinesRef.current = templateLines;
  }, [templateLines]);
  useEffect(() => {
    lineAlignmentsRef.current = lineAlignments;
  }, [lineAlignments]);
  useEffect(() => {
    lineWrapEnabledRef.current = lineWrapEnabled;
  }, [lineWrapEnabled]);
  useEffect(() => {
    deviceTypeRef.current = deviceType;
  }, [deviceType]);
  useEffect(() => {
    notesWideRef.current = notesWide;
  }, [notesWide]);
  useEffect(() => {
    notesTallRef.current = notesTall;
  }, [notesTall]);
  useEffect(() => {
    panelGridRef.current = panelGrid;
  }, [panelGrid]);

  const pushUndoSnapshot = useCallback(() => {
    const snap: PageSnapshot = {
      name: nameRef.current,
      deviceType: deviceTypeRef.current,
      templateLines: templateLinesRef.current.slice(),
      lineAlignments: lineAlignmentsRef.current.slice(),
      lineWrapEnabled: lineWrapEnabledRef.current.slice(),
    };
    undoStackRef.current = [snap, ...undoStackRef.current].slice(0, UNDO_STACK_LIMIT);
    setUndoVersion((v) => v + 1);
  }, []);

  const applySnapshot = useCallback((snap: PageSnapshot) => {
    if (snap.deviceType !== deviceTypeRef.current) {
      setDeviceType(snap.deviceType);
    }
    setName(snap.name);
    setTemplateLines(snap.templateLines);
    setLineAlignments(snap.lineAlignments);
    setLineWrapEnabled(snap.lineWrapEnabled);
    setDebouncedTemplateLines(snap.templateLines);
    setDebouncedLineAlignments(snap.lineAlignments);
    setDebouncedLineWrapEnabled(snap.lineWrapEnabled);
  }, []);

  /**
   * Apply one editor-local edit to the draft. The AI chat no longer drives
   * this directly (its tools write through the server); it stays as the
   * editor bridge's apply path until the staged-typing work replaces it.
   */
  const applyToolCall = useCallback(
    (call: EditorToolCall) => {
      // Only the two editor-local ops are applied here; anything else must
      // never fall through to the apply_patch branch below, which would
      // read `.changes` off the wrong args shape.
      if (call.op !== "replace_page" && call.op !== "apply_patch") {
        return;
      }
      pushUndoSnapshot();
      // Skip the 200ms preview debounce for the next render — the user
      // expects an AI mutation to show on the board immediately, not
      // after a typing-debounce window.
      skipNextPreviewDebounceRef.current = true;
      if (call.op === "replace_page") {
        const { name: newName, template, line_metadata } = call.args;
        setName(newName);
        const lines = template;
        const alignments = lines.map((_, i) => (line_metadata[i]?.alignment as LineAlignment) ?? "left");
        const wraps = lines.map((_, i) => Boolean(line_metadata[i]?.wrap));
        setTemplateLines(lines);
        setLineAlignments(alignments);
        setLineWrapEnabled(wraps);
        setDebouncedTemplateLines(lines);
        setDebouncedLineAlignments(alignments);
        setDebouncedLineWrapEnabled(wraps);
        toast.success("AI replaced the page");
        return;
      }
      // apply_patch
      const lines = templateLinesRef.current.slice();
      const alignments = lineAlignmentsRef.current.slice();
      const wraps = lineWrapEnabledRef.current.slice();
      for (const change of call.args.changes) {
        applyLineOpInPlace(change, lines, alignments, wraps);
      }
      setTemplateLines(lines);
      setLineAlignments(alignments);
      setLineWrapEnabled(wraps);
      setDebouncedTemplateLines(lines);
      setDebouncedLineAlignments(alignments);
      setDebouncedLineWrapEnabled(wraps);
      if (call.args.rename) {
        setName(call.args.rename);
      }
      toast.success(`AI applied ${call.args.changes.length} change${call.args.changes.length === 1 ? "" : "s"}`);
    },
    [pushUndoSnapshot],
  );

  const handleUndoAi = useCallback(() => {
    const [head, ...rest] = undoStackRef.current;
    if (!head) return;
    undoStackRef.current = rest;
    applySnapshot(head);
    setUndoVersion((v) => v + 1);
    toast.info("Undid last AI change");
  }, [applySnapshot]);

  const getCurrentPageSnapshot = useCallback((): CurrentPageSnapshot | undefined => {
    const lines = templateLinesRef.current;
    const draft = draftDisplayRef.current;
    if (!nameRef.current && !lines.some((l) => l) && !draft.canvases.length) return undefined;
    return {
      // The id tells the assistant whether update_page can target this
      // page; an unsaved draft has none and is created instead.
      ...(pageId ? { id: pageId, revision: seededRevisionRef.current, ...seededProtocolsRef.current } : {}),
      name: nameRef.current,
      device_type: deviceTypeRef.current,
      ...geometryFields(deviceTypeRef.current, notesWideRef.current, notesTallRef.current, panelGridRef.current),
      ...(draft.targetBoardId ? { board_id: draft.targetBoardId } : {}),
      canvases: structuredClone(draft.canvases),
      duration_seconds: durationRef.current,
      transition_strategy: draft.transitionStrategy,
      template: [...lines],
      line_metadata: lines.map((_, i) => ({
        alignment: (lineAlignmentsRef.current[i] ?? "left") as LineMetadata["alignment"],
        wrap: lineWrapEnabledRef.current[i] ?? false,
      })),
    };
  }, [pageId]);

  const takeSnapshot = useCallback(
    (): PageSnapshot => ({
      name: nameRef.current,
      deviceType: deviceTypeRef.current,
      templateLines: [...templateLinesRef.current],
      lineAlignments: [...lineAlignmentsRef.current],
      lineWrapEnabled: [...lineWrapEnabledRef.current],
    }),
    [],
  );

  const revealText = useCallback(() => setEditingSurface("text"), []);

  const beginStaging = useCallback(() => {
    if (stagingSnapshotRef.current) return;
    stagingSnapshotRef.current = takeSnapshot();
    stagingDirtyRef.current = hasUnsavedChangesRef.current;
    setStagingActive(true);
  }, [takeSnapshot]);

  const stageName = useCallback((value: string) => {
    setName(value);
  }, []);

  const stageLine = useCallback((index: number, value: string) => {
    skipNextPreviewDebounceRef.current = true;
    setTemplateLines((prev) => {
      const next = [...prev];
      while (next.length <= index) next.push("");
      next[index] = value;
      return next;
    });
  }, []);

  const stageDeviceType = useCallback((value: string) => {
    setDeviceType(value as DeviceType);
    setDrawMode(false);
  }, []);

  const discardStaging = useCallback(() => {
    const snap = stagingSnapshotRef.current;
    const wasDirty = stagingDirtyRef.current;
    stagingSnapshotRef.current = null;
    stagingDirtyRef.current = null;
    setStagingActive(false);
    if (snap) {
      applySnapshot(snap);
      // create_page settles by discarding staging and navigating in one tick.
      // Restore the pre-staging guard synchronously, before React commits the
      // restored fields, while preserving a user's original dirty draft.
      hasUnsavedChangesRef.current = wasDirty ?? hasUnsavedChangesRef.current;
    }
    try {
      localStorage.removeItem(getDraftKey(pageId));
    } catch {
      /* storage may be unavailable */
    }
  }, [applySnapshot, pageId]);

  const reloadFromServer = useCallback(async () => {
    // A dirty editor never entered staging: the walkthrough only showed a
    // notice. Its successful server update must not replace this local draft.
    if (!stagingSnapshotRef.current && hasUnsavedChangesRef.current) return;
    stagingSnapshotRef.current = null;
    stagingDirtyRef.current = null;
    setStagingActive(false);
    if (!pageId) return;
    forceReseedRef.current = true;
    await queryClient.invalidateQueries({ queryKey: ["page", pageId] });
  }, [pageId, queryClient]);

  // The saved page, for discardContent (the query is declared further down).
  const savedPageRef = useRef<Page | undefined>(undefined);
  const applyContent = useCallback(
    (content: PageContent) => {
      const lines = content.template ?? [];
      const meta = content.line_metadata ?? [];
      applySnapshot({
        name: content.name,
        deviceType: content.device_type,
        templateLines: lines,
        lineAlignments: lines.map((_, index) => meta[index]?.alignment ?? "left"),
        lineWrapEnabled: lines.map((_, index) => meta[index]?.wrap ?? false),
      });
      setNotesWide(content.notes_wide ?? 1);
      setNotesTall(content.notes_tall ?? 1);
      setGridRows(content.grid_rows ?? null);
      setGridCols(content.grid_cols ?? null);
      if (content.transition_strategy !== undefined) setTransitionStrategy(content.transition_strategy ?? null);
      if (content.canvases !== undefined) {
        setCanvases(content.canvases ?? []);
        setDebouncedCanvases(content.canvases ?? []);
        // Another draft's canvases: this one's history doesn't apply to them (R1).
        canvasHistory.clear();
      }
      if (content.duration_seconds) applyDuration(content.duration_seconds);
    },
    [applySnapshot, applyDuration, canvasHistory.clear],
  );

  // Read by the Creator IDE (Testing state; the page's display); kept current where the state is declared.
  const ideMirroringRef = useRef(false);
  const previewBoardIdRef = useRef<string | null>(null);
  useImperativeHandle(
    ref,
    (): PageBuilderHandle => ({
      hasUnsavedChanges: () => hasUnsavedChangesRef.current,
      revealText,
      beginStaging,
      stageName,
      stageLine,
      stageDeviceType,
      discardStaging,
      reloadFromServer,
      applyContent,
      discardLocalDraft: () => {
        localDraftDiscardedRef.current = true;
        localDraftCurrentRef.current = false;
        try {
          localStorage.removeItem(getDraftKey(pageId));
        } catch {
          // Storage unavailable: there is nothing kept to drop.
        }
      },
      requestDelete: () => setDeleteOpen(true),
      setPageSettings: (settings) => {
        if (settings.duration_seconds !== undefined) applyDuration(settings.duration_seconds);
        if (settings.transition_strategy !== undefined) setTransitionStrategy(settings.transition_strategy);
      },
      setPreviewBoard: (boardId) => setChosenLiveBoardId(boardId),
      getCardedLines: () => cardedLinesRef.current,
      discardContent: () => {
        if (savedPageRef.current) applyContent(savedPageRef.current as unknown as PageContent);
      },
      getCurrentPage: getCurrentPageSnapshot,
      getPageId: () => pageId,
      getDeviceType: () => deviceTypeRef.current,
      applyToolCall,
      save: async () => {
        try {
          const { cleanedLines, metadata } = processLinesWithPrefixes(
            templateLinesRef.current,
            lineAlignmentsRef.current,
            lineWrapEnabledRef.current,
          );
          const noteArrayDims = geometryFields(
            deviceTypeRef.current,
            notesWideRef.current,
            notesTallRef.current,
            panelGridRef.current,
          );
          // The two endpoints no longer share a shape: PUT answers
          // { page, incompatible_references }, POST answers the bare page at
          // 201. Narrow to the saved page here so everything below reads one
          // thing.
          const saved: Page = pageId
            ? (
                await api.updatePage(pageId, {
                  expected_revision: seededRevisionRef.current,
                  name: nameRef.current,
                  device_type: deviceTypeRef.current,
                  template: cleanedLines,
                  line_metadata: metadata,
                  ...noteArrayDims,
                  canvases: draftDisplayRef.current.canvases.length ? draftDisplayRef.current.canvases : null,
                  transition_strategy: draftDisplayRef.current.transitionStrategy,
                  duration_seconds: durationRef.current,
                })
              ).page
            : await api.createPage({
                name: nameRef.current,
                type: "template" as PageType,
                device_type: deviceTypeRef.current,
                template: cleanedLines,
                line_metadata: metadata,
                ...noteArrayDims,
                canvases: draftDisplayRef.current.canvases,
                transition_strategy: draftDisplayRef.current.transitionStrategy,
                duration_seconds: durationRef.current,
              });
          seededRevisionRef.current = saved.revision;
          seededProtocolsRef.current = {
            edit_protocol: saved.edit_protocol,
            document_protocol: saved.document_protocol,
          };
          // Invalidate the pages list and this page's preview, but don't close.
          queryClient.invalidateQueries({ queryKey: queryKeys.pages, refetchType: "active" });
          queryClient.invalidateQueries({
            queryKey: queryKeys.pagePreview(saved.id),
            refetchType: "active",
          });
          return { id: saved.id };
        } catch {
          return null;
        }
      },
      undo: handleUndoAi,
      canUndo: () => undoStackRef.current.length > 0,
      isMirroring: () => ideMirroringRef.current,
      getPreviewBoardId: () => previewBoardIdRef.current,
    }),
    // undoVersion is intentionally a dep so the host re-reads canUndo()
    // when the stack changes (the function returned by canUndo always
    // sees the latest ref, but consumers may render gates off it).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      getCurrentPageSnapshot,
      applyToolCall,
      handleUndoAi,
      undoVersion,
      pageId,
      queryClient,
      revealText,
      beginStaging,
      stageName,
      stageLine,
      stageDeviceType,
      discardStaging,
      reloadFromServer,
      applyContent,
      applyDuration,
    ],
  );

  const handleEditorModeChange = useCallback((mode: "rich" | "plain") => {
    setEditorMode(mode);
    setDrawMode(false);
    try {
      localStorage.setItem(EDITOR_MODE_KEY, mode);
    } catch {}
  }, []);

  // Derive line count from templateLines — single source of truth avoids
  // desync when switching between Rich and Plain Text editors. Blank rows
  // after the last line with content are a smaller board's padding (BB-E-18).
  const lineCount = usedLineCount(templateLines);

  // Live output mode state
  const [liveOutputEnabled, setLiveOutputEnabled] = useState(false);
  useEffect(() => {
    ideMirroringRef.current = liveOutputEnabled;
  }, [liveOutputEnabled]);
  const [chosenLiveBoardId, setChosenLiveBoardId] = useState<string>("");
  // The board this page is previewed as: the live-output target, else the
  // retarget, else a display that shows it (UX-6-1), else the board in
  // context, when the page fits it; else any board it fits. Its
  // model draws the preview (an LED board as an LED matrix) and its
  // character set is what the render is checked against.
  const previewBoard = useMemo(
    () =>
      boardForShape(
        boardSettings?.boards,
        [chosenLiveBoardId, targetBoardId, ...(pageDisplayIds ?? []), currentBoardId],
        {
          device_type: deviceType,
          notes_wide: notesWide,
          notes_tall: notesTall,
          grid_rows: panelGrid?.rows ?? null,
          grid_cols: panelGrid?.cols ?? null,
        },
      ),
    [
      boardSettings?.boards,
      targetBoardId,
      chosenLiveBoardId,
      pageDisplayIds,
      currentBoardId,
      deviceType,
      notesWide,
      notesTall,
      panelGrid,
    ],
  );
  const previewBoardId = previewBoard?.id ?? null;
  useEffect(() => {
    previewBoardIdRef.current = previewBoardId;
  }, [previewBoardId]);
  // Follow the compatible preview until the user chooses a live target or
  // starts sending. Deriving this during render also handles late settings
  // and sidebar context without first selecting the primary board.
  const selectedBoardId = chosenLiveBoardId || previewBoardId || "";
  const liveTargetPaused = boardSettings?.boards?.find((board) => board.id === selectedBoardId)?.paused === true;
  const { data: targetDetail } = useBoardDetail(selectedBoardId || undefined);
  const baselineDisplay = targetDetail?.drawing?.source === "baseline";
  // The initial board-sized blank rows are padding. Once the user enters
  // text, authored blank lines are document content and must survive editing.
  const initialBlankTemplate = !templateInputStarted && !hasRestoredDraft && templateLines.every((line) => line === "");
  const newPageEmpty = !pageId && canvases.length === 0 && (initialBlankTemplate || templateLines.join("\n") === "");
  const mirrorDisabled = !selectedBoardId || liveTargetPaused || targetDetail?.paused === true;
  const previewModel = useMemo(() => resolveBoardModel(previewBoard), [previewBoard]);
  // How the preview display draws its colour codes: its model's palette for the
  // board colour shown (the Board colour switch, passed through as a setting the
  // model offers). The editor and preview draw tiles from it.
  const previewTileColors = useMemo(
    () => (previewBoard ? boardTileColors({ ...previewBoard, board_color: effectiveBoardColor }) : undefined),
    [previewBoard, effectiveBoardColor],
  );
  // An LED target's character set: the rich editor then reads and offers that
  // set's extended markup and keeps its case. null for a split-flap target.
  const editorCharset = useMemo(() => ledEditorCharacterSet(previewBoard, previewModel), [previewBoard, previewModel]);
  const hasUnsavedChanges = useMemo(() => {
    if (!savedSnapshot)
      return (
        !pageId &&
        ((name.trim().length > 0 && name !== untitledName) ||
          templateLines.some((line) => line.trim().length > 0) ||
          canvases.length > 0)
      );
    return (
      name !== savedSnapshot.name ||
      deviceType !== savedSnapshot.deviceType ||
      JSON.stringify(geometryFields(deviceType, notesWide, notesTall, panelGrid)) !== savedSnapshot.geometry ||
      // Y-2: on what Save would write, so `{red}` re-spelt `{{red}}` by the flap editor is
      // not an edit. An LED set may draw case (FABLE-2684 M2): there, compare exactly.
      (editorCharset
        ? JSON.stringify(templateLines) !== JSON.stringify(savedSnapshot.templateLines)
        : !sameTemplate(templateLines, savedSnapshot.templateLines)) ||
      JSON.stringify(lineAlignments) !== JSON.stringify(savedSnapshot.lineAlignments) ||
      JSON.stringify(lineWrapEnabled) !== JSON.stringify(savedSnapshot.lineWrapEnabled) ||
      transitionStrategy !== savedSnapshot.transitionStrategy ||
      durationSeconds !== savedSnapshot.durationSeconds ||
      JSON.stringify(canvases) !== JSON.stringify(savedSnapshot.canvases)
    );
  }, [
    editorCharset,
    savedSnapshot,
    pageId,
    name,
    untitledName,
    deviceType,
    notesWide,
    notesTall,
    panelGrid,
    templateLines,
    lineAlignments,
    lineWrapEnabled,
    transitionStrategy,
    durationSeconds,
    canvases,
  ]);
  // The preview board as a pixel matrix (its size and face), when it is one:
  // only then are the page's canvases drawn, and so edited.
  const pixelBoard = useMemo(
    () => (baselineDisplay ? null : pixelBoardOf(previewModel, previewBoard?.led_layout)),
    [previewModel, previewBoard?.led_layout, baselineDisplay],
  );
  // L1-4 (497:81282): on touch, Canvases gets its own bar (Layers · Pan · Brush ·
  // Shapes · Text · More) in place of the text tools.
  const canvasBarShown = useTouchToolbar && !!pixelBoard && editingSurface === "canvases";
  // The bar's Text: a text shape on that canvas, as Shapes › Text › Add shape adds it.
  /** Add a shape of *type* to canvas *id*, in its middle, selected (one step); its index, or null. */
  const addShapeTo = (id: string, type: ShapeType): number | null => {
    const canvas = canvasesRef.current.find((c) => c.id === id);
    if (!canvas?.content || canvas.source?.trim() || !pixelBoard) return null;
    const size =
      canvas.content.size ??
      (() => {
        const px = canvasPixelSize(canvas, pixelBoard);
        return px ? ([px.width, px.height] as [number, number]) : ([32, 32] as [number, number]);
      })();
    const shapes = canvas.content.shapes ?? [];
    const index = shapes.length;
    commitCanvases(
      canvasesRef.current.map((c) =>
        c.id === id && c.content
          ? { ...c, content: { ...c.content, shapes: [...shapes, centredShape(defaultShape(type), size)] } }
          : c,
      ),
    );
    setStage({ activeId: id, selected: false, activated: true, shapeIndex: index });
    setLayersSheet(false);
    // The stage, with the new shape selected (never <body>).
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>('[data-slot="canvas-stage-viewport"]')?.focus({ preventScroll: true }),
    );
    return index;
  };
  // Cells of the last render that board's character set draws differently
  // (POST /templates/render with board_id); [] when none or no board.
  const [charsetIssues, setCharsetIssues] = useState<CharsetIssue[]>([]);
  // H5 values from the preview render (web 2.10 formula chips and line report).
  const [previewDiagnostics, setPreviewDiagnostics] = useState<RenderDiagnostics | null>(null);
  const lastLiveSentPreview = useRef<string | null>(null);
  // Ref-tracked copy of lastPreview so the liveOutputEnabled effect can read it
  // synchronously without a stale closure (avoids adding lastPreview as a dep).
  const lastPreviewRef = useRef<string | null>(null);
  const liveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const liveOutputEnabledRef = useRef(false);
  const liveAbortRef = useRef<AbortController | null>(null);
  const liveCanvasAttemptedRef = useRef(false);
  const liveDebounceRef = useRef<NodeJS.Timeout | null>(null);

  const LIVE_OUTPUT_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes

  // Silence (#1943): live renders leave a silenced board alone unless the
  // user explicitly chose "Send to board anyway" for this Live Output session.
  const liveSilence = useSilence(selectedBoardId || undefined);
  const mirrorUnavailable =
    mirrorDisabled ||
    liveSilence.active ||
    previewBoard?.enabled === false ||
    isDisplayOffline(status?.boards?.[selectedBoardId]?.health);
  const changeMirroring = (enabled: boolean) => {
    if (enabled && mirrorUnavailable) return;
    if (enabled) setChosenLiveBoardId(selectedBoardId);
    setLiveOutputEnabled(enabled);
  };
  // Mirror as a More row (W-12): the title labels the switch, the why under it.
  const mirrorControl = (
    <ListRow
      title={<label htmlFor="editor-more-mirror">{tTouch("mirror") || DEFAULT_EDITOR_PREVIEW_LABELS.liveLabel}</label>}
      description={
        <Text as="span" id="editor-more-mirror-hint" size="xs" tone="muted">
          {mirrorUnavailable ? tTouch("targetUnavailable") : tTouch("mirrorHint")}
        </Text>
      }
      trailing={
        <Switch
          id="editor-more-mirror"
          checked={liveOutputEnabled}
          disabled={mirrorUnavailable && !liveOutputEnabled}
          onCheckedChange={changeMirroring}
          aria-describedby="editor-more-mirror-hint"
        />
      }
    />
  );
  const [liveOverrideSilence, setLiveOverrideSilence] = useState(false);
  // The last live render came back `silenced: true` (the board was left alone).
  const [liveSilenced, setLiveSilenced] = useState(false);
  const liveOverrideSilenceRef = useRef(false);
  liveOverrideSilenceRef.current = liveOverrideSilence;
  const liveSilenceActiveRef = useRef(false);
  liveSilenceActiveRef.current = liveSilence.active;

  const disableLiveOutput = useCallback(() => {
    setLiveOutputEnabled(false);
    setLiveOverrideSilence(false);
    lastLiveSentPreview.current = null;
    toast.info(t("toastLiveOutputOff"));
  }, [t]);

  // Turning Live Output off — from any path: the switch, the timeout, another
  // tab's kill switch — ends the override too, so the next session starts
  // honouring silence again. A render-phase reset (react-hooks/set-state-in-effect).
  if (useDepsChanged([liveOutputEnabled]) && !liveOutputEnabled) {
    setLiveOverrideSilence(false);
    setLiveSilenced(false);
  }

  // Debounced state (for expensive operations)
  const [debouncedTemplateLines, setDebouncedTemplateLines] = useState<string[]>(emptyLines());
  const [debouncedLineAlignments, setDebouncedLineAlignments] = useState<LineAlignment[]>(defaultAlignments());
  const [debouncedLineWrapEnabled, setDebouncedLineWrapEnabled] = useState<boolean[]>(defaultWraps());

  // Auto-timeout: disable live mode after inactivity
  useEffect(() => {
    if (!liveOutputEnabled) {
      if (liveTimeoutRef.current) {
        clearTimeout(liveTimeoutRef.current);
        liveTimeoutRef.current = null;
      }
      return;
    }

    if (liveTimeoutRef.current) {
      clearTimeout(liveTimeoutRef.current);
    }
    liveTimeoutRef.current = setTimeout(disableLiveOutput, LIVE_OUTPUT_TIMEOUT_MS);

    return () => {
      if (liveTimeoutRef.current) {
        clearTimeout(liveTimeoutRef.current);
        liveTimeoutRef.current = null;
      }
    };
  }, [
    liveOutputEnabled,
    canvases,
    debouncedTemplateLines,
    debouncedLineAlignments,
    debouncedLineWrapEnabled,
    disableLiveOutput,
    LIVE_OUTPUT_TIMEOUT_MS,
  ]);

  // Keep lastPreviewRef in sync so the transition effect below can read the
  // current preview without creating a stale closure.
  useEffect(() => {
    lastPreviewRef.current = lastPreview;
  }, [lastPreview]);

  // Keep ref in sync with state so cleanup can access latest value.
  // On enable → prime the shared cache immediately so the Home page shows the
  // current page content even if the user navigates before the first async
  // live-render completes (100 ms debounce + API round-trip).
  // On disable → clear the cache and restore the board to its scheduled page.
  useEffect(() => {
    if (!liveOutputEnabledRef.current && liveOutputEnabled) {
      // Live output just enabled — prime the Home page cache with the current
      // page preview so there is no gap between enabling and first live render.
      // Not while the board is silenced: Home's Live Mode badge must never
      // claim a frame the board does not show (#1943).
      if (lastPreviewRef.current && (!liveSilenceActiveRef.current || liveOverrideSilenceRef.current)) {
        queryClient.setQueryData(["liveOutputMessage"], lastPreviewRef.current);
        writeLiveOutputMessage(lastPreviewRef.current);
      }
    } else if (liveOutputEnabledRef.current && !liveOutputEnabled) {
      // Live output disabled — clear the cache and restore the board.
      queryClient.setQueryData(["liveOutputMessage"], null);
      writeLiveOutputMessage(null);
      api.forceRefresh().catch(() => {
        // Silently ignore errors during cleanup
      });
    }
    liveOutputEnabledRef.current = liveOutputEnabled;
  }, [liveOutputEnabled, queryClient]);

  // Restore board display when component unmounts if live output was active.
  // Also clear the shared live-output cache + localStorage so the Home page
  // does not stay stuck on a pulsing "Live Mode" badge after navigation.
  // Without this, the inactivity timeout (which is bound to this component's
  // lifetime) never gets a chance to fire after unmount, leaving the live
  // state set indefinitely.
  useEffect(() => {
    return () => {
      if (liveOutputEnabledRef.current) {
        queryClient.setQueryData(["liveOutputMessage"], null);
        writeLiveOutputMessage(null);
        api.forceRefresh().catch(() => {
          // Silently ignore errors during cleanup
        });
      }
    };
  }, [queryClient]);

  // Listen for cross-tab kill signals: when another tab (e.g. the Home page's
  // "Turn off Live Mode" button) clears the live-output channel, also turn off
  // this tab's live toggle. Without this, a different tab with the editor
  // still open would keep firing /templates/render/live and immediately
  // re-establish live mode, defeating the home-page kill switch.
  useEffect(() => {
    return onLiveOutputMessageChange((msg) => {
      if (msg === null && liveOutputEnabledRef.current) {
        setLiveOutputEnabled(false);
      }
    });
  }, []);

  // Track if we need to re-preview after current mutation completes
  const needsRePreview = useRef(false);

  // Track if we're manually updating wrap to prevent onChange from overwriting state
  const isUpdatingWrap = useRef(false);

  // The rich editor's change handler (either editor): new lines, plus the
  // per-line alignment and wrap arrays kept in step when lines are added or
  // removed in the middle.
  const handleRichEditorChange = (newValue: string) => {
    if (isUpdatingWrap.current) {
      return;
    }
    const lines = newValue.split("\n");
    setTemplateInputStarted(true);
    setTemplateLines(lines);

    const oldLen = templateLines.length;
    const newLen = lines.length;
    if (newLen !== oldLen) {
      let prefixMatch = 0;
      while (prefixMatch < Math.min(newLen, oldLen) && lines[prefixMatch] === templateLines[prefixMatch]) {
        prefixMatch++;
      }
      let suffixMatch = 0;
      while (
        suffixMatch < Math.min(newLen, oldLen) - prefixMatch &&
        lines[newLen - 1 - suffixMatch] === templateLines[oldLen - 1 - suffixMatch]
      ) {
        suffixMatch++;
      }

      const updatedAlignments = [...lineAlignments];
      const updatedWrap = [...lineWrapEnabled];

      if (newLen < oldLen) {
        const deleteCount = oldLen - newLen;
        const deleteStart = prefixMatch + (newLen - prefixMatch - suffixMatch);
        updatedAlignments.splice(deleteStart, deleteCount);
        updatedWrap.splice(deleteStart, deleteCount);
      } else {
        const insertCount = newLen - oldLen;
        const insertStart = prefixMatch + (oldLen - prefixMatch - suffixMatch);
        for (let i = 0; i < insertCount; i++) {
          updatedAlignments.splice(insertStart + i, 0, "left");
          updatedWrap.splice(insertStart + i, 0, false);
        }
      }

      while (updatedAlignments.length < newLen) updatedAlignments.push("left");
      while (updatedWrap.length < newLen) updatedWrap.push(false);
      updatedAlignments.length = newLen;
      updatedWrap.length = newLen;

      setLineAlignments(updatedAlignments);
      setLineWrapEnabled(updatedWrap);
    }
  };

  // Track if content was cleared while a mutation is in flight (to ignore stale responses)
  const shouldIgnoreNextResponse = useRef(false);
  const transitionTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Fetch existing page if editing
  // Set once the page is deleted: nothing may fetch it again (BB-B-27).
  const [pageDeleted, setPageDeleted] = useState(false);
  const {
    data: existingPage,
    isLoading: loadingPage,
    error: pageLoadError,
  } = useQuery({
    queryKey: ["page", pageId],
    queryFn: () => api.getPage(pageId!),
    enabled: !!pageId && !pageDeleted,
    // A page that isn't there won't appear on a retry: show the missing state
    // at once instead of after the app's retries (BB-B-16).
    retry: (failures, error) => !(error instanceof ApiError && error.status === 404) && failures < 2,
  });
  // Whether the editor has had its first paint (the loading skeleton is gone):
  // what measures the mounted editor waits for it (UX-8-3 gate below).
  const [editorShown, setEditorShown] = useState(false);
  // Not while the page skeleton is back after the first paint (a reload of the
  // page query), when there is no editor root to measure (OPUS-2649 nit).
  const caretScrollMargin = useEditorScrollMargin(
    dockedPreview && editorShown && !(pageId && loadingPage),
    editorContentRef,
    viewportBottom,
  );
  useEffect(() => {
    savedPageRef.current = existingPage;
  }, [existingPage]);

  // Transition plugins (beta, deprecated): offered only while the flag is on,
  // since the backend refuses a `plugin:` strategy otherwise. The installed
  // ones come from the plugin listing, filtered to plugin_type "transition".
  const { data: pluginSettings } = usePluginSettings();
  const transitionPluginsEnabled = pluginSettings?.transition_plugins_enabled ?? false;
  const transitionPlugins = useTransitionPlugins(transitionPluginsEnabled);

  // A `plugin:<id>` override whose plugin isn't in the list — the beta is off,
  // or the plugin was uninstalled. Surface it under its raw id rather than
  // silently showing "Use the display's transition"; the user's setting is never cleared
  // behind their back.
  const unknownPluginStrategy = useMemo(() => {
    if (!transitionStrategy?.startsWith(PLUGIN_STRATEGY_PREFIX)) return null;
    const id = transitionStrategy.slice(PLUGIN_STRATEGY_PREFIX.length);
    return transitionPlugins.some((p) => p.id === id) ? null : id;
  }, [transitionStrategy, transitionPlugins]);

  // Human-readable name for the currently selected transition, for the tooltip.
  const transitionLabel = useMemo(() => {
    if (!transitionStrategy) return t("transitionUseDisplayTransition");
    if (unknownPluginStrategy) return unknownPluginStrategy;
    if (transitionStrategy.startsWith(PLUGIN_STRATEGY_PREFIX)) {
      const id = transitionStrategy.slice(PLUGIN_STRATEGY_PREFIX.length);
      return transitionPlugins.find((p) => p.id === id)?.name ?? id;
    }
    const builtIn = BUILT_IN_TRANSITIONS.find((s) => s.value === transitionStrategy);
    return builtIn ? tTransitions(`strategies.${builtIn.labelKey}.label`) : transitionStrategy;
  }, [transitionStrategy, unknownPluginStrategy, transitionPlugins, t, tTransitions]);

  // Refetches of the page (the AI drawer invalidates ["page"] after an
  // update_page) must not overwrite what the user is typing: seed once per
  // page, and re-seed later only while the editor is clean. Read through a
  // ref so the effect does not re-run on every keystroke.
  const hasUnsavedChangesRef = useRef(false);
  const cardedLinesRef = useRef<CardedLines>({ overflow: [], pastBoard: [], settled: false });
  // Y-3: a new page's text kept in this browser holds exactly what the editor
  // shows, so a reload loses nothing; and once discarded, nothing is kept again.
  const localDraftCurrentRef = useRef(false);
  const localDraftDiscardedRef = useRef(false);
  // F7-2: the text a new page's kept draft brought back, until the first edit.
  // `shown` once the editor holds it: until then a run of the autosave sees the page before the restore.
  const restoredDraftRef = useRef<(KeptText & { shown?: boolean }) | null>(null);
  useEffect(() => {
    hasUnsavedChangesRef.current = hasUnsavedChanges;
  }, [hasUnsavedChanges]);
  // Reported once per change of the state, not per render (a new callback identity is no change).
  const onDirtyChangeRef = useRef(onDirtyChange);
  useEffect(() => {
    onDirtyChangeRef.current = onDirtyChange;
  }, [onDirtyChange]);
  useEffect(() => {
    onDirtyChangeRef.current?.(hasUnsavedChanges);
  }, [hasUnsavedChanges]);
  const seededPageIdRef = useRef<string | null>(null);
  const [seededPageId, setSeededPageId] = useState<string | null>(null);
  // A reload the walkthrough asked for re-seeds even though staging left
  // the editor looking dirty.
  const forceReseedRef = useRef(false);
  // While the walkthrough stages values: the snapshot to restore, and a
  // flag the autosave and Save button read.
  const stagingSnapshotRef = useRef<PageSnapshot | null>(null);
  const stagingDirtyRef = useRef<boolean | null>(null);
  const [stagingActive, setStagingActive] = useState(false);

  // Load draft or existing page data
  useEffect(() => {
    if (existingPage) {
      if (seededPageIdRef.current === existingPage.id && hasUnsavedChangesRef.current && !forceReseedRef.current) {
        return;
      }
      forceReseedRef.current = false;
      seededPageIdRef.current = existingPage.id;
      setSeededPageId(existingPage.id);
      seededRevisionRef.current = existingPage.revision;
      seededProtocolsRef.current = {
        edit_protocol: existingPage.edit_protocol,
        document_protocol: existingPage.document_protocol,
      };
      applyDuration(existingPage.duration_seconds);
      // Clear draft when loading existing page
      const draftKey = getDraftKey(pageId);
      localStorage.removeItem(draftKey);

      // Set device type from existing page
      if (existingPage.device_type) {
        setDeviceType(existingPage.device_type);
      }
      // Seed note-array grid dimensions so the preview renders at the page's
      // real size. Non-note_array pages persist no grid fields → fall back to 1×1.
      setNotesWide(existingPage.notes_wide ?? 1);
      setNotesTall(existingPage.notes_tall ?? 1);
      // A panel page's character grid; null for every other device type.
      setGridRows(existingPage.grid_rows ?? null);
      setGridCols(existingPage.grid_cols ?? null);

      const pageName = existingPage.name;
      setName(pageName);

      const rawLines = existingPage.template || Array.from({ length: numLinesRef.current }, () => "");
      const meta = existingPage.line_metadata;

      const alignments: LineAlignment[] = [];
      const wrapStates: boolean[] = [];
      const contents: string[] = [];
      for (let i = 0; i < rawLines.length; i++) {
        contents.push(rawLines[i] || "");
        if (meta && i < meta.length) {
          alignments.push(meta[i].alignment);
          wrapStates.push(meta[i].wrap);
        } else {
          alignments.push("left");
          wrapStates.push(false);
        }
      }
      setLineAlignments(alignments);
      setLineWrapEnabled(wrapStates);
      setTemplateLines(contents);
      // Initialize debounced state immediately when loading
      setDebouncedLineAlignments(alignments);
      setDebouncedLineWrapEnabled(wrapStates);
      setDebouncedTemplateLines(contents);
      // Per-page transition override (null = inherit the display's transition).
      const savedTransition = existingPage.transition_strategy ?? null;
      setTransitionStrategy(savedTransition);
      const savedCanvases = existingPage.canvases ?? [];
      setCanvases(savedCanvases);
      setDebouncedCanvases(savedCanvases);
      canvasHistory.clear();
      setSavedSnapshot({
        name: pageName,
        deviceType: existingPage.device_type ?? "flagship",
        geometry: JSON.stringify(
          geometryFields(
            existingPage.device_type ?? "flagship",
            existingPage.notes_wide ?? 1,
            existingPage.notes_tall ?? 1,
            existingPage.grid_rows && existingPage.grid_cols
              ? { rows: existingPage.grid_rows, cols: existingPage.grid_cols }
              : null,
          ),
        ),
        templateLines: contents,
        lineAlignments: alignments,
        lineWrapEnabled: wrapStates,
        transitionStrategy: savedTransition,
        durationSeconds: existingPage.duration_seconds,
        canvases: savedCanvases,
      });
    } else if (!pageId && !loadingPage) {
      const draftKey = getDraftKey();
      if (skipDraft) {
        localStorage.removeItem(draftKey);
      } else {
        // Try to load draft for new page
        try {
          const draftJson = localStorage.getItem(draftKey);
          if (draftJson) {
            const draft: DraftData = JSON.parse(draftJson);
            // Only restore if draft is less than 7 days old
            const draftAge = Date.now() - draft.timestamp;
            const maxAge = 7 * 24 * 60 * 60 * 1000; // 7 days

            // FABLE-2684 M1: a kept draft with nothing in it is not a draft.
            if (isBlankNewPage(draft.name, draft.templateLines ?? [], draft.canvases ?? [], untitledName)) {
              localStorage.removeItem(draftKey);
            } else if (draftAge < maxAge) {
              const restoredLines = draft.templateLines || ["", "", "", "", "", ""];
              setName(draft.name || untitledName);
              setTemplateLines(restoredLines);
              setLineAlignments(draft.lineAlignments || ["left", "left", "left", "left", "left", "left"]);
              setLineWrapEnabled(draft.lineWrapEnabled || [false, false, false, false, false, false]);
              setDebouncedTemplateLines(restoredLines);
              setDebouncedLineAlignments(draft.lineAlignments || ["left", "left", "left", "left", "left", "left"]);
              setDebouncedLineWrapEnabled(draft.lineWrapEnabled || [false, false, false, false, false, false]);
              setCanvases(draft.canvases ?? []);
              setDebouncedCanvases(draft.canvases ?? []);
              canvasHistory.clear();
              // F7-2: what came back, so a reload before any edit asks nothing and
              // the first edit ends the notice.
              restoredDraftRef.current = {
                name: draft.name || untitledName,
                templateLines: restoredLines,
                lineAlignments: draft.lineAlignments || ["left", "left", "left", "left", "left", "left"],
                lineWrapEnabled: draft.lineWrapEnabled || [false, false, false, false, false, false],
                canvases: draft.canvases ?? [],
              };
              localDraftCurrentRef.current = true;
              setDraftRestored(true);
              setHasRestoredDraft(true);
              // Y-3: said for as long as the restored text stands unsaved, not for 5 s.
            } else {
              // Draft too old, remove it
              localStorage.removeItem(draftKey);
            }
          }
        } catch {
          // Invalid draft data, remove it
          localStorage.removeItem(draftKey);
        }
      }
    }
  }, [existingPage, pageId, loadingPage, skipDraft, applyDuration]);

  // Seed note-array grid dimensions for a NEW note_array page from the
  // configured note_array board, so the editor previews at the board's real
  // size before the page has ever been saved. Skipped once the user has picked
  // a FiestaPanel by name (``panelSizedGrid``): that grid was chosen, not
  // inferred. The currently selected board wins when it IS a note array —
  // with several note-array boards (e.g. a
  // physical array plus a FiestaPanel's virtual board), seeding from the
  // first match would author a page sized for a different board than the
  // one the user is looking at. Existing pages source their dims from the
  // load effect above; flagship/note pages never run this branch and stay
  // 1×1 (which resolves to their fixed device size).
  useEffect(() => {
    if (pageId || panelSizedGrid || deviceType !== "note_array" || !boardSettings?.boards) return;
    const boards = boardSettings.boards;
    const board =
      boards.find((b) => b.id === currentBoardId && b.device_type === "note_array") ??
      boards.find((b) => b.device_type === "note_array");
    if (!board) return;
    setNotesWide(board.notes_wide ?? 1);
    setNotesTall(board.notes_tall ?? 1);
  }, [pageId, panelSizedGrid, deviceType, boardSettings?.boards, currentBoardId]);

  // Same seeding for a NEW panel page (e.g. "New Page" on the Panel tab): a
  // panel has no implied size, so take the grid of the selected panel board,
  // else the first panel board, else the first panel the API lists.
  useEffect(() => {
    if (pageId || panelSizedGrid || deviceType !== "panel" || (gridRows && gridCols)) return;
    const boards = boardSettings?.boards ?? [];
    const sized = (b: (typeof boards)[number]) => b.device_type === "panel" && !!b.grid_rows && !!b.grid_cols;
    const board = boards.find((b) => b.id === currentBoardId && sized(b)) ?? boards.find(sized);
    if (board?.grid_rows && board.grid_cols) {
      setGridRows(board.grid_rows);
      setGridCols(board.grid_cols);
      setTargetBoardId(board.id);
      return;
    }
    const target = panelTargets.find((p) => p.deviceType === "panel");
    if (target) {
      setGridRows(target.rows);
      setGridCols(target.cols);
    }
  }, [pageId, panelSizedGrid, deviceType, gridRows, gridCols, boardSettings?.boards, currentBoardId, panelTargets]);

  // One debounce for the rows and their flags: a wrap pushes the rows and sets
  // the wrap in separate updates, and three timers let the hub check (and the
  // render) see the pushed rows with the old flags, a state the editor never
  // showed (editor-wrap-truth X-1 read wrap: false for the wrapped rows).
  useEffect(() => {
    const timeoutId = setTimeout(() => {
      setDebouncedTemplateLines(templateLines);
      setDebouncedLineAlignments(lineAlignments);
      setDebouncedLineWrapEnabled(lineWrapEnabled);
    }, 150);
    return () => clearTimeout(timeoutId);
  }, [templateLines, lineAlignments, lineWrapEnabled]);

  // Canvases preview a little later than text: a paint stroke sends many edits.
  useEffect(() => {
    const timeoutId = setTimeout(() => {
      setDebouncedCanvases(canvases);
    }, 300);
    return () => clearTimeout(timeoutId);
  }, [canvases]);

  // Auto-save draft to localStorage (debounced)
  useEffect(() => {
    const draftKey = getDraftKey(pageId);

    // Don't save draft if we just loaded an existing page
    if (existingPage) {
      return;
    }
    // A staged reveal is not the user's draft.
    if (stagingActive) {
      return;
    }
    // F7-2: the restored text, as the browser keeps it: nothing to write, nothing to
    // ask on a reload. Any other text is an edit, and the line says Unsaved again.
    const restored = restoredDraftRef.current;
    if (restored && holdsRestoredText(restored, { name, templateLines, lineAlignments, lineWrapEnabled, canvases })) {
      restored.shown = true;
      localDraftCurrentRef.current = true;
      return;
    }
    // The run in the restore's own commit still sees the blank page from before it.
    if (restored && !restored.shown) return;
    if (restored) {
      restoredDraftRef.current = null;
      setDraftRestored(false);
    }
    localDraftCurrentRef.current = false;
    if (localDraftDiscardedRef.current) return;

    // Debounce draft saving
    const timeoutId = setTimeout(() => {
      if (localDraftDiscardedRef.current) return;
      // FABLE-2684 M1: nothing typed is nothing kept. Emptying the page is "start fresh".
      if (isBlankNewPage(name, templateLines, canvases, untitledName)) {
        try {
          localStorage.removeItem(draftKey);
        } catch {
          // Storage unavailable: nothing kept.
        }
        localDraftCurrentRef.current = true;
        setDraftRestored(false);
        return;
      }
      try {
        const draft: DraftData = {
          name,
          templateLines,
          lineAlignments,
          lineWrapEnabled,
          ...(canvases.length > 0 && { canvases }),
          timestamp: Date.now(),
        };
        localStorage.setItem(draftKey, JSON.stringify(draft));
        localDraftCurrentRef.current = true;
      } catch (error) {
        // Ignore localStorage errors (quota exceeded, etc.)
        console.warn("Failed to save draft:", error);
      }
    }, 1000); // Save draft 1 second after last change

    return () => clearTimeout(timeoutId);
  }, [
    name,
    templateLines,
    lineAlignments,
    lineWrapEnabled,
    canvases,
    pageId,
    existingPage,
    stagingActive,
    untitledName,
  ]);

  // Auto-resize textareas when content changes
  useEffect(() => {
    // Wait for DOM to update, then resize all textareas
    const timer = setTimeout(() => {
      const textareas = document.querySelectorAll<HTMLTextAreaElement>(
        'textarea[placeholder*="Use {{variable}} syntax"]',
      );
      textareas.forEach((textarea) => {
        textarea.style.height = "auto";
        textarea.style.height = `${textarea.scrollHeight}px`;
      });
    }, 0);
    return () => clearTimeout(timer);
  }, [templateLines]);

  /**
   * Lines whose wrap budget is "stuck" at 1 row — wrap is enabled but no
   * empty/wrap-enabled line follows, so long content can't flow downward.
   * Mirrors the cheap server-side checks in render_lines (literal-empty +
   * wrap-flag); skips the rendered-empty check, which would require running
   * the template engine in the browser. Conservative client-side estimate.
   */
  const wrapBudgetWarnings = useMemo<number[]>(() => {
    const warnings: number[] = [];
    const previewRows = preview ? preview.split("\n") : [];
    for (let i = 0; i < lineWrapEnabled.length; i++) {
      if (!lineWrapEnabled[i]) continue;
      // Skip wrap lines whose template content is empty — nothing to warn about.
      const ownLine = (templateLines[i] || "").replace(/^\{wrap\}/, "").replace(/^\{(left|center|right)\}/i, "");
      if (ownLine.trim() === "") continue;

      let budget = 1;
      for (let j = i + 1; j < templateLines.length; j++) {
        const raw = templateLines[j] || "";
        const stripped = raw.replace(/^\{wrap\}/, "").replace(/^\{(left|center|right)\}/i, "");
        if (stripped.trim() === "") {
          budget++;
          continue;
        }
        if (lineWrapEnabled[j] || raw.startsWith("{wrap}")) {
          budget++;
          continue;
        }
        break;
      }
      if (budget !== 1) continue;

      // Only warn if the rendered preview row at position i looks saturated:
      // its trimmed length reaches the board width, suggesting the wrap
      // engine had to truncate. This avoids false positives when the user's
      // value happens to fit comfortably in one row.
      const trimmed = (previewRows[i] || "").trimEnd();
      if (trimmed.length >= dims.cols) {
        warnings.push(i + 1); // 1-indexed for user-facing message
      }
    }
    return warnings;
  }, [lineWrapEnabled, templateLines, preview, dims.cols]);

  /**
   * Parse inline {wrap} and {left}/{center}/{right} prefixes from template
   * lines, strip them from content, and merge with the UI alignment/wrap
   * state.  Inline prefixes (used in the plain-text editor) take precedence.
   */
  const processLinesWithPrefixes = (
    lines: string[],
    alignments: LineAlignment[],
    wraps: boolean[],
  ): { cleanedLines: string[]; metadata: LineMetadata[] } => {
    const ALIGN_RE = /^\{(left|center|right)\}/i;
    const cleanedLines: string[] = [];
    const metadata: LineMetadata[] = [];

    for (let i = 0; i < lines.length; i++) {
      let line = lines[i];
      let alignment: LineAlignment = alignments[i] || "left";
      let wrap = wraps[i] || false;

      if (line.startsWith("{wrap}")) {
        wrap = true;
        line = line.substring(6);
      }

      const m = line.match(ALIGN_RE);
      if (m) {
        alignment = m[1].toLowerCase() as LineAlignment;
        line = line.substring(m[0].length);
      }

      cleanedLines.push(line);
      metadata.push({ alignment, wrap });
    }

    return { cleanedLines, metadata };
  };

  type SubmittedForm = NonNullable<typeof savedSnapshot>;
  const snapshotForm = (): SubmittedForm => ({
    name,
    deviceType,
    geometry: JSON.stringify(geometryFields(deviceType, notesWide, notesTall, panelGrid)),
    templateLines: [...templateLines],
    lineAlignments: [...lineAlignments],
    lineWrapEnabled: [...lineWrapEnabled],
    transitionStrategy,
    durationSeconds,
    canvases: structuredClone(canvases),
  });

  // Save mutation
  const saveMutation = useMutation({
    // Since the Phase 2 conventions pass the two endpoints answer differently:
    // PUT gives `{ page, incompatible_references }`, POST gives the bare page
    // at 201. Both are normalized to PageUpdateResponse here so `onSuccess`
    // reads one shape — a create simply reports no stale references, which is
    // true: a brand-new page cannot have any.
    mutationFn: async (
      intent: { showRequested: boolean } | void,
    ): Promise<PageUpdateResponse & { submitted: SubmittedForm; showRequested: boolean }> => {
      const submitted = snapshotForm();
      const showRequested = intent?.showRequested ?? false;
      const { cleanedLines, metadata } = processLinesWithPrefixes(templateLines, lineAlignments, lineWrapEnabled);
      if (pageId) {
        const payload: PageUpdate = {
          expected_revision: seededRevisionRef.current,
          name: name.trim() || untitledName,
          device_type: deviceType,
          template: cleanedLines,
          line_metadata: metadata,
          // Always sent, even when null: the API clears a stored override only
          // for keys it actually receives, so omitting this would silently keep
          // a previous per-page transition after the user chose "Use the display's transition".
          transition_strategy: transitionStrategy,
          duration_seconds: durationSeconds,
          ...geometryFields(deviceType, notesWide, notesTall, panelGrid),
          // Always sent: null clears canvases the user deleted.
          canvases: canvases.length > 0 ? canvases : null,
        };
        return { ...(await api.updatePage(pageId, payload)), submitted, showRequested };
      } else {
        const payload: PageCreate = {
          name: name.trim() || untitledName,
          type: "template" as PageType,
          device_type: deviceType,
          template: cleanedLines,
          line_metadata: metadata,
          transition_strategy: transitionStrategy,
          duration_seconds: durationSeconds,
          ...geometryFields(deviceType, notesWide, notesTall, panelGrid),
          ...(canvases.length > 0 && { canvases }),
        };
        const created = await api.createPage(payload);
        return { page: created, incompatible_references: [], submitted, showRequested };
      }
    },
    onSuccess: (data) => {
      // The saved page is always `data.page` after the normalization in
      // mutationFn — reading `data.id` here was undefined and silently skipped
      // every id-keyed cleanup below when creating a new page (issue #1586).
      const targetPageId = data.page.id;
      // Z-6: the editing toasts ("Line 1 wrapped · Undo") said what the save now settles.
      endEditToasts();
      const newerEdits = JSON.stringify(snapshotForm()) !== JSON.stringify(data.submitted);
      hasUnsavedChangesRef.current = newerEdits;

      // Clear draft on successful save
      const draftKey = getDraftKey(targetPageId);
      if (!newerEdits) {
        localStorage.removeItem(draftKey);
        if (!pageId) localStorage.removeItem(getDraftKey());
      }
      // The restored text is a page now: "Restored what you were typing" is done (Y-3).
      restoredDraftRef.current = null;
      setDraftRestored(false);

      // Clear preview cache for this page
      if (targetPageId) {
        clearPreviewCacheForPage(targetPageId);
      }

      // Invalidate pages list with active refetch
      queryClient.invalidateQueries({ queryKey: queryKeys.pages, refetchType: "active" });

      // The mutation response is authoritative for the editor. Refetching its
      // detail here can race the committed snapshot with an older response.
      if (targetPageId) {
        queryClient.invalidateQueries({ queryKey: queryKeys.pagePreview(targetPageId), refetchType: "active" });
      }

      // Invalidate all page previews since they may have changed
      queryClient.invalidateQueries({ queryKey: ["pagePreview"], refetchType: "active" });

      // If this page is currently active, refresh the active page data
      queryClient.invalidateQueries({ queryKey: queryKeys.activePage(), refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: queryKeys.status, refetchType: "active" });

      if (!pageId) {
        // F6-7 (Figma 453:74799): one line, as every editor toast, `Saved to Pages ·
        // Show now`. The 124 px card with a description and Add to Schedule covered
        // the Inspector and, on a phone, the overflow card's Wrap; Add to schedule
        // is on the state line, Show now in the header too.
        kitToast.success(tTouch("savedToPages"), {
          closeButton: true,
          duration: 6000,
          // No position of its own: the toast host puts editor toasts bottom-right (UX-8-2, W-3).
          action: { label: tTouch("showNow"), onClick: () => requestShowNowRef.current(data.page.id) },
        });
      }
      seededRevisionRef.current = data.page.revision;
      seededProtocolsRef.current = {
        edit_protocol: data.page.edit_protocol,
        document_protocol: data.page.document_protocol,
      };
      queryClient.setQueryData(["page", data.page.id], data.page);
      if (!pageId) {
        seededPageIdRef.current = data.page.id;
        setCreatedPageId(data.page.id);
      }
      setSavedAt(new Date());
      setSavedSnapshot(data.submitted);
      if (newerEdits) {
        toast.info(tTouch("newerChangesUnsaved"));
      } else if (data.showRequested) {
        setShowPageId(data.page.id);
      }

      onSave?.();
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  // Z-8: Save with nothing to save writes nothing (no PUT, no new updated_at, the
  // header keeps its time) and says so. Assigned after the header's time below.
  const alreadySavedRef = useRef<() => boolean>(() => false);
  // Review of #2688 M1: Save draft asks the same question (an unchanged page wrote a draft of nothing).
  const requestSaveDraft = draftState?.saveDraft
    ? () => {
        if (!alreadySavedRef.current()) draftState.saveDraft?.();
      }
    : undefined;

  requestShowNowRef.current = (savedId) => {
    if (saveMutation.isPending || stagingActive) return;
    if (hasUnsavedChangesRef.current || !(pageId ?? savedId)) {
      saveMutation.mutate({ showRequested: true });
    } else setShowPageId(pageId ?? savedId ?? null);
  };

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      // X-2: edits the hub draft already holds come back as "Draft restored";
      // a new page's text this browser keeps comes back too (Y-3).
      if (
        hasUnsavedChangesRef.current &&
        !draftState?.draftHoldsEdits?.() &&
        !(!existingPage && localDraftCurrentRef.current)
      ) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    // ⌘S is the header's secondary (Save, or Save draft while a display shows
    // the page, D6); ⌘⇧S its primary (Show now, or Save & update board; UX-9-1).
    const onKey = (event: KeyboardEvent) => {
      const primary = matchesShortcut(event, EDITOR_SHORTCUTS.saveAndShow);
      if (!primary && !matchesShortcut(event, EDITOR_SHORTCUTS.save)) return;
      event.preventDefault();
      if (saveMutation.isPending || stagingActive || draftState?.savingDraft) return;
      const saveDraft = draftState?.saveDraft;
      // Show now needs a display, as its button does.
      if (primary && !saveDraft) {
        if (selectedBoardId) requestShowNowRef.current();
      } else if (!primary && saveDraft) {
        if (!alreadySavedRef.current()) saveDraft();
      } else if (!alreadySavedRef.current()) saveMutation.mutate();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("keydown", onKey);
    };
  }, [saveMutation, stagingActive, draftState, selectedBoardId, existingPage]);

  // Delete mutation
  const [deleteOpen, setDeleteOpen] = useState(false);
  // The rename ruling (review of #2679): a name is a label, not board content.
  // It saves itself, name only, when editing ends (Docs); the template and any
  // draft are untouched, so the Library, Schedule and Collections show it at once.
  const renameMutation = useMutation({
    mutationFn: ({ next }: { next: string; previous: string }) =>
      api.updatePage(pageId!, { expected_revision: seededRevisionRef.current, name: next }),
    onSuccess: ({ page: saved }) => {
      seededRevisionRef.current = saved.revision;
      setSavedSnapshot((previous) => (previous ? { ...previous, name: saved.name } : previous));
      // Only the name and revision: the published template is what it was.
      queryClient.setQueryData<Page>(["page", saved.id], (previous) =>
        previous ? { ...previous, name: saved.name, revision: saved.revision, updated_at: saved.updated_at } : previous,
      );
      queryClient.invalidateQueries({ queryKey: queryKeys.pages, refetchType: "active" });
      setSavedAt(new Date());
      draftState?.onRenamed?.();
    },
    // The name stays in the field, an unsaved change again, for Save or the draft.
    onError: (_error, { previous }) => {
      setSavedSnapshot((current) => (current ? { ...current, name: previous } : current));
      toast.error(tHeader("renameFailed"));
    },
  });
  const renameCancelledRef = useRef(false);
  const commitRename = () => {
    if (renameCancelledRef.current) {
      renameCancelledRef.current = false;
      return;
    }
    const next = name.trim();
    if (!pageId || !savedSnapshot || !next || next === savedSnapshot.name) return;
    if (saveMutation.isPending || renameMutation.isPending || stagingActive) return;
    // Counted as saved at once, so a link clicked to leave (the click that
    // ended the edit) finds nothing to guard; a failure puts it back.
    setSavedSnapshot((current) => (current ? { ...current, name: next } : current));
    renameMutation.mutate({ next, previous: savedSnapshot.name });
  };

  // What the editor does once the shared delete dialog has deleted the page
  // (the dialog says so itself, with the board it stopped, F6-4).
  const handleDeleted = (data: PageDeleteResponse) => {
    // Clear preview cache for deleted page
    if (pageId) {
      clearPreviewCacheForPage(pageId);
    }

    queryClient.invalidateQueries({ queryKey: queryKeys.pages, refetchType: "active" });

    // Drop the deleted page and its preview from the cache. Invalidating
    // them refetched a page that no longer exists: a 404 after every
    // delete (BB-B-27).
    if (pageId) {
      setPageDeleted(true);
      queryClient.removeQueries({ queryKey: ["page", pageId] });
      queryClient.removeQueries({ queryKey: queryKeys.pagePreview(pageId) });
    }

    // Invalidate all page previews
    queryClient.invalidateQueries({ queryKey: ["pagePreview"], refetchType: "active" });

    // Also invalidate active page if it was updated
    if (data.active_page_updated) {
      queryClient.invalidateQueries({ queryKey: queryKeys.activePage(), refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: queryKeys.status, refetchType: "active" });
    }

    hasUnsavedChangesRef.current = false;
    onClose();
  };
  const pageShowing = useLibraryPageState(pageId)?.showing ?? [];

  // Import from board… (DD-W167): a dialog shows what the board shows now; Replace
  // template swaps the rows in as ONE undo step (the editor's history carries the
  // text, the stroke-meta stack the alignment/wrap) and marks the page unsaved.
  // Nothing is saved or shown, the page's geometry stays, and there is no toast:
  // the meta line and ⌘Z are the undo story, as a paste is.
  const [importOpen, setImportOpen] = useState(false);
  const replaceFromBoard = useCallback((data: CurrentDisplayResponse) => {
    setImportOpen(false);
    const lines = data.template.length > 0 ? data.template : [""];
    const after: RowMeta = {
      lines,
      alignments: lines.map((_, i) => (data.line_metadata?.[i]?.alignment as LineAlignment) ?? "left"),
      wraps: lines.map((_, i) => Boolean(data.line_metadata?.[i]?.wrap)),
    };
    const before: RowMeta = {
      lines: templateLinesRef.current.slice(),
      alignments: lineAlignmentsRef.current.slice(),
      wraps: lineWrapEnabledRef.current.slice(),
    };
    if (!tipTapRef.current?.replaceTemplate(lines.join("\n"))) return;
    const hist = strokeMetaHistoryRef.current;
    hist.done.push({ rows: [], alignments: [], wraps: [], replace: { before, after } });
    hist.undone = [];
    // After the editor's own change callback, so the imported rows (as the board
    // spells them) and their metadata win.
    setTemplateLines(after.lines);
    setLineAlignments(after.alignments);
    setLineWrapEnabled(after.wraps);
  }, []);

  // Preview mutation
  const previewMutation = useMutation({
    mutationFn: async () => {
      const { cleanedLines, metadata } = processLinesWithPrefixes(
        debouncedTemplateLines,
        debouncedLineAlignments,
        debouncedLineWrapEnabled,
      );

      const hasCanvases = debouncedCanvases.length > 0;
      const hasContent = hasCanvases || cleanedLines.some((line) => line.trim().length > 0);

      if (!hasContent) {
        const emptyCount = dims.rows;
        return {
          rendered: "\n".repeat(emptyCount - 1),
          lines: Array.from({ length: emptyCount }, () => ""),
          line_count: emptyCount,
        };
      }

      // Canvases ride along only when there are some: every other render's
      // request is exactly what it always was. A canvas page always asks for
      // H5's line report: a flow canvas pushes a line past the edge that the
      // hub's text-only width check passes (LED-A, #2694: "36 of 32 columns").
      if (hasCanvases) {
        // On the Canvases surface the stage needs where each shape is (A2): the
        // geometry rides on the same render, tagged so a late answer is dropped.
        const wantGeometry = !!pixelBoard && editingSurface === "canvases";
        const seq = wantGeometry ? ++geometrySeq.current : undefined;
        if (seq !== undefined) geometrySent.current = { seq, canvases: debouncedCanvases };
        return api.renderTemplate(
          cleanedLines,
          metadata,
          deviceType,
          notesWide,
          notesTall,
          panelGrid,
          previewBoardId,
          debouncedCanvases,
          { diagnostics: true, ...(seq !== undefined && { includeGeometry: true, requestSeq: seq }) },
        );
      }
      // Web 2.10: a page with formulas asks this render for their values (H5),
      // so the formula chips cost no second render per edit. Other pages'
      // requests are exactly what they always were.
      // Z-1 (FABLE-2687 M1): any data part asks for H5's line report too, so a
      // line's width today is measured, not guessed from the preview row.
      const hasFormula = templateHasFormula(cleanedLines) || cleanedLines.some((line) => line.includes("{{"));
      if (hasFormula) {
        return api.renderTemplate(
          cleanedLines,
          metadata,
          deviceType,
          notesWide,
          notesTall,
          panelGrid,
          previewBoardId,
          undefined,
          { diagnostics: true },
        );
      }
      return api.renderTemplate(cleanedLines, metadata, deviceType, notesWide, notesTall, panelGrid, previewBoardId);
    },
    onSuccess: (data: TemplateRenderResponse) => {
      if (shouldIgnoreNextResponse.current) {
        shouldIgnoreNextResponse.current = false;
        return;
      }
      setCharsetIssues(drawnDifferently(data.charset_issues, debouncedTemplateLines));
      setPreviewDiagnostics(data.diagnostics ?? null);
      setPreviewLayers(data.layers ?? null);
      setCanvasIssues(data.canvas_issues ?? []);
      setCanvasError(null);
      // Only the newest request's geometry counts (a superseded answer is dropped).
      if (data.request_seq != null && data.request_seq === geometrySeq.current && data.canvas_geometry) {
        const sent = geometrySent.current;
        setCanvasGeometry({
          byId: Object.fromEntries(data.canvas_geometry.map((entry) => [entry.canvas_id, entry])),
          canvases: sent?.seq === data.request_seq ? sent.canvases : [],
        });
      }

      const hasContent = debouncedCanvases.length > 0 || debouncedTemplateLines.some((line) => line.trim().length > 0);
      if (!hasContent) {
        setPreview(null);
        return;
      }

      const renderedHasContent = data.rendered && data.rendered.trim().length > 0;
      if (!renderedHasContent) {
        setPreview(null);
        return;
      }

      if (preview !== null && preview !== data.rendered) {
        setLastPreview(preview);
        setIsTransitioning(true);
        setPendingPreview(data.rendered);

        // FABLE-2703: one swap at a time, cleared on unmount (it outlived a test
        // into a torn-down window on the clock-skew CI run).
        if (previewSwapRef.current !== null) clearTimeout(previewSwapRef.current);
        previewSwapRef.current = window.setTimeout(() => {
          previewSwapRef.current = null;
          setPreview(data.rendered);
          setIsTransitioning(false);
          setPendingPreview(null);
          if (data.rendered) {
            setLastPreview(data.rendered);
          }
        }, 100);
      } else {
        setPreview(data.rendered);
        if (data.rendered) {
          setLastPreview(data.rendered);
        }
      }
    },
    onError: (error: Error) => {
      // With canvases, a refusal is most likely theirs (a 422 naming the field):
      // the board keeps its last good frame, text and layers alike, and the
      // error says what was not applied (LED-A, #2695). A 422 never blanks it.
      if (debouncedCanvases.length > 0) {
        // The canvas editor reads a 422's field list to point at the canvas
        // and field it names; the message is only the toast's wording of it.
        setCanvasError(
          error instanceof ApiError && Array.isArray(error.detail) ? JSON.stringify(error.detail) : error.message,
        );
        return;
      }
      setPreview(null);
      setCharsetIssues([]);
      setPreviewDiagnostics(null);
      setPreviewLayers(null);
      setCanvasIssues([]);
      setCanvasError(null);
    },
    onSettled: () => {
      // Canvas-only responses have blank rendered text and return early above.
      // Drain edits on every completion, including failures, using the latest
      // mutation closure so queued canvases and board changes are not lost.
      if (needsRePreview.current) {
        needsRePreview.current = false;
        previewMutationRef.current.mutate();
      }
    },
  });

  // Canvas stage A2: arriving on the Canvases surface asks for the stage's geometry
  // when the last render didn't carry it (it is asked for only there); shapes bound
  // to a variable have no box until it comes.
  const wantsStageGeometry = !!pixelBoard && editingSurface === "canvases" && canvases.length > 0;
  useEffect(() => {
    if (!wantsStageGeometry || canvasGeometry) return;
    if (previewMutationRef.current.isPending) needsRePreview.current = true;
    else previewMutationRef.current.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on arriving at the surface
  }, [wantsStageGeometry]);
  // react-query returns a new `previewMutation` object identity on most
  // renders, so it can't be listed directly in the effect's dependency array
  // below without making the debounced-preview effect (and its 200ms
  // setTimeout) re-fire on every render instead of only when the tracked
  // template/alignment/wrap state actually changes. Read the latest mutation
  // through a ref instead — same pattern as lastPreviewRef/liveOutputEnabledRef
  // above.
  const previewMutationRef = useRef(previewMutation);
  previewMutationRef.current = previewMutation;

  // Auto-preview when debounced template lines or alignments change (debounced)
  // Skipped when live mode is on — the live fast path handles preview updates directly.
  // notesWide/notesTall are tracked too so widening a note array re-previews at
  // the new width (issue #2032): a notesTall change already resizes
  // templateLines, but a width change leaves the row count untouched.
  useEffect(() => {
    if (liveOutputEnabled) {
      needsRePreview.current = false;
      if (previewMutationRef.current.isPending) {
        shouldIgnoreNextResponse.current = true;
        previewMutationRef.current.reset();
      } else if (previewMutationRef.current.isError) {
        // A preview that failed before mirroring is not the render behind the
        // hints any more; clear it so its error cannot linger (FABLE-2541 N15).
        previewMutationRef.current.reset();
      }
      return;
    }

    const hasCanvases = debouncedCanvases.length > 0;
    const hasContent = hasCanvases || debouncedTemplateLines.some((line) => line.trim().length > 0);

    if (!hasContent) {
      setPreview(null);
      setPreviewLayers(null);
      setCanvasIssues([]);
      setCanvasError(null);
      needsRePreview.current = false;
      if (previewMutationRef.current.isPending) {
        shouldIgnoreNextResponse.current = true;
        previewMutationRef.current.reset();
      }
      return;
    }

    shouldIgnoreNextResponse.current = false;

    // AI-driven mutations skip the typing-debounce window so the board
    // updates as soon as the model finishes applying its patch.
    const debounceMs = skipNextPreviewDebounceRef.current ? 0 : 200;
    skipNextPreviewDebounceRef.current = false;
    const timeoutId = setTimeout(() => {
      const stillHasContent = hasCanvases || debouncedTemplateLines.some((line) => line.trim().length > 0);

      if (!stillHasContent) {
        setPreview(null);
        shouldIgnoreNextResponse.current = false;
        if (previewMutationRef.current.isPending) {
          shouldIgnoreNextResponse.current = true;
          previewMutationRef.current.reset();
        }
        return;
      }

      if (!previewMutationRef.current.isPending) {
        previewMutationRef.current.mutate();
      } else {
        needsRePreview.current = true;
      }
    }, debounceMs);

    return () => {
      clearTimeout(timeoutId);
      // Also clear transition timeout on cleanup
      if (transitionTimeoutRef.current) {
        clearTimeout(transitionTimeoutRef.current);
        transitionTimeoutRef.current = null;
      }
    };
  }, [
    debouncedTemplateLines,
    debouncedLineAlignments,
    debouncedLineWrapEnabled,
    debouncedCanvases,
    liveOutputEnabled,
    notesWide,
    notesTall,
    gridRows,
    gridCols,
    // Another target board is another character set to check against.
    previewBoardId,
  ]);

  // Track request status for the sending indicator; the fast path below is
  // the only trigger, so enabling Live on an existing preview sends once.
  const liveSendMutation = useMutation({
    mutationFn: (args: Parameters<typeof api.renderTemplateLive>) => api.renderTemplateLive(...args),
  });
  const liveSendMutationRef = useRef(liveSendMutation);
  liveSendMutationRef.current = liveSendMutation;

  // Live edit fast path: single 100ms debounce → single API call → preview + board update.
  // Bypasses the normal double-debounce (150ms + 200ms) and double API call chain.
  // Uses IMMEDIATE state (not debounced) and AbortController to cancel stale requests.
  useEffect(() => {
    if (!liveOutputEnabled) {
      liveCanvasAttemptedRef.current = false;
      if (liveDebounceRef.current) {
        clearTimeout(liveDebounceRef.current);
        liveDebounceRef.current = null;
      }
      if (liveAbortRef.current) {
        liveAbortRef.current.abort();
        liveAbortRef.current = null;
      }
      return;
    }

    // A cancelled fetch may already have written its canvas to the board.
    // Clear removed layers locally while the replacement request is pending.
    if (canvases.length === 0) {
      setPreviewLayers([]);
      setCanvasIssues([]);
      setCanvasError(null);
    }

    const hasContent =
      templateLines.some((line) => line.trim().length > 0) ||
      canvases.length > 0 ||
      lastLiveSentPreview.current !== null ||
      liveCanvasAttemptedRef.current;
    if (!hasContent) {
      if (liveAbortRef.current) {
        liveAbortRef.current.abort();
        liveAbortRef.current = null;
      }
      setPreview(null);
      lastLiveSentPreview.current = null;
      return;
    }

    if (liveDebounceRef.current) {
      clearTimeout(liveDebounceRef.current);
    }

    liveDebounceRef.current = setTimeout(async () => {
      if (liveAbortRef.current) {
        liveAbortRef.current.abort();
      }

      const controller = new AbortController();
      liveAbortRef.current = controller;

      try {
        const { cleanedLines, metadata } = processLinesWithPrefixes(templateLines, lineAlignments, lineWrapEnabled);

        if (canvases.length > 0) liveCanvasAttemptedRef.current = true;
        const data = await liveSendMutationRef.current.mutateAsync([
          cleanedLines,
          selectedBoardId || undefined,
          metadata,
          deviceType,
          notesWide,
          notesTall,
          controller.signal,
          panelGrid,
          {
            overrideSilence: liveOverrideSilence,
            canvases,
            // Web 2.10: a page with formulas takes their values from this
            // render, the only one per edit while mirroring (FABLE-2541 M2).
            // A canvas page's line report drives its overflow card (LED-A).
            diagnostics:
              canvases.length > 0 ||
              templateHasFormula(cleanedLines) ||
              cleanedLines.some((line) => line.includes("{{")),
          },
        ]);

        if (controller.signal.aborted) return;

        setPreviewDiagnostics(data.diagnostics ?? null);
        setPreviewLayers(data.layers ?? null);
        setCanvasIssues(data.canvas_issues ?? []);
        setCanvasError(null);
        setPreview(data.rendered);
        if (data.rendered) {
          setLastPreview(data.rendered);
        }
        // Remember the rendered content even during silence, so deleting
        // the final content can still render an explicitly empty page.
        lastLiveSentPreview.current = data.rendered;
        setLiveSilenced((previous) => data.silenced === true || (liveOverrideSilence && previous));
        if (data.sent_to_board) {
          // Broadcast to the Home page (same tab and other tabs) so navigating
          // there shows this content — only a frame the board really shows.
          queryClient.setQueryData(["liveOutputMessage"], data.rendered);
          writeLiveOutputMessage(data.rendered);
        } else if (data.silenced && queryClient.getQueryData(["liveOutputMessage"]) != null) {
          // A frame primed before silence was known: take the claim back.
          queryClient.setQueryData(["liveOutputMessage"], null);
          writeLiveOutputMessage(null);
        }
      } catch (error) {
        if (
          controller.signal.aborted ||
          liveAbortRef.current !== controller ||
          (error instanceof DOMException && error.name === "AbortError")
        ) {
          return;
        }
        console.error("[LiveFastPath] Error:", error);
        toast.error(t("toastLiveSendFailed"));
      }
    }, 100);

    return () => {
      if (liveDebounceRef.current) {
        clearTimeout(liveDebounceRef.current);
      }
      if (liveAbortRef.current) {
        liveAbortRef.current.abort();
        liveAbortRef.current = null;
      }
    };
  }, [
    liveOutputEnabled,
    canvases,
    templateLines,
    lineAlignments,
    lineWrapEnabled,
    selectedBoardId,
    deviceType,
    notesWide,
    notesTall,
    panelGrid,
    queryClient,
    // Choosing "Send to board anyway" re-sends the current preview at once.
    liveOverrideSilence,
    t,
  ]);

  // Draw mode: a committed stroke is applied straight to the editor's live
  // ProseMirror doc (one undo step), which fires onChange -> setTemplateLines
  // on its own — no separate setTemplateLines call needed here. Painted rows
  // are positional, so force left alignment + wrap off so the client-side
  // preview composition below (and the server render on save) don't
  // reinterpret the painted cells.
  const handleStrokeCommit = useCallback(
    (cells: StrokeCell[]) => {
      setStrokePreviewCells([]);
      const rows = tipTapRef.current?.applyStroke(cells, drawBrush) ?? [];
      if (rows.length === 0) return;
      // Capture the pre-stroke metadata so undoing this stroke can restore
      // it; a new stroke also invalidates any redoable strokes (the editor's
      // redo stack is cleared by the new doc change).
      const hist = strokeMetaHistoryRef.current;
      hist.done.push({
        rows,
        alignments: rows.map((r) => lineAlignmentsRef.current[r] ?? "left"),
        wraps: rows.map((r) => lineWrapEnabledRef.current[r] ?? false),
      });
      hist.undone = [];
      // Painted lines are positional: force left alignment + wrap off.
      setLineAlignments((prev) => {
        const next = [...prev];
        for (const r of rows) next[r] = "left";
        return next;
      });
      setLineWrapEnabled((prev) => {
        const next = [...prev];
        for (const r of rows) next[r] = false;
        return next;
      });
    },
    [drawBrush],
  );

  // Undo/redo crossed a paint-stroke boundary in the editor's history: the
  // editor already rewound/reapplied the ProseMirror doc — mirror that onto
  // the alignment/wrap metadata the stroke commit force-overwrote.
  const handleDrawHistoryEvent = useCallback((event: DrawHistoryEvent) => {
    if (!event.stroke) return;
    const hist = strokeMetaHistoryRef.current;
    const replaced = (entry: StrokeMetaSnapshot | undefined) => {
      if (!entry?.replace) return false;
      const meta = event.action === "undo" ? entry.replace.before : entry.replace.after;
      // After this transaction's change callback, whose row splicing would win otherwise.
      queueMicrotask(() => {
        setTemplateLines(meta.lines);
        setLineAlignments(meta.alignments);
        setLineWrapEnabled(meta.wraps);
      });
      return true;
    };
    if (event.action === "undo") {
      const entry = hist.done.pop();
      if (!entry) return;
      hist.undone.push(entry);
      if (replaced(entry)) return;
      setLineAlignments((prev) => {
        const next = [...prev];
        entry.rows.forEach((r, i) => {
          next[r] = entry.alignments[i] ?? "left";
        });
        return next;
      });
      setLineWrapEnabled((prev) => {
        const next = [...prev];
        entry.rows.forEach((r, i) => {
          next[r] = entry.wraps[i] ?? false;
        });
        return next;
      });
    } else {
      const entry = hist.undone.pop();
      if (!entry) return;
      hist.done.push(entry);
      if (replaced(entry)) return;
      setLineAlignments((prev) => {
        const next = [...prev];
        for (const r of entry.rows) next[r] = "left";
        return next;
      });
      setLineWrapEnabled((prev) => {
        const next = [...prev];
        for (const r of entry.rows) next[r] = false;
        return next;
      });
    }
  }, []);

  // Draw-mode preview composition (client-side, instant — no server
  // round-trip for painted rows). Falls back to the server-rendered preview
  // for rows that aren't locally renderable (dynamic content, non-left
  // alignment, or wrap enabled).
  const drawPreviewMessage = useMemo(() => {
    if (!drawMode) return null;
    const serverLines = (preview ?? lastPreview ?? "").split("\n");
    const strokeByRow = new Map<number, CellPaint[]>();
    const strokeCell = brushToCell(drawBrush);
    for (const c of strokePreviewCells) {
      const arr = strokeByRow.get(c.row) ?? [];
      arr.push({ col: c.col, cell: strokeCell });
      strokeByRow.set(c.row, arr);
    }
    const out: string[] = [];
    for (let r = 0; r < dims.rows; r++) {
      const tpl = templateLines[r] ?? "";
      const strokePaints = strokeByRow.get(r);
      const isLocallyRenderable =
        isPositionalLine(tpl) && (lineAlignments[r] ?? "left") === "left" && !(lineWrapEnabled[r] ?? false);
      if (strokePaints) {
        // Preview exactly what committing this stroke will produce
        // (including variable stripping + left alignment).
        out.push(renderPositionalLine(paintLine(tpl, strokePaints, dims.cols)));
      } else if (isLocallyRenderable) {
        out.push(renderPositionalLine(tpl));
      } else {
        out.push(serverLines[r] ?? "");
      }
    }
    return out.join("\n");
  }, [
    drawMode,
    strokePreviewCells,
    drawBrush,
    templateLines,
    lineAlignments,
    lineWrapEnabled,
    preview,
    lastPreview,
    dims.rows,
    dims.cols,
  ]);

  // The `?` shortcut list (slice 2.7): one open state for the header button,
  // the toolbar-row hint and the `?` key. It hangs from the Template heading,
  // in the template column (07 `57:27771`; DD-W30).
  const shortcutList = useEditorShortcutList();
  const templateHeadingRef = useRef<HTMLDivElement>(null);
  // FABLE-2691 M2: whether the rich card's header (the size container the switch
  // queries) has its 420 px for Names | Values. Measured, not a breakpoint: from
  // 1280 to 1339 the header was under it and the switch had no home at all.
  const [templateTitleEl, setTemplateTitleEl] = useState<HTMLDivElement | null>(null);
  const setTemplateTitleElement = useCallback((el: HTMLDivElement | null) => {
    templateHeadingRef.current = el;
    setTemplateTitleEl(el);
  }, []);
  const [chipsHeaderFits, setChipsHeaderFits] = useState(false);
  useLayoutEffect(() => {
    const header = templateTitleEl?.closest<HTMLElement>('[class~="@container/card-header"]');
    if (!header) {
      setChipsHeaderFits(false);
      return;
    }
    // The container query's width is the content box, inside the header's padding.
    const measure = () => {
      const style = getComputedStyle(header);
      const content = header.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      setChipsHeaderFits(content >= CHIPS_HEADER_MIN);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, [templateTitleEl]);
  // F7-3 (481:79121): one test decides both switches. From 1280 each is in its
  // header only if BOTH headers hold theirs; if either cannot, neither does and
  // View has both groups (Preview data, then Chips show).
  const [previewHeaderFits, setPreviewHeaderFits] = useState(false);
  // L8-5: an LED page has no Names | Values, so only the preview's header decides.
  const switchesInHeader = switchesFromWidth && (chipsHeaderFits || !!editorCharset) && previewHeaderFits;
  const switchesInMenu = !switchesInHeader && !chipsInMore;
  const templateCardAnchorRef = useRef<HTMLDivElement>(null);
  const shortcutListProps = {
    state: shortcutList,
    // Hidden on a pixel board's Canvases surface: the kit then hangs the list
    // from the trigger that opened it (or its gutter on touch).
    // In the rich editor the title sits inside the card's padding, so the list
    // hangs from the card's header row at its left edge, right of any band
    // gutter (templateCardAnchorRef); the card stays while drawing (X-6).
    anchorRef:
      pixelBoard && editingSurface !== "text"
        ? undefined
        : editorMode === "rich" && !baselineDisplay && !editorCharset
          ? templateCardAnchorRef
          : templateHeadingRef,
    // Only a split-flap preview can bind BoardViewport's keys; an LED board
    // previews through DevicePreview (draw mode always paints flaps).
    boardViewport: previewBindsBoardViewportKeys({ ledPreview: !drawMode && isLedModel(previewModel) }),
  };
  // The toolbar row: the rich tools (fine pointer), the Explorer toggle's place
  // and "? All shortcuts" (≥ 1024 px, any pointer). Where it shows, its hint is
  // the list's one entry, so `?` opens the list from there (D5, UX-1-6).
  const toolbarRowShown = !useTouchToolbar || !dockedPreview;
  // Only at the moment it opens: a list already open (from More) stays the same
  // popup, with its focus, when a resize brings the row in.
  const [shortcutOpenedFrom, setShortcutOpenedFrom] = useState(shortcutList.openFrom);
  if (shortcutList.openFrom !== shortcutOpenedFrom) {
    setShortcutOpenedFrom(shortcutList.openFrom);
    if (shortcutOpenedFrom === null && shortcutList.openFrom === "header" && toolbarRowShown) {
      shortcutList.setOpenFrom("hint");
    }
  }
  // The rich editor (lazy) portals its toolbar into the chrome's toolbar row:
  // the row keeps that height from the first paint (BB-E-32).
  const richToolbarExpected = !useTouchToolbar && editorMode === "rich" && !baselineDisplay && !editorCharset;
  // X-6: Draw and Plain hold the toolbar box where the rich tools drew it, so
  // entering either moves nothing: the box keeps the rich toolbar's last width
  // and height, and the draw palette or the plain tools sit inside it.
  const [heldToolbar, setHeldToolbar] = useState<{ width: number; height: number } | null>(null);
  const holdToolbar = drawMode || editorMode === "plain";
  useEffect(() => {
    if (!toolbarContainer || holdToolbar || !richToolbarExpected) return;
    const measure = () => {
      const { width, height } = toolbarContainer.getBoundingClientRect();
      if (width > 0) setHeldToolbar({ width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(toolbarContainer);
    return () => observer.disconnect();
  }, [toolbarContainer, holdToolbar, richToolbarExpected]);
  // The rich editor's card has a square top for a header to sit on (UX-3-3).
  const templateCardHeader = editorMode === "rich" && !baselineDisplay && !editorCharset;
  // The Plain editor (not an unknown display's plain field) holds the rich card's place (X-6).
  const plainCard = editorMode === "plain" && !baselineDisplay;
  // "Template" and Rich | Plain: the rich editor's card title, or the row above
  // the plain and LED editors. Also the shortcut list's anchor.
  const templateTitle = (
    <Flex
      ref={setTemplateTitleElement}
      data-slot="page-editor-template-title"
      align="center"
      gap="2"
      // In the card the title keeps its width and the count truncates first (Den TV, 1440).
      className={cn(templateCardHeader || plainCard ? "shrink-0" : "w-full min-w-0 justify-between")}
    >
      <label htmlFor="page-template-plain" className="text-sm font-semibold">
        {baselineDisplay ? tTouch("plainTemplate") : t("templateLabel")}
      </label>
      <Flex
        align="center"
        role="group"
        aria-label={t("editorModeAriaLabel")}
        className="border rounded-md overflow-hidden"
        // F6-8: one Tab stop, the arrows inside (as the toolbar).
        onKeyDown={onRovingKeyDown}
      >
        <Button
          size="sm"
          variant="ghost"
          onClick={() => handleEditorModeChange("rich")}
          className={`h-7 pointer-coarse:h-11 px-3 text-[11px] rounded-none ${editorMode === "rich" ? "bg-primary text-primary-foreground hover:bg-primary/85 hover:text-primary-foreground" : ""}`}
          disabled={baselineDisplay}
          aria-pressed={!baselineDisplay && editorMode === "rich"}
          tabIndex={rovingTabIndex(!baselineDisplay && editorMode === "rich")}
        >
          {t("richEditor")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => handleEditorModeChange("plain")}
          className={`h-7 pointer-coarse:h-11 px-3 text-[11px] rounded-none ${editorMode === "plain" ? "bg-primary text-primary-foreground hover:bg-primary/85 hover:text-primary-foreground" : ""}`}
          aria-pressed={baselineDisplay || editorMode === "plain"}
          tabIndex={rovingTabIndex(baselineDisplay || editorMode === "plain")}
        >
          {t("plainEditor")}
        </Button>
      </Flex>
      {/* F6-6: in the Template header from 1280 only, as the segments; the "{}"
          toggle the switch draws in a narrow header is gone (its home is View). */}
      {!baselineDisplay && switchesInHeader && <ChipsShowSwitch plain={editorMode === "plain"} placed />}
      {/* X-6: the syntax notes are one "?" away, not four bullet lines under the field;
        after Rich | Plain, so the switch sits where the rich card has it (Y-5). */}
      {plainCard && (
        <Popover>
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <Button size="icon-sm" variant="ghost" className="rounded-full" aria-label={tPlain("syntaxTitle")}>
                  <CircleHelp aria-hidden="true" />
                </Button>
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent>{tPlain("syntaxTitle")}</TooltipContent>
          </Tooltip>
          <PopoverContent label={tPlain("syntaxTitle")} className="w-80 p-3">
            <Stack gap="2">
              <Text as="p" size="sm" weight="semibold">
                {tPlain("syntaxTitle")}
              </Text>
              <PlainSyntaxHelp boardWidth={dims.cols} />
            </Stack>
          </PopoverContent>
        </Popover>
      )}
    </Flex>
  );

  // F6-5 (474:78212): while drawing, the caption takes the template ruler row's
  // box (the column numbers give way), so nothing moves. Measured once on entry.
  // FABLE-2691: a finger taps, and the way out of Draw there is Done, not Esc.
  const coarseDrawing = useMediaQuery("(pointer: coarse)");
  const [drawRulerBox, setDrawRulerBox] = useState<{ top: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const card = richTemplateContainerRef.current;
    // The rich editor's column ruler (1 · 10 · 20 · 30 · 34): its numbers' box.
    // Kit ask for W8-A: a data-slot on the ruler row itself.
    const ruler = drawMode ? card?.querySelector<HTMLElement>('[data-testid="template-ruler"]')?.parentElement : null;
    if (!card || !ruler) {
      setDrawRulerBox(null);
      return;
    }
    const outer = card.getBoundingClientRect();
    const box = ruler.getBoundingClientRect();
    if (box.height <= 0) return setDrawRulerBox(null);
    setDrawRulerBox({ top: box.top - outer.top, height: box.height });
  }, [drawMode]);

  // Keyboard shortcuts while drawing: Esc exits; undo/redo work even though
  // the editor itself is visually hidden (and thus not focused) in draw mode.
  useEffect(() => {
    if (!drawMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      // Keys come from the shortcut registry the `?` list reads (slice 2.7).
      if (matchesShortcut(e, EDITOR_SHORTCUTS.exitDrawMode)) {
        setDrawMode(false);
        // The palette unmounts with Draw: focus lands on the Draw toggle, not <body> (FABLE-2682).
        requestAnimationFrame(() => {
          const active = document.activeElement;
          if (!active || active === document.body)
            document.querySelector<HTMLElement>('[data-testid="draw-mode-toggle"]')?.focus();
        });
        return;
      }
      if (matchesShortcut(e, EDITOR_SHORTCUTS.undo)) {
        e.preventDefault();
        tipTapRef.current?.undo();
      } else if (matchesShortcut(e, EDITOR_SHORTCUTS.redo)) {
        e.preventDefault();
        tipTapRef.current?.redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawMode]);

  // One history for the page's canvases (canvas stage R1): every canvases change,
  // whatever control made it, is recorded here — stage drags and fields, the
  // interim pad's strokes, a shape row's typing (600 ms bursts), Source JSON,
  // add / rename / delete, Flow around. Zoom, pan, tool and selection are not steps.
  const canvasesRef = useRef(canvases);
  canvasesRef.current = canvases;
  // The template lines as of each render: Flow around from Text is one canvas step
  // only while nothing has been typed since (FABLE-2702, 507:81864).
  const flowLinesRef = useRef(templateLines);
  flowLinesRef.current = templateLines;
  const typingKeys = useRef({ ids: new WeakMap<Element, number>(), next: 0 });
  const commitCanvases = (next: Canvas[], options: CanvasChangeOptions & { kind?: "flow" } = {}) => {
    const before = canvasesRef.current;
    if (next === before) return;
    let { key, burstMs } = options;
    // B: while a text is being typed, everything up to its commit is the one step it began.
    if (!key && textEditRef.current) {
      key = textEditRef.current.key;
      burstMs = undefined;
    }
    // A field's burst of typing is one step (the 600 ms rule).
    const focused = typeof document === "undefined" ? null : document.activeElement;
    if (!key && focused && isTypingField(focused)) {
      let id = typingKeys.current.ids.get(focused);
      if (id === undefined) {
        id = ++typingKeys.current.next;
        typingKeys.current.ids.set(focused, id);
      }
      key = `type:${id}`;
      burstMs = TYPING_BURST_MS;
    }
    const { activeId, selected, shapeIndex } = stageRef.current;
    canvasHistory.record({
      before,
      selection: { activeId, selected, shapeIndex: shapeIndex ?? null },
      after: next,
      key,
      burstMs,
      kind: options.kind,
      lines: options.kind ? flowLinesRef.current : undefined,
    });
    canvasesRef.current = next;
    setCanvases(next);
  };
  const restoreCanvases = (restore: { canvases: Canvas[]; selection: StageSelection } | null) => {
    if (!restore) return;
    canvasesRef.current = restore.canvases;
    setCanvases(restore.canvases);
    setStage((current) => ({
      activeId: restore.selection.activeId ?? current.activeId,
      selected: restore.selection.selected,
      activated: true,
      // A2: the shape that was selected comes back with the step.
      shapeIndex: restore.selection.shapeIndex ?? null,
    }));
  };
  const undoCanvases = () => {
    const { activeId, selected, shapeIndex } = stageRef.current;
    restoreCanvases(canvasHistory.undo(canvasesRef.current, { activeId, selected, shapeIndex: shapeIndex ?? null }));
  };
  const redoCanvases = () => {
    const { activeId, selected, shapeIndex } = stageRef.current;
    restoreCanvases(canvasHistory.redo(canvasesRef.current, { activeId, selected, shapeIndex: shapeIndex ?? null }));
  };
  const flowAround = (id: string) => {
    commitCanvases(
      canvasesRef.current.map((item) => (item.id === id ? { ...item, text: "flow" as const } : item)),
      { kind: "flow" },
    );
    // FABLE-2703: the link goes with the line; the caret goes back to the template
    // (the LED editor's, on the Text surface the link is on).
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>('[data-slot="charset-editor-host"] [contenteditable="true"]')?.focus(),
    );
  };
  const onPanelCanvasesChange = (next: Canvas[], options?: CanvasChangeOptions) => commitCanvases(next, options);
  // On the Canvases surface Ctrl/⌘+Z and Shift+Z go to the canvases history, never
  // to the template editor (hidden there, it may still hold focus). A field keeps
  // its own undo; the stage's own keys reach this same history.
  const canvasesSurface = !!pixelBoard && editingSurface === "canvases";
  const historyKeys = useRef({ undoCanvases, redoCanvases, peek: canvasHistory.peek });
  historyKeys.current = { undoCanvases, redoCanvases, peek: canvasHistory.peek };
  useEffect(() => {
    if (!pixelBoard) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const undo = matchesShortcut(e, EDITOR_SHORTCUTS.undo);
      const redo = matchesShortcut(e, EDITOR_SHORTCUTS.redo);
      if (!undo && !redo) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      // On the Text surface the template's own Ctrl+Z stays its own, but right after
      // Flow around (nothing typed since) the first Ctrl+Z is that step's (507:81864).
      const { undo: last, redo: next } = historyKeys.current.peek();
      const step = redo ? next : last;
      const flowStep =
        step?.kind === "flow" && step.lines === flowLinesRef.current && step.after === canvasesRef.current;
      if (!canvasesSurface && !flowStep) return;
      e.preventDefault();
      e.stopPropagation();
      if (redo) historyKeys.current.redoCanvases();
      else historyKeys.current.undoCanvases();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [pixelBoard, canvasesSurface]);
  // A prompt goes when the canvases or the selection change under it: it answers for
  // one shape as it was, never for whatever shape now sits at its index.
  useEffect(() => {
    if (boundPrompt && !promptApplies(boundPrompt, canvases, stage)) setBoundPrompt(null);
  }, [boundPrompt, canvases, stage]);
  useEffect(() => {
    if (keepInspectorExpanded.current) keepInspectorExpanded.current = false;
    else setInspectorExpanded(false);
  }, [stage.shapeIndex, stage.activeId]);
  // The stage's active canvas is one of the page's (or none).
  useEffect(() => {
    if (stage.activeId && canvases.some((c) => c.id === stage.activeId)) return;
    const first = canvases[0]?.id ?? null;
    if (first !== stage.activeId) setStage((current) => ({ ...current, activeId: first, selected: false }));
  }, [canvases, stage.activeId]);
  if (matchPendingId && !canvases.some((c) => c.id === matchPendingId)) setMatchPendingId(null);
  // FABLE-2702: the lines as the board draws them (alignment applied), for where a
  // new canvas goes and what a Hide canvas covers. Not the hub's render: it blanks
  // the cells a Hide canvas covers.
  const boardLines = useMemo<CanvasBoardLine[]>(
    () => templateLines.map((text, index) => ({ text, alignment: lineAlignments[index] ?? "left" })),
    [templateLines, lineAlignments],
  );

  /** The page as the editor holds it now, for Export (UX-1-4); the saved page fills what the editor doesn't edit. */
  const currentShareContent = (): Record<string, unknown> => {
    const { cleanedLines, metadata } = processLinesWithPrefixes(templateLines, lineAlignments, lineWrapEnabled);
    return {
      ...existingPage,
      name: name.trim() || untitledName,
      type: existingPage?.type ?? "template",
      device_type: deviceType,
      template: cleanedLines,
      line_metadata: metadata,
      transition_strategy: transitionStrategy,
      ...geometryFields(deviceType, notesWide, notesTall, panelGrid),
      canvases: canvases.length > 0 ? canvases : undefined,
      duration_seconds: durationRef.current,
    };
  };

  // Compact editors keep Save and Show now in the bar. Secondary actions
  // share their original handlers/dialogs between desktop chrome and More.
  // The page transition choices: a radio list in the dock's More (the desktop
  // Inspector's Page tab has its own, D6).
  const transitionRadioGroup = (
    <DropdownMenuRadioGroup
      value={transitionStrategy ?? TRANSITION_INHERIT}
      onValueChange={(value) => setTransitionStrategy(value === TRANSITION_INHERIT ? null : String(value))}
    >
      {/* Base UI's MenuRadioItem defaults closeOnClick to
       *  false; without this the menu stays open after a
       *  pick and its inert backdrop swallows clicks on
       *  Save. Picking a transition is a one-shot choice,
       *  so every item closes the menu. */}
      <DropdownMenuRadioItem value={TRANSITION_INHERIT} className="text-xs" closeOnClick>
        {t("transitionUseDisplayTransition")}
      </DropdownMenuRadioItem>
      <DropdownMenuLabel className="text-[11px] text-muted-foreground">{t("transitionBuiltInGroup")}</DropdownMenuLabel>
      {BUILT_IN_TRANSITIONS.map((strategy) => (
        <DropdownMenuRadioItem key={strategy.value} value={strategy.value} className="text-xs" closeOnClick>
          {tTransitions(`strategies.${strategy.labelKey}.label`)}
        </DropdownMenuRadioItem>
      ))}
      {transitionPlugins.length > 0 && (
        <DropdownMenuLabel className="text-[11px] text-muted-foreground">
          {t("transitionPluginsGroup")}
        </DropdownMenuLabel>
      )}
      {transitionPlugins.map((plugin) => (
        <DropdownMenuRadioItem
          key={plugin.id}
          value={`${PLUGIN_STRATEGY_PREFIX}${plugin.id}`}
          className="text-xs"
          closeOnClick
        >
          {plugin.name}
        </DropdownMenuRadioItem>
      ))}
      {unknownPluginStrategy && (
        <DropdownMenuRadioItem value={transitionStrategy!} className="text-xs" closeOnClick>
          {unknownPluginStrategy}
        </DropdownMenuRadioItem>
      )}
    </DropdownMenuRadioGroup>
  );
  const openExport = () => {
    setExportShareString(encodePageShareString(currentShareContent()));
    setExportOpen(true);
  };
  // ≥ 1024 the header's one secondary action; below, Export is a More row (W-12).
  const secondaryActions = (
    <TooltipProvider skipDelayDuration={0}>
      <Flex align="center" gap="1.5" className="flex-wrap">
        {/* Export ▾: on every page, saved or not, and it exports the editor's
            current content, as Docs does (UX-1-4). Import from board… moved here
            from the template toolbar (X-7, 07c 435:58992), so the trigger is named
            "Export or import" (FABLE-2681 S1). 1024–1279: icon + tooltip (D8). */}
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="secondary"
                  size="lg"
                  className={cn("gap-1.5", compactHeader ? "px-3" : "px-4 text-sm")}
                  aria-label={t("exportOrImport")}
                >
                  <Upload className="h-3.5 w-3.5" />
                  {!compactHeader && t("exportPage")}
                  <ChevronDown aria-hidden className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>
              <Text>{t("exportOrImport")}</Text>
            </TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end" className="w-80">
            <DropdownMenuItem onClick={openExport}>
              <Upload aria-hidden className="size-4" />
              {t("exportPageItem")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setImportOpen(true)} className="items-start">
              <Download aria-hidden className="mt-0.5 size-4" />
              <Stack gap="0.5">
                <Text as="span" size="sm">
                  {t("importFromBoard")}
                </Text>
                <Text as="span" size="xs" tone="muted">
                  {t("importFromBoardHint", { board: previewBoard?.name ?? tTouch("thisDisplay") })}
                </Text>
              </Stack>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </Flex>
    </TooltipProvider>
  );

  // F6-4: the library's delete confirmation, so a page that is showing names its
  // board and offers Stop showing and delete here too (#2690's DeletePageDialog).
  const deleteDialog = pageId ? (
    <DeletePageDialog
      page={{ id: pageId, name: existingPage?.name || name.trim() || untitledName }}
      open={deleteOpen}
      onOpenChange={setDeleteOpen}
      showing={pageShowing}
      expectedRevision={seededRevisionRef.current}
      onDeleted={handleDeleted}
    />
  ) : null;
  // The header's mono meta line (BB-E-13, Figma 53:137378): "Flagship 22 × 6 ·
  // Kitchen · Live on Kitchen · Saved 2 min ago". D6 (DD-W158): it is the one
  // place for the save state — Unsaved changes → Saving draft… → Draft saved
  // 6:15 AM on every saved page, live or not, since autosave keeps every one's
  // edits in the hub draft (X-2); Saved 2 min ago once saved — with relative
  // times (UX-1-3).
  const now = useNow();
  const editTime = (at: Date | string) =>
    formatEditTime(at, {
      locale,
      now,
      words: {
        justNow: () => tHeader("justNow"),
        minutesAgo: (count) => tHeader("minutesAgo", { count }),
        yesterday: (time) => tHeader("yesterday", { time }),
      },
    });
  const savedStamp = existingPage?.updated_at ?? existingPage?.created_at;
  const lastSaved = savedAt ?? (savedStamp ? new Date(savedStamp) : null);
  const stateAt: Date | string | null = !pageId
    ? null
    : saveMutation.isPending || draftState?.savingDraft
      ? null
      : draftState?.draftSavedAt
        ? draftState.draftSavedAt
        : hasUnsavedChanges
          ? null
          : lastSaved;
  // `timed: false` is the phone's line under the name (DD-W166): the state without its time.
  const saveStateText = (timed: boolean) =>
    saveMutation.isPending
      ? tHeader("saving")
      : !pageId
        ? tHeader("unsaved")
        : draftState?.savingDraft
          ? tHeader("savingDraft")
          : draftState?.draftSavedAt
            ? timed
              ? tHeader("draftSaved", { time: editTime(draftState.draftSavedAt) })
              : tPhone("draftSaved")
            : hasUnsavedChanges
              ? tHeader("unsavedChanges")
              : lastSaved
                ? timed
                  ? tHeader("saved", { time: editTime(lastSaved) })
                  : tPhone("saved")
                : "";
  const saveStateLabel = saveStateText(true);
  // The dirty compare is the one Unsaved changes uses (#2684 Y-2): nothing it counts, nothing to save.
  // Set after each commit, never during render; a key or a click always follows one.
  useEffect(() => {
    alreadySavedRef.current = () => {
      if (!pageId || hasUnsavedChanges || !savedSnapshot) return false;
      // One toast however often it is pressed (review of #2688).
      toast.info(lastSaved ? tHeader("alreadySaved", { time: editTime(lastSaved) }) : tHeader("alreadySavedNoTime"), {
        id: "already-saved",
      });
      return true;
    };
  });
  const geometryMeta = boardMeta(previewBoard ?? undefined, {
    deviceType,
    notesWide,
    notesTall,
    gridRows: gridRows ?? undefined,
    gridCols: gridCols ?? undefined,
  });
  const restoredNotice = !pageId && draftRestored;
  // F7-4 (d): a new page's meta is the one it has once saved, in that order:
  // "Flagship 22 × 6 · Kitchen · Unsaved" becomes "Flagship 22 × 6 · Kitchen · Saved".
  const headerMeta = (
    pageId
      ? // FABLE-2652 §3.2: "Live on Den TV (Panel)" already names the board.
        [geometryMeta, previewBoard?.name !== draftState?.liveBoardMeta && previewBoard?.name, draftState?.live]
      : [geometryMeta, previewBoard?.name]
  )
    .filter(Boolean)
    .join(" · ");
  // The save/draft state never truncates: it carries "Draft restored · Discard".
  // F7-2: a restored new page's state is the notice, "Restored what you were typing", with Start fresh after it.
  const headerState = draftState?.label ?? (restoredNotice ? tHeader("restoredTyping") : saveStateLabel);
  const headerStateTitle = !draftState?.label && stateAt ? editTimeTitle(stateAt, locale) : undefined;
  // Under the name on a phone: no time, which never fits; the timed state and the
  // full timestamp are its title and the first line of the dock's More.
  const phoneSaveState = draftState?.label ?? (restoredNotice ? tHeader("restoredTyping") : saveStateText(false));
  // Y-9 (Figma 453:74799): "Live on Kitchen · until 4:00 PM", "Scheduled · Draft saved",
  // "Not scheduled · Saved". The tail is the save state whenever there is one to say
  // beyond Saved; otherwise when the page shows (the until, the schedule's window).
  const plainSaved =
    !draftState?.label && !!pageId && !hasUnsavedChanges && !stateIsBusy() && !draftState?.draftSavedAt;
  function stateIsBusy() {
    return saveMutation.isPending || !!draftState?.savingDraft;
  }
  const phoneLine = pageId ? draftState?.phoneLine : undefined;
  const phoneTail = phoneLine && plainSaved ? (phoneLine.detail ?? phoneSaveState) : phoneSaveState;
  const phoneState = phoneLine ? (
    <>
      <Text
        as="span"
        size="xs"
        weight="semibold"
        data-testid="page-editor-state-lead"
        className={cn("font-sans", phoneLine.live ? "text-success" : "text-foreground")}
      >
        {phoneLine.lead}
      </Text>
      {phoneTail ? ` · ${phoneTail}` : ""}
    </>
  ) : (
    phoneSaveState
  );
  const phoneStateTitle = draftState?.label
    ? undefined
    : [saveStateLabel, headerStateTitle].filter(Boolean).join(" · ") || undefined;

  // Web 2.10 (04c): formula values, Live/Sample/Missing, Inspect and the
  // docked formula workbench. Inert for canvases and plain-text-only boards.
  const formulaIdeTarget = useMemo(() => {
    if (baselineDisplay || debouncedCanvases.length > 0) return null;
    if (!debouncedTemplateLines.some((line) => line.trim().length > 0)) return null;
    const { cleanedLines, metadata } = processLinesWithPrefixes(
      debouncedTemplateLines,
      debouncedLineAlignments,
      debouncedLineWrapEnabled,
    );
    return {
      template: cleanedLines,
      lineMetadata: metadata,
      deviceType,
      notesWide,
      notesTall,
      grid: panelGrid,
      boardId: previewBoardId,
    };
  }, [
    baselineDisplay,
    debouncedCanvases,
    debouncedTemplateLines,
    debouncedLineAlignments,
    debouncedLineWrapEnabled,
    deviceType,
    notesWide,
    notesTall,
    panelGrid,
    previewBoardId,
  ]);
  // The board a formula renders against even while the template is empty (FABLE-2685 M4).
  const formulaIdeBoard = useMemo(
    () => ({ deviceType, notesWide, notesTall, grid: panelGrid, boardId: previewBoardId, rows: dims.rows }),
    [deviceType, notesWide, notesTall, panelGrid, previewBoardId, dims.rows],
  );
  const formulaIde = useFormulaIde({
    target: formulaIdeTarget,
    board: formulaIdeBoard,
    live: {
      diagnostics: previewDiagnostics,
      lines: (preview ?? "").split("\n"),
      // While mirroring the live render is the one behind the hints (N15).
      failed: !liveOutputEnabled && previewMutation.isError,
    },
    available: !baselineDisplay && debouncedCanvases.length === 0,
    desktop: !dockedPreview,
    mirroring: liveOutputEnabled,
    stopMirroring: () => changeMirroring(false),
    boardCols: dims.cols,
    // Z-4: "Sample data · not what Kitchen has now", "Live data · as of 9:55 AM".
    boardName: previewBoard?.name ?? null,
    liveAt: previewMutation.submittedAt || null,
    // Review of #2688 M5: every two-column width keeps the caption line (768 px and up).
    // F6-5 (474:78212): one caption builder at every width, the phone too: the
    // same lead ("Live data · as of …") and the same zoom words.
    captionReserved: true,
    // L8-2: an LED page with canvases keeps "Live data · as of" under its board.
    keepCaption: !baselineDisplay && !!pixelBoard,
    editTemplateLine: (index, edit) => {
      setTemplateInputStarted(true);
      setTemplateLines((lines) => lines.map((line, i) => (i === index ? edit(line) : line)));
    },
  });
  // The preview's board colour: in the new page's target popover and the phone
  // dock's More (a saved page's pane has it in View, D3).
  const boardColorSwatches = (
    <Flex align="center" gap="1.5" className="shrink-0 pointer-coarse:gap-3">
      <button
        onClick={() => setPreviewBoardColor("black")}
        aria-label={t("previewAsBlack")}
        aria-pressed={effectiveBoardColor === "black"}
        className={`size-6 pointer-coarse:size-11 rounded-full border-2 bg-board-surface-dark transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
          effectiveBoardColor === "black"
            ? "border-primary ring-1 ring-primary/30"
            : "border-border hover:border-muted-foreground"
        }`}
      />
      <button
        onClick={() => setPreviewBoardColor("white")}
        aria-label={t("previewAsWhite")}
        aria-pressed={effectiveBoardColor === "white"}
        className={`size-6 pointer-coarse:size-11 rounded-full border-2 bg-board-surface-light transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
          effectiveBoardColor === "white"
            ? "border-primary ring-1 ring-primary/30"
            : "border-border hover:border-muted-foreground"
        }`}
      />
    </Flex>
  );
  const boardColorControl = (
    <Flex align="center" gap="1.5" className="shrink-0">
      <Text as="span" size="xs" tone="muted" className="mr-0.5">
        {t("boardColorLabel")}
      </Text>
      {boardColorSwatches}
    </Flex>
  );
  // The dock's More (W-12, Figma 07c "More · phone (W4-C)"): kit ListRows in
  // labelled groups. Preview: data, time, board colour, Mirror. Page: the
  // page's actions. Delete page… last, alone, in the Inspector's words.
  const mirrorMoreContent = (
    <Stack gap="2" data-testid="editor-more">
      {/* DD-W166: a phone says the full save state here, and offers the early draft flush. */}
      {/* Without the draft row the state is its own line (with it, the row's description). */}
      {sheetPickers && pageId && !phoneDraftInMore && (draftState?.label ?? saveStateLabel) && (
        <Text size="xs" tone="muted" className="font-mono" data-testid="more-save-state">
          {draftState?.label ?? saveStateLabel}
        </Text>
      )}
      {/* F6-6: under 480 the two view switches are More's first group, "View". */}
      {chipsInMore && !baselineDisplay && (
        <MoreSection label={tView("view")} data-testid="editor-more-view">
          {formulaIde.dataView && <PreviewDataControls data={formulaIde.dataView} rows="source" />}
          <ChipsShowMoreRow plain={editorMode === "plain"} />
        </MoreSection>
      )}
      {/* Y-9 (453:74799): what ends the page's state, one tap away, as rows. */}
      {dockedPreview && (draftState?.stopShowing || draftState?.onDiscard) && (
        <MoreSection label={tPhone("moreGroupNow")} data-testid="editor-more-now">
          {draftState?.stopShowing && (
            <ListRow
              render={<button type="button" />}
              leading={<Square aria-hidden className="size-4" />}
              title={tPhone("stopShowingOn", { board: draftState.stopShowing.board })}
              description={
                draftState.stopShowing.until
                  ? tPhone("stopShowingWhy", {
                      time: draftState.stopShowing.until,
                      board: draftState.stopShowing.board,
                    })
                  : tPhone("stopShowingWhyNoEnd", { board: draftState.stopShowing.board })
              }
              onClick={(event) => closeMoreThen(event, () => draftState.stopShowing?.stop())}
            />
          )}
          {draftState?.onDiscard && (
            <ListRow
              render={<button type="button" />}
              leading={<Undo2 aria-hidden className="size-4" />}
              title={tIde("discardDraft")}
              description={tPhone("discardDraftWhy")}
              onClick={(event) => closeMoreThen(event, () => void draftState.onDiscard?.())}
            />
          )}
        </MoreSection>
      )}
      <MoreSection label={tTouch("moreGroupPreview")}>
        {/* The dock's render-at time lives here (UX-10-2); its data modes are in
            View, or More's View group under 480 (F6-6). */}
        {formulaIde.moreControls && formulaIde.dataView && (
          <PreviewDataControls data={formulaIde.dataView} rows="time" />
        )}
        {/* A saved page's board colour (D3: no target icon in the dock). */}
        {dockedPreview && !!pageId && <ListRow title={t("boardColorLabel")} trailing={boardColorSwatches} />}
        {mirrorControl}
      </MoreSection>
      {dockedPreview && (
        <MoreSection label={tTouch("moreGroupPage")}>
          {phoneDraftInMore && (
            <ListRow
              render={
                <button
                  type="button"
                  aria-label={tPhone("saveDraftNow")}
                  disabled={
                    saveMutation.isPending || stagingActive || !!draftState?.savingDraft || !!draftState?.draftSavedAt
                  }
                />
              }
              leading={<Save aria-hidden className="size-4" />}
              title={tPhone("saveDraftNow")}
              // DD-W166's full save state, as the row's description (FABLE-2677: one row, not two).
              description={
                pageId && (draftState?.label ?? saveStateLabel) ? (
                  <Text as="span" size="xs" tone="muted" className="font-mono" data-testid="more-save-state">
                    {draftState?.label ?? saveStateLabel}
                  </Text>
                ) : undefined
              }
              onClick={requestSaveDraft}
            />
          )}
          {/* Per-page transition override; the meta says what applies now. */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <ListRow
                // Its name stays "Page transition"; the open menu marks the current one.
                render={<button type="button" aria-label={t("transitionPickerAriaLabel")} />}
                leading={<Sparkles aria-hidden className={cn("size-4", transitionStrategy && "text-brand")} />}
                title={t("transitionPickerAriaLabel")}
                // The Inspector's words for the inherited value (FABLE-2677).
                meta={transitionStrategy ? transitionLabel : tIde("displayDefault")}
                trailing={<ListRowChevron />}
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel className="text-xs font-medium">{t("transitionMenuTitle")}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {transitionRadioGroup}
            </DropdownMenuContent>
          </DropdownMenu>
          {/* Only where the toolbar row (and its "? All shortcuts") is not shown:
              the list keeps one entry (D5 as Fable ruled it). */}
          {!toolbarRowShown && (
            <ListRow
              render={<button type="button" aria-keyshortcuts="?" />}
              leading={<Zap aria-hidden className="size-4" />}
              title={tShortcuts("button")}
              onClick={(event) => closeMoreThen(event, () => shortcutList.setOpenFrom("header"))}
            />
          )}
          {/* Export: on every page, saved or not (UX-1-4). */}
          <ListRow
            render={<button type="button" />}
            leading={<Upload aria-hidden className="size-4" />}
            title={t("exportPageTooltip")}
            onClick={(event) => closeMoreThen(event, openExport)}
          />
        </MoreSection>
      )}
      {dockedPreview && pageId && (
        <MoreSection data-testid="editor-more-delete">
          <ListRow
            render={<button type="button" />}
            className="text-destructive [&_[data-slot=list-row-title]]:text-destructive"
            leading={<Trash2 aria-hidden className="size-4" />}
            title={tIde("deletePage")}
            onClick={(event) => closeMoreThen(event, () => setDeleteOpen(true))}
          />
        </MoreSection>
      )}
    </Stack>
  );
  // A new, empty page's ways to start (306:28127).
  const starterRow = newPageEmpty ? (
    <Stack gap="2">
      {!dockedPreview && (
        <Text size="sm" tone="muted">
          {tTouch("startFrom")}
        </Text>
      )}
      <Flex gap="2" className="flex-col lg:flex-row lg:flex-wrap">
        <PlainTemplateVariablePicker
          trigger={
            <Button variant="outline" size={dockedPreview ? "touch" : "sm"}>
              <Variable />
              {tTouch("insertVariable")}
            </Button>
          }
          onInsert={(text) => {
            if (baselineDisplay || editorMode === "plain") plainTextRef.current?.insert(text);
            else {
              setTemplateInputStarted(true);
              setTemplateLines([text]);
              requestAnimationFrame(() => {
                richTemplateContainerRef.current?.querySelector<HTMLElement>('[contenteditable="true"]')?.focus();
              });
            }
          }}
        />
        <Button asChild variant="outline" size={dockedPreview ? "touch" : "sm"}>
          <TextLink href={appUrl("/picks")} className="text-foreground no-underline">
            <Sparkles />
            {tTouch("browseStaffPicks")}
          </TextLink>
        </Button>
      </Flex>
    </Stack>
  ) : null;
  // What the live preview shows. Keeps the previous message visible during
  // loading/transition, so tiles cycle through characters (like a real board)
  // instead of flashing empty.
  const editorPreviewMessage = drawMode
    ? drawPreviewMessage
    : (() => {
        const hasContent = debouncedTemplateLines.some((line) => line.trim().length > 0);
        const isPending = previewMutation.isPending;
        const shouldIgnore = shouldIgnoreNextResponse.current;

        if (isTransitioning && lastPreview) return lastPreview;
        if (preview !== null) return preview;
        if (!hasContent && !isPending && !shouldIgnore) return "";
        if (isPending && hasContent && !shouldIgnore && lastPreview) return lastPreview;
        if (isPending && hasContent && !shouldIgnore) return "";
        return null;
      })();
  // Sample, Missing or another time render through the formula IDE (hub H6).
  const shownPreviewMessage = drawMode ? editorPreviewMessage : (formulaIde.previewOverride ?? editorPreviewMessage);

  // BB-E-33: Replay pressed while the preview's render is in flight (or not yet
  // sent for a template with content) waits for it. A failed or blank render is
  // not loading, so nothing stays queued for the next edit.
  // An LED board's picture is its text and its canvas layers: Replay blanks
  // both, and a change to either ends it (FABLE-2704).
  const previewReplay = usePreviewReplay(shownPreviewMessage, {
    layers: previewLayers,
    loading:
      !drawMode &&
      (previewMutation.isPending ||
        (previewMutation.isIdle && debouncedTemplateLines.some((line) => line.trim().length > 0))),
  });
  const boardAnimationsEnabled = useBoardAnimationsEnabled();
  // Nothing to replay when the user's settings (or reduced motion) turn the flaps off.
  // While drawing Replay stays, disabled with a reason, so the card keeps its height (X-6, 437:72076).
  // An LED board replays its own transition (Displays › Transition); one set to
  // (or only able to) snap has nothing to replay.
  const showsReplay =
    boardAnimationsEnabled &&
    !baselineDisplay &&
    (!isLedModel(previewModel) || ledTransitionPlays(previewModel, previewBoard?.transition));
  const canReplay = showsReplay && !drawMode;
  const previewTargetModel = boardMeta(previewBoard ?? undefined, {
    deviceType,
    notesWide,
    notesTall,
    gridRows: gridRows ?? undefined,
    gridCols: gridCols ?? undefined,
  });
  const previewTargetLabel = [previewBoard?.name, previewTargetModel].filter(Boolean).join(" · ");
  // D3 (BB-E-6): a NEW page's target, board size and board colour, behind the
  // preview header's meta. A saved page has none of this: its display is
  // Inspector › Shows on's, where another size is a copy (DD-W159).
  const previewTargetControls = (
    <>
      {boardSettings?.boards && boardSettings.boards.length > 1 && (
        <Select value={selectedBoardId} onValueChange={setChosenLiveBoardId}>
          <SelectTrigger aria-label={t("selectBoardAriaLabel")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {boardSettings.boards.map((board) => (
              <SelectItem key={board.id} value={board.id}>
                {board.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <Stack gap="3">
        <Flex align="center" gap="2" className="flex-wrap">
          <Text as="span" size="sm" weight="medium">
            {t("previewLabel")}
          </Text>
          <BoardSizeIndicator
            deviceType={deviceType}
            notesWide={notesWide}
            notesTall={notesTall}
            gridRows={gridRows}
            gridCols={gridCols}
            className="ml-1"
          />
          <PanelFitNote
            deviceType={deviceType}
            notesWide={notesWide}
            notesTall={notesTall}
            gridRows={gridRows}
            gridCols={gridCols}
          />
          {/* A new page picks its board size here; a saved page keeps
              its size (another size is a copy, DD-W159). */}
          <Select value={sizeSelectValue} onValueChange={handleSizeChange}>
            <SelectTrigger
              className="h-7 pointer-coarse:h-11 w-auto gap-1 px-2 text-xs"
              aria-label={t("deviceTypeSwitcherAriaLabel")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {/* FiestaPanels first: a panel's grid is auto-fit from
                  its TV size, so nobody can pick it out of the
                  generic Notes-wide/tall selects below. Absent on an
                  install with no panels, leaving the picker exactly
                  the three sizes it has always been. */}
              {fiestaPanelTargets.length > 0 && (
                <SelectGroup>
                  <SelectLabel>{tPanels("yourPanelsGroupLabel")}</SelectLabel>
                  {fiestaPanelTargets.map((panel) => (
                    <SelectItem key={panel.id} value={targetValue(panel)} className="text-xs">
                      {tPanels("panelSizeOption", {
                        name: panel.name,
                        cols: panel.cols,
                        rows: panel.rows,
                      })}
                    </SelectItem>
                  ))}
                </SelectGroup>
              )}
              {/* Every other display with a custom grid — an output
                  plugin's board, such as an LED matrix — named for
                  its board and model, so a page can be authored
                  for it. Driven by the board list alone. */}
              {otherDisplayTargets.length > 0 && (
                <SelectGroup>
                  <SelectLabel>{tPanels("yourDisplaysGroupLabel")}</SelectLabel>
                  {otherDisplayTargets.map((display) => (
                    <SelectItem key={display.id} value={targetValue(display)} className="text-xs">
                      {tPanels(
                        display.modelLabel
                          ? display.led
                            ? "displaySizeOptionLed"
                            : "displaySizeOption"
                          : "panelSizeOption",
                        {
                          name: display.name,
                          model: display.modelLabel ?? "",
                          cols: display.cols,
                          rows: display.rows,
                        },
                      )}
                    </SelectItem>
                  ))}
                </SelectGroup>
              )}
              <SelectItem value="flagship" className="text-xs">
                {tDisplaySettings("flagshipLabel")}
              </SelectItem>
              <SelectItem value="note" className="text-xs">
                {tDisplaySettings("noteLabel")}
              </SelectItem>
              <SelectItem value="note_array" className="text-xs">
                {tDisplaySettings("noteArrayLabel")}
              </SelectItem>
              {/* A panel page no listed panel matches: still named,
                  at its own grid, so the trigger never goes blank. */}
              {sizeSelectValue === "panel" && (
                <SelectItem value="panel" className="text-xs">
                  {tPanels("panelGridOption", { cols: dims.cols, rows: dims.rows })}
                </SelectItem>
              )}
            </SelectContent>
          </Select>
          {deviceType === "note_array" && (
            <>
              <Select value={String(notesWide)} onValueChange={(v) => setNotesWide(Number(v))}>
                <SelectTrigger
                  className="h-7 pointer-coarse:h-11 w-auto gap-1 px-2 text-xs"
                  aria-label={tDisplaySettings("notesWideLabel")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {NOTE_AXIS_OPTIONS.map((n) => (
                    <SelectItem key={`w-${n}`} value={String(n)} className="text-xs">
                      {t("notesWideOption", { count: n })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={String(notesTall)} onValueChange={(v) => setNotesTall(Number(v))}>
                <SelectTrigger
                  className="h-7 pointer-coarse:h-11 w-auto gap-1 px-2 text-xs"
                  aria-label={tDisplaySettings("notesTallLabel")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {NOTE_AXIS_OPTIONS.map((n) => (
                    <SelectItem key={`t-${n}`} value={String(n)} className="text-xs">
                      {t("notesTallOption", { count: n })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </>
          )}
        </Flex>
        {boardColorControl}
      </Stack>
    </>
  );

  // The name as it was when its field took focus: Esc puts it back (UX-1-5).
  const nameBeforeEditRef = useRef("");
  /** Hands the caret back to the template (the rich editor, or the plain field). */
  const focusTemplate = () => {
    const host = editorMode === "rich" && !baselineDisplay ? richTemplateContainerRef : plainTemplateContainerRef;
    const field = host.current?.querySelector<HTMLElement>('[contenteditable="true"], textarea');
    // Nothing to take the caret (draw mode, a hidden surface): leave the name field anyway.
    if (field && field.offsetParent !== null) field.focus();
    else (document.activeElement as HTMLElement | null)?.blur();
  };

  // F7-2 (Figma 483:79151): "Start fresh" empties the template as ONE undo step
  // (⌘Z brings the text back, as Import from board's Replace does) and drops the
  // kept text. No confirm and no toast: the line says Unsaved and the count 0 / 6.
  const startFresh = () => {
    restoredDraftRef.current = null;
    setDraftRestored(false);
    // The kept text stays until the empty page is itself kept (the autosave drops
    // it then), so the one undo step below never outlives what it restores.
    const rows = numLinesRef.current;
    const after: RowMeta = {
      lines: Array.from({ length: rows }, () => ""),
      alignments: Array.from({ length: rows }, () => "left" as LineAlignment),
      wraps: Array.from({ length: rows }, () => false),
    };
    // FABLE-2698 M1: Plain empties its own field, so its Ctrl+Z brings the text back.
    if (editorMode === "plain" && plainTextRef.current?.replaceAll(after.lines.join("\n"))) return;
    const before: RowMeta = {
      lines: templateLinesRef.current.slice(),
      alignments: lineAlignmentsRef.current.slice(),
      wraps: lineWrapEnabledRef.current.slice(),
    };
    if (tipTapRef.current?.replaceTemplate(after.lines.join("\n"))) {
      const hist = strokeMetaHistoryRef.current;
      hist.done.push({ rows: [], alignments: [], wraps: [], replace: { before, after } });
      hist.undone = [];
    }
    setTemplateInputStarted(true);
    setTemplateLines(after.lines);
    setLineAlignments(after.alignments);
    setLineWrapEnabled(after.wraps);
    // The button goes with the notice: the caret goes to line 1, not <body>.
    requestAnimationFrame(() => {
      // Through the editor, not the DOM: ProseMirror puts its own selection back on focus.
      const rich = richTemplateContainerRef.current?.querySelector<TiptapEditorHTMLElement>(".ProseMirror");
      if (rich?.editor && rich.offsetParent !== null) rich.editor.commands.focus("start");
      else focusTemplate();
    });
  };
  // `line`: the desktop meta line (24 px box, 44 to a finger). `row`: the tablet
  // state row, 44 px to a finger, holding the whole target. `phone`: the phone's
  // 32 px row; to a finger the target is 44 px from 2 px under Show now to 4 px
  // into the dock's padding, so the preview still docks under 100 px (BB-B-4).
  // To a mouse the docked box grows down (24 px), never up into the name
  // (FABLE-2698 M3).
  const startFreshButton = (fit: "line" | "row" | "phone") => (
    <button
      type="button"
      onClick={startFresh}
      data-testid="page-editor-start-fresh"
      // A text button in the line: underlined, one Tab stop, 44 px tall to a finger.
      className={cn(
        "pointer-events-auto relative shrink-0 cursor-pointer rounded-sm font-mono text-xs text-foreground underline underline-offset-2 before:absolute before:inset-x-0 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        fit === "line"
          ? "before:-inset-y-1 pointer-coarse:before:-inset-y-3.5"
          : fit === "row"
            ? "before:top-0 before:-bottom-2 pointer-coarse:before:-inset-y-3.5"
            : "before:top-0 before:-bottom-2 pointer-coarse:before:-top-3 pointer-coarse:before:-bottom-4",
      )}
    >
      {tHeader("startFresh")}
    </button>
  );

  const requestSave = () => {
    if (alreadySavedRef.current()) return;
    saveMutation.mutate();
  };

  // Web 2.9 (04b): complex-editing lenses for big boards and note arrays on
  // the desktop pane, and the hub's real-width overflow check (H4) everywhere.
  const [previewStage, setPreviewStage] = useState<HTMLElement | null>(null);
  // F7-3: the preview header's half of the one test (the Template header's is chipsHeaderFits).
  const previewChip = !!formulaIde.view?.atTime;
  useLayoutEffect(() => {
    const header = previewStage
      ?.closest('[data-slot="editor-preview"]')
      ?.querySelector<HTMLElement>('[data-slot="editor-preview-header"]');
    if (!header) {
      setPreviewHeaderFits(false);
      return;
    }
    const measure = () => setPreviewHeaderFits(previewHeaderHoldsModes(header.clientWidth, previewChip));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, [previewStage, previewChip]);
  // One stage element serves 2.9's lenses and 2.10's Inspect. The ref must be
  // stable: an inline callback runs again on every commit, and its
  // setPreviewStage(null) / (el) pair kept the whole editor re-committing.
  const formulaBoardRef = formulaIde.boardProps.ref;
  const setPreviewStageElement = useCallback(
    (el: HTMLDivElement | null) => {
      setPreviewStage(el);
      formulaBoardRef.current = el;
    },
    [formulaBoardRef],
  );
  const complexEditing = useComplexEditing({
    rows: dims.rows,
    cols: dims.cols,
    deviceType,
    notesWide,
    notesTall,
    enabled: !dockedPreview && !baselineDisplay && !isLedModel(previewModel),
    paused: drawMode,
    stage: previewStage,
    previewMode,
    onPreviewModeChange: changePreviewMode,
  });
  const complexMinimapId = useId();
  // Z-4 (Figma 463:75965): Fit and Actual size draw in the same board box. The
  // box's Fit height is kept; at Actual size the board scrolls inside it, so the
  // card, the status line and the Inspector under it never move. The rule is the
  // two-column layout's (768 px and up), not only the desktop pane's (review of
  // #2688 M5: at 900 Actual size pushed the Inspector 98 px).
  // An LED board draws through DevicePreview, not BoardViewport: Fit | Actual
  // size and the "overview · Actual size to read" caption mean nothing on it
  // (LED walk 1 · L1-14); a phone's tall LED board has its own fit (L1-4).
  const ledPreview = !drawMode && isLedModel(previewModel);
  const twoColumnBig =
    splitWorkspace && dockedPreview && !drawMode && !baselineDisplay && !ledPreview && isBigBoard(dims);
  // F6-5: a phone says the same caption as 900 ("Live data · overview, 34 columns
  // · Actual size to read") in place of the kit's "Overview · … · tap Actual" line.
  const phoneBig = !splitWorkspace && dockedPreview && !drawMode && !baselineDisplay && !ledPreview && isBigBoard(dims);
  // L1-4 (497:81282): on a phone a pixel board taller than 38% of the screen at
  // full width (a portrait panel) is fitted into that box, so the caret row
  // and the board are on screen together; a tap on the board enlarges it.
  const ledCap = useLedPreviewCap(
    !baselineDisplay && ledPreview ? pixelBoard : null,
    splitWorkspace
      ? { phone: false, stage: previewStage, stickyTop: dockedPreview ? (sheetPickers ? 84 : 64) : chromeHeight }
      : { phone: true },
  );
  const ledCapped = ledCap.binds && pixelBoard !== null;
  // A phone taps its board to enlarge it; side by side it is only fitted, never captioned.
  const ledCapTouch = ledCapped && !splitWorkspace;
  const [ledEnlarged, setLedEnlarged] = useState(false);
  if (ledEnlarged && !ledCapTouch) setLedEnlarged(false);
  // 497:81282: "tap again or Back returns": Back fits the board, it never leaves the editor.
  const fitLedBoard = useCallback(() => setLedEnlarged(false), []);
  useCloseOnBack(ledEnlarged, fitLedBoard);
  const ledCaption = (
    <Text as="p" size="xs" tone="muted" data-testid="led-preview-cap-caption" className="text-center font-mono">
      {tLed(ledEnlarged ? "boardActualCaption" : "boardFitCaption", { cols: dims.cols, rows: dims.rows })}
    </Text>
  );
  const dockBig = twoColumnBig || phoneBig;
  const bigPreview = complexEditing.bigBoard || dockBig;
  const dockViewport = useBoardViewportScroll(previewStage, dims.cols, dockBig);
  const zoomedIn = complexEditing.bigBoard ? complexEditing.zoom !== "fit" : dockBig && previewMode === "actual";
  // The Fit height is held only side by side; a phone's board grows at Actual size as before.
  const holdBoxHeight = zoomedIn && !phoneBig;
  const [boardBox, setBoardBox] = useState<HTMLElement | null>(null);
  // The box that clips the board at Actual size (it keeps the Fit height and scrolls).
  const [boardClip, setBoardClip] = useState<HTMLElement | null>(null);
  const [fitBoxHeight, setFitBoxHeight] = useState<number | null>(null);
  useEffect(() => {
    if (!boardBox || zoomedIn || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setFitBoxHeight(boardBox.getBoundingClientRect().height));
    observer.observe(boardBox);
    return () => observer.disconnect();
  }, [boardBox, zoomedIn]);
  const { first: firstColumn, last: lastColumn } = complexEditing.bigBoard
    ? complexEditing.geometry
    : dockViewport.geometry;
  // Said once, in the caption line (the kit's own line under the board is hidden for a big board).
  // F7-4 (c): one caption builder; the board's live region reads these same strings.
  const captionColumns = useCallback(
    (first: number, last: number, total: number) => tView("zoomActual", { first, last, total }),
    [tView],
  );
  // F8-4 (505:81849): under 1280 Actual size cuts the bottom too; the caption names
  // both axes it cuts and leaves out one that fits.
  const visibleRows = useBoardVisibleRows(boardClip, previewStage, dims.rows, holdBoxHeight && !!fitBoxHeight);
  const columnsCropped = firstColumn > 1 || lastColumn < dims.cols;
  const rowsCropped = visibleRows.first > 1 || visibleRows.last < dims.rows;
  const zoomActualWords =
    columnsCropped && rowsCropped
      ? tView("zoomActualBoth", {
          first: firstColumn,
          last: lastColumn,
          total: dims.cols,
          firstRow: visibleRows.first,
          lastRow: visibleRows.last,
          rows: dims.rows,
        })
      : rowsCropped
        ? tView("zoomActualRows", { first: visibleRows.first, last: visibleRows.last, total: dims.rows })
        : captionColumns(firstColumn, lastColumn, dims.cols);
  const zoomCropped = columnsCropped || rowsCropped;
  // F6-5 (474:78212): the words name the control on screen. From 1024 a big
  // board's zoom is in the View menu; under it, the Fit | Actual size pills, with
  // a mouse or a finger alike (no "tap").
  const zoomReadKey = complexEditing.bigBoard ? "zoomReadMouse" : "zoomReadPill";
  const captionOverview = useCallback(
    (columns: number) => `${tView("zoomOverview", { columns })} · ${tView(zoomReadKey)}`,
    [tView, zoomReadKey],
  );
  // F7-5: Fit | Actual size only where Fit is smaller than actual size; on a
  // board that fits (Kitchen, a Note) Actual size changes no rect and no tile.
  const fitShrinks = useFitShrinks(previewStage);
  // With both axes cut the map's hint leaves, so the caption stays one line (505:81849).
  // FABLE-2703: only where the map is drawn (it comes when the columns are cut), and
  // not with both axes cut, where the caption would run past one line.
  const dragMapHint = complexEditing.bigBoard && columnsCropped && !rowsCropped;
  // F8-4 (c): where Fit already is actual size (Den TV at 1440) the caption says
  // nothing about size: no "Actual size to read" that would change nothing.
  const captionZoom: CaptionZoomNote | undefined = !bigPreview
    ? undefined
    : zoomedIn
      ? zoomCropped
        ? {
            node: (
              <>
                {zoomActualWords}
                {dragMapHint && ` · ${tView("zoomDragMap")}`}
              </>
            ),
            text: [zoomActualWords, dragMapHint && tView("zoomDragMap")].filter(Boolean).join(" · "),
          }
        : undefined
      : fitShrinks
        ? {
            node: captionOverview(dims.cols),
            text: captionOverview(dims.cols),
          }
        : undefined;
  // Under 1024 the header leads with the board, whole: "Kitchen · 22 × 6".
  const dockTitleText = (
    <>
      {/* F8-5 (505:81849): a drop order, not an ellipsis. The size carries its
          separator and wraps whole onto the line the fixed height clips ("Den TV
          (Panel)", never "Den TV (Panel) · 3…"); only a name too long alone is cut. */}
      <Text
        as="span"
        size="xs"
        weight="medium"
        data-testid="preview-dock-title"
        className="flex h-4 min-w-0 flex-wrap overflow-hidden whitespace-pre leading-4"
      >
        {previewBoard?.name && (
          <Text as="span" size="xs" weight="medium" data-testid="preview-dock-board" className="min-w-0 truncate">
            {previewBoard.name}
          </Text>
        )}
        <Text as="span" size="xs" weight="medium" data-testid="preview-dock-size" className="shrink-0">
          {`${previewBoard?.name ? " · " : ""}${dims.cols} × ${dims.rows}`}
        </Text>
      </Text>
    </>
  );
  // F8-5: a new page's display picker is the title with a chevron from 640 up, as
  // from 1024 (not a second icon); a phone keeps its 44 px icon.
  const titlePicker = dockedPreview && !pageId && !sheetPickers;
  const dockTitle = (
    <>
      <Text as="span" className="sr-only">
        {`${tTouch("livePreview")} · `}
      </Text>
      {titlePicker ? (
        <PreviewTargetPopover
          target={previewTargetLabel}
          variant="title"
          title={dockTitleText}
          triggerProps={anchorProps("page-editor.device")}
        >
          {previewTargetControls}
        </PreviewTargetPopover>
      ) : (
        dockTitleText
      )}
    </>
  );
  // F7-4 (c): the board's live region says the caption builder's own strings,
  // not the kit's "Overview · 34 columns · tap Actual size to read".
  const viewportLabels = useMemo(
    () => ({
      // A note array keeps its Notes ("Overview · 4 notes"): the caption has no words for them.
      overview: (notes: number | null, columns: number) =>
        notes === null ? captionOverview(columns) : tBoard("viewportOverviewNotes", { notes }),
      columns: captionColumns,
    }),
    [captionOverview, captionColumns, tBoard],
  );
  // The header's zoom (UX-4-2): Fit / Actual size, and Tile sm · md · lg on big boards.
  const previewZoom: PreviewZoom = complexEditing.ownsZoom
    ? {
        mode: complexEditing.previewMode,
        onModeChange: complexEditing.setMode,
        tile: complexEditing.tile,
        onTileChange: complexEditing.setZoom,
      }
    : { mode: previewMode, onModeChange: changePreviewMode };
  // A big board's lenses arrive in their own chunks: the editor waits for them
  // (behind the loading skeleton) so they never push the workspace down after
  // the first paint (UX-8-3: CLS 0.346 on Den TV).
  const complexToolsReady = useChunkReady(complexTools, complexEditing.active);
  // The rich editor too: its card and toolbar are the page's first paint (BB-E-32).
  const richEditorReady = useChunkReady(tipTapEditor, templateCardHeader);
  const overflowTarget = useMemo(() => {
    const { cleanedLines, metadata } = processLinesWithPrefixes(
      debouncedTemplateLines,
      debouncedLineAlignments,
      debouncedLineWrapEnabled,
    );
    return {
      template: cleanedLines,
      lineMetadata: metadata,
      boardId: previewBoardId,
      deviceType,
      notesWide,
      notesTall,
      grid: panelGrid,
    };
    // processLinesWithPrefixes is a pure, per-render helper.
  }, [
    debouncedTemplateLines,
    debouncedLineAlignments,
    debouncedLineWrapEnabled,
    previewBoardId,
    deviceType,
    notesWide,
    notesTall,
    panelGrid,
  ]);
  const lineOverflow = useLineOverflow(overflowTarget, dims.cols, !baselineDisplay && !newPageEmpty);
  // FABLE-2687 M1: the line report of the render that is shown (Sample, Missing, At: the IDE's own).
  const shownLineReports =
    !drawMode && formulaIde.previewOverride !== null ? formulaIde.overrideLineReports : previewDiagnostics?.lines;
  // LED-A (#2694): the hub's width check measures text only; a flow canvas's
  // cells push a line further, as the canvas render's line report counts.
  const lineOverflows = canvasOverflows(
    lineOverflow.overflows,
    canvases,
    shownLineReports,
    templateLines,
    dims.cols,
    dims.rows,
  );
  // F8-4: the first cut row the pane shows, in its lower half, sends the map to the top.
  const shownCutRow = lineOverflows
    .map((overflow) => overflow.line)
    .find((line) => line >= visibleRows.first && line <= visibleRows.last);
  const mapAtTop =
    zoomedIn &&
    shownCutRow !== undefined &&
    shownCutRow - visibleRows.first >= (visibleRows.last - visibleRows.first + 1) / 2;
  // Z-1: what each line measures today splits the hub's verdicts into cut now and can grow.
  const overflowsNow = useMemo(
    () =>
      splitOverflows(
        lineOverflows,
        measuredNowWidth(templateLines, (shownPreviewMessage ?? "").split("\n"), shownLineReports, dims.cols),
        dims.rows,
      ),
    [lineOverflows, templateLines, shownPreviewMessage, shownLineReports, dims.cols, dims.rows],
  );
  // The render that says what each line measures today (Z-1) has landed for the
  // lines on screen: a pending render shows "" or the last one, which measure
  // nothing true.
  const renderMeasured =
    !previewMutation.isPending &&
    (formulaIde.previewOverride !== null ||
      preview !== null ||
      !debouncedTemplateLines.some((line) => line.trim().length > 0)) &&
    debouncedTemplateLines.length === templateLines.length &&
    debouncedTemplateLines.every((line, index) => line === templateLines[index]);
  // Until then a line the hub calls too long holds its card's slot as "Checking
  // line N…", for as long as the Console's first count waits (#2691); past that,
  // the card goes by the hub's count.
  const [measureWaitOver, setMeasureWaitOver] = useState(false);
  useEffect(() => {
    if (renderMeasured) {
      setMeasureWaitOver(false);
      return;
    }
    const timer = setTimeout(() => setMeasureWaitOver(true), OVERFLOW_MEASURE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [renderMeasured]);
  const overflowMeasuring = !renderMeasured && !measureWaitOver;
  // Y-8: what the cards below the template show, read by the Console through the handle.
  useEffect(() => {
    const stopped = stoppedDataWraps(templateLines, lineWrapEnabled, dims.rows, dims.cols, shownLineReports);
    cardedLinesRef.current = {
      overflow: overflowsNow.cut.map((overflow) => overflow.line),
      pastBoard: [...lineOverflow.pastBoard.map((row) => row.line), ...stopped.map((short) => short.line)],
      grow: overflowsNow.grow.map((line) => ({ line: line.line, now: line.now })),
      stopped: stopped.map((short) => ({ line: short.line, hidden: short.hidden })),
      // The Console's flicker (38 → 104 → 38 px after every load): the hub's
      // check counted a growable line as a problem before the render said so.
      // Settled for the template on screen: a check of the lines as they were a
      // beat ago (or of the empty editor before the page loaded) is not one.
      settled: lineOverflow.settled && renderMeasured,
    };
  }, [
    renderMeasured,
    overflowsNow,
    lineOverflow.pastBoard,
    lineOverflow.settled,
    shownPreviewMessage,
    templateLines,
    lineWrapEnabled,
    dims.rows,
    dims.cols,
    shownLineReports,
  ]);
  // The lenses describe the board on screen, so they read the shown message
  // (a Sample/Missing/render-at override included), never the live one behind it.
  const renderedRows = useMemo(() => (shownPreviewMessage ?? "").split("\n"), [shownPreviewMessage]);
  const straddles = useMemo(
    () => (complexEditing.noteArray ? seamStraddles(renderedRows, notesWide) : []),
    [complexEditing.noteArray, renderedRows, notesWide],
  );
  // Not `bigBoard`, which drawing pauses: the bands stay while drawing, inert
  // and dimmed with the card, so the text neither moves nor re-wraps (FABLE-2682).
  // They live in the card's gutter, which decides labels or a rail (FABLE-WALK-4 Y-4).
  const rowBandsEnabled = complexEditing.ownsZoom;
  const applyTemplateRows = (next: { lines: string[]; alignments: LineAlignment[]; wraps: boolean[] }) => {
    setTemplateInputStarted(true);
    setTemplateLines(next.lines);
    setLineAlignments(next.alignments);
    setLineWrapEnabled(next.wraps);
  };
  const wrapTemplateLine = (line: number) => {
    setLineWrapEnabled((previous) => {
      const next = [...previous];
      next[line - 1] = true;
      return next;
    });
  };
  const goToTemplateCell = ({ row, column }: { row: number; column: number }) => {
    const root = richTemplateContainerRef.current ?? plainTemplateContainerRef.current;
    if (root) focusTemplateCell(root, row, column);
    complexEditing.scrollToColumn(column);
  };

  // An unknown or deleted page id: say so, with the way back, instead of a
  // blank editor that would save a new page under that id (BB-B-16).
  if (initialPageId && pageLoadError instanceof ApiError && pageLoadError.status === 404) {
    return (
      <EmptyState
        icon={FileQuestion}
        title={t("pageNotFoundTitle")}
        description={t("pageNotFoundBody")}
        action={
          <Button variant="outline" onClick={onClose}>
            <ArrowLeft className="size-4" aria-hidden="true" />
            {t("backToPages")}
          </Button>
        }
      />
    );
  }

  // After every hook above (the 2.9 lenses included), so a loading render
  // calls the same hooks as a loaded one.
  // Loading, and until the loaded page is in the editor (its board size included)
  // and the chunks its first paint needs are here: that first paint is the
  // page's own layout (UX-8-3). Only before the editor first shows: a later
  // switch (a new page turned into a note array) never blanks it.
  const pageSettling =
    !editorShown &&
    (Boolean(existingPage && seededPageId !== existingPage.id) ||
      (complexEditing.active && !complexToolsReady) ||
      (templateCardHeader && !richEditorReady) ||
      // The H4 card above the IDE row: wait for the hub's first width check, so a
      // cut page (Den TV) doesn't push the Console down after the first paint.
      !lineOverflow.settled);
  if (!editorShown && !pageSettling && !(pageId && loadingPage)) setEditorShown(true);
  if ((pageId && loadingPage) || pageSettling) {
    return (
      <Card>
        <CardContent className="p-4 sm:p-6">
          <Skeleton className="h-64 w-full" />
        </CardContent>
      </Card>
    );
  }

  // Canvas stage A1: the canvases panel (the existing Draw / Shapes / Source
  // editors, then the Canvas panel). Desktop: the template column. Phone: the
  // stage's full-height interim sheet (R2).
  /** Clear a canvas's painted pixels (one step of the canvases history). */
  const clearPixels = (id: string) =>
    commitCanvases(
      canvasesRef.current.map((c) =>
        c.id === id
          ? {
              ...c,
              content: {
                ...(c.content ?? {}),
                pixels: (c.content?.pixels ?? []).map((row) => row.replace(/[^.]/g, ".")),
              },
            }
          : c,
      ),
    );
  // Canvas stage C: while a paint tool is armed on a canvas that takes paint, its controls
  // (desktop: the selection's place in the column; phone: the 120 px palette sheet, 4.15).
  const paintCanvas = canvases.find((c) => c.id === stage.activeId) ?? null;
  const paintArmed = !!pixelBoard && !!paintCanvas && isPaintTool(stageTool) && shapesEditable(paintCanvas, pixelBoard);
  const paintPanelFor = (touchPanel: boolean) =>
    paintArmed && paintCanvas ? (
      <CanvasPaintPanel
        touch={touchPanel}
        color={paint.color}
        size={paint.size}
        swatches={paintSwatches}
        erasing={stageTool === "eraser"}
        onColor={(color) => {
          changePaint({ color });
          // A colour is for painting: from the eraser or Pick colour, back to the brush.
          if (stageTool === "eraser" || stageTool === "picker") setStageTool("brush");
        }}
        onSize={(size) => changePaint({ size })}
        onEraser={() => setStageTool("eraser")}
        painted={paintedCount(paintCanvas.content?.pixels)}
        onClear={() => {
          clearPixels(paintCanvas.id);
          // Clear goes once nothing is painted: focus goes to the stage, never <body>.
          requestAnimationFrame(() => focusStage());
        }}
      />
    ) : undefined;
  /**
   * The phone bar's tool change (C): arming a paint tool closes the other sheets (the
   * palette is the one under the board); putting it down where the palette had focus
   * sends focus to Brush, never <body>.
   */
  const setBarTool = (next: StageTool) => {
    const was = isPaintTool(stageTool);
    setStageTool(next);
    if (isPaintTool(next)) {
      setLayersSheet(false);
      setShapesRow(false);
    } else if (was) {
      requestAnimationFrame(() => {
        const focused = document.activeElement;
        if (focused && focused !== document.body && focused.isConnected) return;
        document.querySelector<HTMLElement>('[data-slot="canvas-touch-bar"] [data-bar-item="brush"]')?.focus();
      });
    }
  };
  const canvasesPanelNode = pixelBoard ? (
    <CanvasesPanel
      ref={canvasesPanelRef}
      canvases={canvases}
      onChange={onPanelCanvasesChange}
      activeId={stage.activeId}
      onActiveIdChange={(id) =>
        setStage((current) => {
          const now = canvasesRef.current;
          // A rename: the active canvas's id changed; the stage keeps its selection.
          const renamed =
            now.length === canvases.length &&
            !!current.activeId &&
            !now.some((c) => c.id === current.activeId) &&
            now.some((c) => c.id === id);
          if (renamed) return { ...current, activeId: id };
          return {
            activeId: id,
            // A canvas just added opens selected (3.16).
            selected: !!id && now.length > canvases.length,
            activated: current.activated || id !== current.activeId,
          };
        })
      }
      onUndo={undoCanvases}
      onRedo={redoCanvases}
      canUndo={canvasHistory.canUndo}
      canRedo={canvasHistory.canRedo}
      matchPendingId={matchPendingId}
      onMatchPendingChange={setMatchPendingId}
      gridRows={dims.rows}
      gridCols={dims.cols}
      board={pixelBoard}
      issues={canvasIssues}
      error={canvasError}
      // L8-2 (LED-B2): new canvases start clear of the text, and a Hide
      // canvas says what it covers: the lines as the board draws them.
      templateLines={boardLines}
      // A2: Layers and the inspector follow the stage's selected shape.
      shapeIndex={stage.shapeIndex ?? null}
      onShapeIndexChange={(index) =>
        setStage((current) => ({ ...current, selected: false, activated: true, shapeIndex: index }))
      }
      geometry={canvasGeometry?.byId}
      editTextSignal={editTextSignal}
      shapesOnStage={canvasBarShown}
      paintPanel={canvasBarShown ? undefined : paintPanelFor(false)}
      textEditIndex={textEdit && textEdit.canvasId === stage.activeId ? textEdit.index : null}
      onTextCommit={(toStage = true) => commitTextEdit(toStage ? "stage" : "none")}
      onFocusTextDone={() => setEditTextSignal(0)}
      textPickerSignal={textPickerSignal}
    />
  ) : null;
  const stageCanvas = canvases.find((c) => c.id === stage.activeId) ?? null;
  // Desktop's stage takes the preview's place on the Canvases surface (3.11).
  const desktopStage = canvasesSurface && !canvasBarShown && !baselineDisplay && !drawMode;
  const desktopStageHeight = Math.max(320, Math.min(640, windowHeight - 260));
  /** Add a canvas clear of the text and open it selected at the zoom rule (one undo step). */
  const addStageCanvas = () => {
    const id = canvasesPanelRef.current?.add() ?? null;
    if (id) setStage({ activeId: id, selected: true, activated: true });
    // The control that added it may go (the empty state): focus goes to the stage, never <body>.
    requestAnimationFrame(() => focusStage());
    return id;
  };
  /** Focus the stage itself (one tab stop). */
  const focusStage = () => document.querySelector<HTMLElement>('[data-slot="canvas-stage-viewport"]')?.focus();
  /** Back from an interim sheet: focus goes to the bar item that opened it (FABLE-2706 must-fix 6). */
  const openInterim = (sheet: InterimSheet | null, from?: string) => {
    if (sheet) interimOpener.current = from ?? sheet;
    setInterimSheet(sheet);
  };
  const closeInterim = () => {
    setInterimSheet(null);
    const from = interimOpener.current;
    requestAnimationFrame(() => {
      const opener =
        from && document.querySelector<HTMLElement>(`[data-slot="canvas-touch-bar"] [data-bar-item="${from}"]`);
      (opener || document.querySelector<HTMLElement>('[data-slot="canvas-stage-viewport"]'))?.focus();
    });
  };
  /** Delete a canvas from the stage's menu: focus goes to the menu pill, or Add canvas with none left. */
  const deleteStageCanvas = (id: string) => {
    commitCanvases(canvasesRef.current.filter((c) => c.id !== id));
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>('[data-slot="canvas-menu-pill"], [data-slot="canvas-stage-empty"] button')
        ?.focus(),
    );
  };
  /** The text hint's Edit in Text: the Text surface, with the caret in the template. */
  const editTextFromStage = () => {
    setEditingSurface("text");
    requestAnimationFrame(() =>
      (
        document.querySelector<HTMLElement>('[data-slot="charset-editor-host"] [contenteditable="true"]') ??
        document.querySelector<HTMLElement>('[aria-label="Template editor"]')
      )?.focus(),
    );
  };
  // ── Canvas stage B: text on the stage ───────────────────────────────────
  /**
   * The phone's layout changes between a tap's press and its click when typing starts or
   * ends (the header, sheet and bar come and go): that click is swallowed, so it never
   * lands on whatever moved under the finger (FABLE-2711 must-fix 1).
   */
  const swallowNextClick = () => {
    if (typeof window === "undefined") return;
    swallowDone.current?.();
    const stop = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      done();
    };
    // The tap's compatibility mousedown comes first: its default action would focus what is
    // under the finger now, taking the focus off the input row that just took it.
    const keepFocus = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    // A new gesture means that click never came: nothing more is swallowed.
    const next = () => done();
    const timer = window.setTimeout(() => done(), 700);
    const done = () => {
      window.clearTimeout(timer);
      window.removeEventListener("click", stop, true);
      window.removeEventListener("mousedown", keepFocus, true);
      window.removeEventListener("pointerdown", next, true);
      swallowDone.current = null;
    };
    window.addEventListener("click", stop, true);
    window.addEventListener("mousedown", keepFocus, true);
    window.addEventListener("pointerdown", next, true);
    swallowDone.current = done;
  };
  const startTextEdit = (next: { canvasId: string; index: number; key: string; placed: boolean }) => {
    textEditRef.current = next;
    setTextEdit(next);
  };
  /**
   * The Text tool's click: an empty text at that pixel, selected, its Text field focused
   * (desktop) or the phone's input row up. One step with the typing that follows.
   */
  const placeText = (canvasId: string, at: { x: number; y: number }, color: string) => {
    const canvas = canvasesRef.current.find((c) => c.id === canvasId);
    if (!canvas || canvas.source?.trim()) return;
    const content = canvas.content ?? {};
    const index = (content.shapes ?? []).length;
    const key = `text:${++textSeq.current}`;
    const shape: CanvasShape = { type: "text", x: at.x, y: at.y, text: "", color };
    textEditRef.current = null;
    commitCanvases(
      canvasesRef.current.map((c) =>
        c.id === canvasId ? { ...c, content: { ...content, shapes: [...(content.shapes ?? []), shape] } } : c,
      ),
      { key },
    );
    setStage({ activeId: canvasId, selected: false, activated: true, shapeIndex: index });
    setStageTool("select");
    setShapesRow(false);
    startTextEdit({ canvasId, index, key, placed: true });
    if (canvasBarShown) swallowNextClick();
    keepInspectorExpanded.current = true;
    setEditTextSignal((n) => n + 1);
    if (pickerOnPlace.current) {
      pickerOnPlace.current = false;
      if (canvasBarShown) setTextVariables("list");
      else requestAnimationFrame(() => setTextPickerSignal((n) => n + 1));
    }
  };
  /** A double-click (or quick second tap) on a text: type into it, one step until the commit. */
  const editStageText = (index: number) => {
    const id = stageRef.current.activeId;
    if (!id) return;
    setStage((current) => ({ ...current, selected: false, shapeIndex: index }));
    startTextEdit({ canvasId: id, index, key: `text:${++textSeq.current}`, placed: false });
    keepInspectorExpanded.current = true;
    setInspectorExpanded(true);
    setEditTextSignal((n) => n + 1);
  };
  /**
   * Enter, Done, Esc or a press elsewhere: the text is kept, selected, and focus goes to
   * the stage. One placed and left empty goes with its step (no shape, no step).
   */
  const commitTextEdit = (focus: "stage" | "none" = "stage") => {
    const session = textEditRef.current;
    if (!session) return;
    textEditRef.current = null;
    setTextEdit(null);
    setTextVariables("none");
    const canvas = canvasesRef.current.find((c) => c.id === session.canvasId);
    const shape = canvas?.content?.shapes?.[session.index];
    if (shape?.type === "text" && !shape.text) {
      const restored = session.placed ? canvasHistory.discard(session.key) : null;
      if (restored) {
        canvasesRef.current = restored.canvases;
        setCanvases(restored.canvases);
        setStage((current) => ({
          ...current,
          selected: restored.selection.selected,
          shapeIndex: restored.selection.shapeIndex ?? null,
        }));
      } else if (canvas?.content?.shapes) {
        // An existing text emptied: it goes, in the step its editing began.
        textEditRef.current = session;
        const shapes = canvas.content.shapes.filter((_, i) => i !== session.index);
        commitCanvases(
          canvasesRef.current.map((c) => (c.id === canvas.id ? { ...c, content: { ...c.content, shapes } } : c)),
        );
        textEditRef.current = null;
        setStage((current) => ({ ...current, shapeIndex: null }));
      }
    }
    if (focus === "stage") requestAnimationFrame(() => focusStage());
  };
  commitTextEditRef.current = commitTextEdit;
  /** Quick starts (3.16): arm a tool and put focus on the stage; Variable arms Text and opens the picker once it lands. */
  const quickStart = (start: "rect" | "text" | "variable" | "brush") => {
    if (start === "brush") {
      // C: the brush armed on the board (the phone's palette sheet opens under it).
      setStageTool("brush");
      requestAnimationFrame(() => focusStage());
      return;
    }
    pickerOnPlace.current = start === "variable";
    setStageTool(start === "rect" ? "rect" : "text");
    requestAnimationFrame(() => focusStage());
  };
  /** The Unbind prompt's answers: write the number (one step), or leave the formula. Focus goes back to the stage. */
  const unbindPrompt = () => {
    const prompt = boundPrompt;
    setBoundPrompt(null);
    // Only for the shape it asked about, as it was (FABLE-2708 must-fix 2).
    if (!prompt || !promptApplies(prompt, canvasesRef.current, stageRef.current)) return;
    commitCanvases(
      canvasesRef.current.map((c) => {
        if (c.id !== prompt.canvasId || !c.content?.shapes) return c;
        const shapes = c.content.shapes.map((shape, i) => (i === prompt.index ? prompt.next : shape));
        return { ...c, content: { ...c.content, shapes } };
      }),
    );
    requestAnimationFrame(() => focusStage());
  };
  const keepPrompt = () => {
    setBoundPrompt(null);
    requestAnimationFrame(() => focusStage());
  };
  // B: a canvas with nothing on it yet (no shapes, no pixels, not a source): it offers quick starts.
  const stageCanvasEmpty =
    !!stageCanvas &&
    !stageCanvas.source?.trim() &&
    !(stageCanvas.content?.shapes ?? []).length &&
    paintedCount(stageCanvas.content?.pixels) === 0;
  const stageShape: CanvasShape | null =
    stageCanvas && stage.shapeIndex != null ? (stageCanvas.content?.shapes?.[stage.shapeIndex] ?? null) : null;
  /** Shape *index* of the active canvas replaced (the phone's inspector). */
  const changeStageShape = (next: CanvasShape, options?: CanvasChangeOptions) => {
    const index = stage.shapeIndex;
    if (!stageCanvas || index == null) return;
    commitCanvases(
      canvasesRef.current.map((c) => {
        if (c.id !== stageCanvas.id || !c.content) return c;
        const shapes = (c.content.shapes ?? []).map((shape, i) => (i === index ? next : shape));
        return { ...c, content: { ...c.content, shapes } };
      }),
      options,
    );
  };
  const stageNode = (touch: boolean, extra: Partial<CanvasStageProps> = {}) =>
    pixelBoard ? (
      <CanvasStage
        board={pixelBoard}
        canvases={canvases}
        state={stage}
        onStateChange={setStage}
        onCanvasesChange={(next, options) => commitCanvases(next, options)}
        renderBoard={(zoom) => (
          <DevicePreview
            model={previewModel}
            ledLayout={previewBoard?.led_layout}
            layers={previewReplay.layers}
            message={previewReplay.message}
            size={zoom}
            bezel={false}
            // D7 on the stage too: edits snap, only Replay plays the display's transition.
            animate={previewReplay.animate}
            transition={previewBoard?.transition}
          >
            {null}
          </DevicePreview>
        )}
        templateLines={boardLines}
        onEditText={editTextFromStage}
        touch={touch}
        tool={stageTool}
        onToolChange={setStageTool}
        onUndo={undoCanvases}
        onRedo={redoCanvases}
        canUndo={canvasHistory.canUndo}
        canRedo={canvasHistory.canRedo}
        matchGhostId={matchPendingId}
        geometry={canvasGeometry?.byId}
        geometryFresh={!!canvasGeometry && canvasGeometry.canvases === canvases}
        onEditShapeText={editStageText}
        onPlaceText={placeText}
        editingTextIndex={textEdit && textEdit.canvasId === stage.activeId ? textEdit.index : null}
        paint={paint}
        onPaintChange={changePaint}
        onStagePress={() => {
          if (!textEditRef.current) return;
          if (touch) swallowNextClick();
          commitTextEdit("stage");
        }}
        // Desktop (3.16): an empty canvas's quick starts on the canvas itself, in view (the phone has them in its row).
        emptyCanvasStarts={touch ? undefined : <CanvasQuickStarts onStart={quickStart} />}
        // The prompt remembers the canvases it asked about: a change since makes it stale.
        onBoundPrompt={(prompt) => setBoundPrompt({ ...prompt, base: canvasesRef.current })}
        boundPrompt={boundPrompt}
        overlayPrompt={
          !touch && boundPrompt ? (
            <CanvasBoundPrompt
              prompt={boundPrompt}
              fieldLabel={(field) => tCanvas(`fields.${field}`)}
              onUnbind={unbindPrompt}
              onKeep={keepPrompt}
            />
          ) : undefined
        }
        {...extra}
      />
    ) : null;

  return (
    <FormulaIdeContext.Provider value={formulaIde.bridge}>
      {/* Every editor surface on the page (Rich and Plain toolbars, chips, the
          formula IDE) draws colour tiles as the preview display shows them. */}
      <EditorTileColors value={previewTileColors}>
        <Box
          ref={editorContentRef}
          // The phone's canvas stage covers the editor: what's under it can't be
          // reached by Tab or a screen reader (canvas stage A1).
          inert={canvasBarShown && !!pixelBoard ? true : undefined}
          className="min-w-0 w-full max-w-full overflow-x-clip transition-none"
          style={
            {
              ...(viewportBottom > 0 && { paddingBottom: viewportBottom, flexShrink: 0 }),
              ...(chromeHeight > 0 && { "--editor-chrome-h": `${chromeHeight}px` }),
            } as CSSProperties
          }
        >
          {/* Main Editor */}
          <Card
            className={cn(
              "flex flex-col min-h-0 w-full max-w-full overflow-x-clip gap-0 py-0",
              embedded && "rounded-none border-0 bg-transparent shadow-none",
            )}
          >
            {/* The header and the toolbar are one sticky block on desktop, so the
              toolbar never scrolls away under the header (BB-E-7). Docked, the
              header alone sticks and the preview docks under it. */}
            <Box
              ref={setChromeElement}
              data-slot="page-editor-chrome"
              className={cn("flex-shrink-0 bg-background", !dockedPreview && "sticky top-0 z-20")}
            >
              <CardHeader
                className={cn(
                  "bg-background flex-shrink-0 gap-0 px-2 lg:px-4",
                  dockedPreview && "sticky top-0 z-20",
                  // Docked: one fixed height. A phone's second row is the page's state at
                  // full width (FABLE-2684 M3). F8-2 (504:81834): to a finger the state row
                  // is 44 px (Start fresh's target) on every page, new, restored or saved,
                  // so neither the notice nor the first save moves anything: the phone's
                  // header is 96 (6 + 44 buttons + 2 + 44 state row), a coarse tablet's 92.
                  dockedPreview
                    ? sheetPickers
                      ? "h-21 py-1 pointer-coarse:h-24 pointer-coarse:pt-1.5 pointer-coarse:pb-0"
                      : "h-16 py-1 pointer-coarse:h-23"
                    : "h-14 lg:min-h-16 py-0",
                )}
              >
                <Flex
                  align="center"
                  className={cn(
                    "min-w-0 flex-nowrap gap-1.5",
                    dockedPreview && sheetPickers ? "h-14 pointer-coarse:h-11" : "h-full",
                  )}
                >
                  {/* The editor's own way back: the section draws no breadcrumb
                around it (BB-B-4, BB-B-19). "‹ Pages" on desktop (184:159319). */}
                  {dockedPreview ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-11 shrink-0"
                      onClick={onClose}
                      aria-label={t("backToPages")}
                    >
                      <ArrowLeft className="size-4" />
                    </Button>
                  ) : (
                    // At 1024–1279 the chevron is alone, so it says where it goes on
                    // hover like Export and Save draft beside it (FABLE-2652 §5).
                    <TooltipProvider skipDelayDuration={0}>
                      <Tooltip open={compactHeader ? undefined : false}>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            className="h-11 shrink-0 gap-1 px-2"
                            onClick={onClose}
                            aria-label={t("backToPages")}
                          >
                            <ChevronLeft className="size-4" aria-hidden="true" />
                            {/* A tight header: the chevron alone, so the name keeps 240 px (BB-E-4). */}
                            {!compactHeader && tNav("pages")}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>
                          <Text>{tNav("pages")}</Text>
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  )}
                  {/* Desktop: the name never gets less than 240 px; the actions beside it
                  go icon-only below 1280 to make the room (BB-E-4). */}
                  <Box
                    data-slot="page-editor-name"
                    className={cn("relative min-w-0 flex-1", !dockedPreview && "h-11 lg:h-12 lg:min-w-60")}
                  >
                    <label htmlFor="page-name" className="sr-only">
                      {t("pageNameLabel")}
                    </label>
                    {/* The page's h1 (BB-E-23): the visible title is the name field. */}
                    <CardTitle as={embedded ? "h1" : "h3"} className="sr-only">
                      {name || (pageId ? t("editPage") : t("createPage"))}
                    </CardTitle>
                    {/* One field at every width, so focus survives a resize. Docked
                  (phone, tablet) the name wraps onto a second line beside Save
                  and Show now, with the save status under it (57:64661;
                  BB-B-3). It is one line of text: Enter finishes editing. */}
                    <Textarea
                      id="page-name"
                      rows={dockedPreview ? 2 : 1}
                      wrap={dockedPreview ? "soft" : "off"}
                      value={name}
                      onChange={(event) => setName(event.target.value.replace(/[\r\n]+/g, " "))}
                      // UX-1-5, Docs-style title: Enter keeps the name, Esc restores it,
                      // and both hand the caret back to the template.
                      onFocus={(event) => {
                        nameBeforeEditRef.current = name;
                        renameCancelledRef.current = false;
                        // A new page's "Untitled page" is selected, so typing replaces it (UX-8-1).
                        if (!pageId && name === untitledName) event.currentTarget.select();
                      }}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing) return;
                        if (event.key !== "Enter" && event.key !== "Escape") return;
                        event.preventDefault();
                        if (event.key === "Escape") {
                          // The blur that follows sees the edited name still: it must not save it.
                          renameCancelledRef.current = true;
                          setName(nameBeforeEditRef.current);
                        }
                        focusTemplate();
                      }}
                      // Show the name from its start again once editing ends; a blank name
                      // goes back to the one it had (a page always has a name).
                      onBlur={(event) => {
                        event.currentTarget.scrollTop = 0;
                        event.currentTarget.scrollLeft = 0;
                        if (!name.trim()) setName(nameBeforeEditRef.current.trim() || untitledName);
                        else commitRename();
                      }}
                      placeholder={t("pageNamePlaceholder")}
                      enterKeyHint="done"
                      className={cn(
                        "block min-h-0 min-w-0 resize-none overflow-hidden border-transparent bg-transparent font-semibold shadow-none",
                        dockedPreview
                          ? "w-full max-h-[2lh] rounded-none p-0 text-base leading-tight [field-sizing:content]"
                          : // The ring hugs the name only (8 px in, --radius-sm); the meta stays outside it.
                            "-ml-2 h-8 w-auto max-w-[calc(100%+0.5rem)] rounded-sm px-2 py-0 text-2xl leading-8 [field-sizing:content]",
                      )}
                    />
                    {dockedPreview ? (
                      // FABLE-2684 M3: on a phone the state has its own full-width row below.
                      !sheetPickers && (
                        <Text
                          size="xs"
                          tone="muted"
                          // A finger's 44 px row on every page (F8-2). With the notice the row
                          // does not clip: its words truncate in their own span, so Start
                          // fresh's target is whole.
                          className={cn(
                            "pointer-events-none font-mono pointer-coarse:h-11 pointer-coarse:leading-11",
                            restoredNotice ? "flex min-w-0 items-center" : "block truncate",
                          )}
                          title={headerStateTitle}
                          data-testid="page-editor-save-state"
                        >
                          {restoredNotice ? (
                            <>
                              <Text as="span" size="xs" className="min-w-0 truncate">
                                {headerState}
                              </Text>
                              <Text as="span" size="xs" aria-hidden className="shrink-0 whitespace-pre">
                                {" · "}
                              </Text>
                              {startFreshButton("row")}
                            </>
                          ) : (
                            headerState
                          )}
                        </Text>
                      )
                    ) : (
                      // BB-E-13: the mono meta line under the name (Figma 53:137378).
                      <Flex
                        align="center"
                        gap="1"
                        className="absolute bottom-0 left-0 max-w-full min-w-0"
                        data-testid="page-editor-meta"
                      >
                        <Text size="xs" tone="muted" className="min-w-0 truncate font-mono">
                          {headerMeta}
                        </Text>
                        {headerState && (
                          <>
                            {/* The separator sits outside the state, so the state's text is
                              exactly "Saved 7:28 PM" for anything that reads it. */}
                            {headerMeta && (
                              <Text
                                as="span"
                                size="xs"
                                tone="muted"
                                aria-hidden
                                className="shrink-0 whitespace-pre font-mono"
                              >
                                {" · "}
                              </Text>
                            )}
                            <Text
                              size="xs"
                              tone="muted"
                              className="shrink-0 whitespace-nowrap font-mono"
                              title={headerStateTitle}
                              data-testid="page-editor-save-state"
                            >
                              {headerState}
                            </Text>
                            {restoredNotice && (
                              <>
                                <Text
                                  as="span"
                                  size="xs"
                                  tone="muted"
                                  aria-hidden
                                  className="shrink-0 whitespace-pre font-mono"
                                >
                                  {" · "}
                                </Text>
                                {startFreshButton("line")}
                              </>
                            )}
                          </>
                        )}
                        {draftState?.onDiscard && (
                          <Button
                            variant="ghost"
                            size="sm"
                            // Y-13: a 28 px button (44 on touch), not a 16 px text link.
                            className="h-7 shrink-0 px-2 font-mono text-xs pointer-coarse:h-11"
                            // The IDE's one discard (History's too): it says "Draft discarded · Undo" (UX-1-7, X-3).
                            // It goes with the draft, so focus goes to the template, not <body> (Y-13).
                            onClick={(event) => {
                              const button = event.currentTarget;
                              void Promise.resolve(draftState.onDiscard?.()).finally(() =>
                                requestAnimationFrame(() => {
                                  const active = document.activeElement;
                                  if (!active || active === document.body || active === button) focusTemplate();
                                }),
                              );
                            }}
                          >
                            {tTouch("discardDraft")}
                          </Button>
                        )}
                      </Flex>
                    )}
                  </Box>
                  {!dockedPreview && (
                    <Flex align="center" gap="1.5" className="hidden lg:flex shrink-0">
                      {secondaryActions}
                    </Flex>
                  )}
                  {/* D5 as Fable ruled it (UX-1-6): the toolbar row's "? All shortcuts" is
                  the one visible entry, so the header has no ⚡ Shortcuts. This popup
                  stays mounted with its trigger hidden: `?` and the phone's More open
                  it, anchored to the template. */}
                  <Box hidden className="hidden">
                    <EditorShortcutList variant="header" {...shortcutListProps} />
                  </Box>
                  {/* Figma's two pairs (D6): Save · Show now, or Save draft · Save & update
                  board while a display shows the page. The labels never change with
                  the state or the width (D8, DD-W157): at 1024–1279 Save / Save draft
                  is its icon with a tooltip; the primary keeps its words everywhere. */}
                  <TooltipProvider skipDelayDuration={0}>
                    <Flex align="center" gap="1.5" className="shrink-0 flex-nowrap">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="secondary"
                            size={
                              saveIconOnly ? (dockedPreview ? "icon-touch" : "icon-lg") : dockedPreview ? "touch" : "lg"
                            }
                            className={cn("shrink-0 text-sm", !saveIconOnly && "gap-1.5 px-3")}
                            // DD-W166: a phone's live page has it in More ("Save draft now").
                            hidden={phoneDraftInMore || undefined}
                            {...(!draftState?.saveDraft && anchorProps("page-editor.save"))}
                            onClick={requestSaveDraft ?? requestSave}
                            // Review of #2679 should-fix 4: nothing to save while the draft holds the edits.
                            disabled={
                              saveMutation.isPending ||
                              stagingActive ||
                              !!draftState?.savingDraft ||
                              (!!draftState?.saveDraft && !!draftState.draftSavedAt)
                            }
                            aria-label={draftState?.saveDraft ? tIde("saveDraft") : t("savePageAriaLabel")}
                            aria-keyshortcuts={ariaKeyShortcuts(EDITOR_SHORTCUTS.save)}
                          >
                            <Save className="h-3.5 w-3.5" aria-hidden="true" />
                            {!saveIconOnly && (draftState?.saveDraft ? tIde("saveDraft") : t("savePage"))}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>
                          <Text>{draftState?.saveDraft ? tIde("saveDraft") : t("savePageTooltip")}</Text>
                        </TooltipContent>
                      </Tooltip>
                      <Button
                        variant="brand"
                        size={dockedPreview ? "touch" : "lg"}
                        className="shrink-0 gap-1.5 px-3 text-sm"
                        data-slot="page-editor-primary-action"
                        {...(draftState?.saveDraft && anchorProps("page-editor.save"))}
                        disabled={
                          saveMutation.isPending || stagingActive || (!draftState?.saveDraft && !selectedBoardId)
                        }
                        onClick={draftState?.saveDraft ? requestSave : () => requestShowNowRef.current()}
                        aria-keyshortcuts={ariaKeyShortcuts(EDITOR_SHORTCUTS.saveAndShow)}
                      >
                        <Send className="size-4" aria-hidden="true" />
                        {draftState?.saveDraft ? tIde("saveAndUpdate") : tTouch("showNow")}
                      </Button>
                    </Flex>
                  </TooltipProvider>
                </Flex>
                {dockedPreview && sheetPickers && (
                  <Text
                    size="xs"
                    tone="muted"
                    // A finger's 44 px row on every page, 2 px under the buttons (F8-2,
                    // 504:81834); with the notice the row does not clip, so Start fresh's
                    // target is whole.
                    className={cn(
                      "pointer-events-none block h-5 px-1.5 font-mono leading-5",
                      "pointer-coarse:mt-0.5 pointer-coarse:h-11 pointer-coarse:leading-11",
                      restoredNotice && !draftState?.label ? "overflow-visible" : "truncate",
                    )}
                    title={phoneStateTitle}
                    data-testid="page-editor-save-state"
                  >
                    {restoredNotice && !draftState?.label ? (
                      // F7-2: the notice and its way out on one line that never wraps;
                      // where the words cannot fit, "Restored · Start fresh".
                      <Text
                        as="span"
                        size="xs"
                        className="@container/state-line flex h-full w-full min-w-0 items-center"
                      >
                        <Text as="span" size="xs" className="hidden truncate @min-[19rem]/state-line:inline">
                          {tHeader("restoredTyping")}
                        </Text>
                        <Text as="span" size="xs" className="truncate @min-[19rem]/state-line:hidden">
                          {tHeader("restoredShort")}
                        </Text>
                        <Text as="span" size="xs" aria-hidden className="shrink-0 whitespace-pre">
                          {" · "}
                        </Text>
                        {startFreshButton("phone")}
                      </Text>
                    ) : (
                      phoneState
                    )}
                  </Text>
                )}
              </CardHeader>
              <Box className="px-0 lg:px-4">
                {pixelBoard && (
                  <Flex align="center" justify="between" gap="2" className="flex-wrap">
                    {pixelBoard && (
                      <Flex
                        role="group"
                        aria-label={t("editingSurfaceLabel")}
                        className="rounded-lg border p-1"
                        gap="1"
                      >
                        <Button
                          size="sm"
                          variant={editingSurface === "text" ? "secondary" : "ghost"}
                          aria-pressed={editingSurface === "text"}
                          onClick={() => setEditingSurface("text")}
                        >
                          {t("textMode")}
                        </Button>
                        <Button
                          size="sm"
                          variant={editingSurface === "canvases" ? "secondary" : "ghost"}
                          aria-pressed={editingSurface === "canvases"}
                          onClick={() => setEditingSurface("canvases")}
                        >
                          {t("canvasesMode")}
                        </Button>
                      </Flex>
                    )}
                  </Flex>
                )}
                {toolbarRowShown && (
                  // One row (UX-2-1, 53:137378): the tools hug their width at the left,
                  // "? All shortcuts" sits at the right. The tools' host keeps the
                  // lazy rich toolbar's height from the first paint (BB-E-32).
                  <Flex align="center" gap="2" data-slot="page-editor-toolbar-row" className="min-w-0 py-1">
                    {/* The Explorer toggle's fixed place, open or closed (UX-5-1). */}
                    {workspaceSlots?.toolbarStart && !dockedPreview && (
                      <Box
                        ref={workspaceSlots.toolbarStart}
                        data-slot="page-editor-toolbar-start"
                        className="shrink-0 empty:hidden"
                      />
                    )}
                    {/* A coarse pointer's tools dock at the bottom of the screen instead. */}
                    {!useTouchToolbar && (
                      <Box
                        ref={setToolbarContainer}
                        data-slot="page-editor-toolbar"
                        className={cn(
                          "min-w-0 *:rounded-md",
                          richToolbarExpected && "min-h-12.5",
                          holdToolbar && heldToolbar && "flex flex-col *:flex-1",
                        )}
                        style={
                          holdToolbar && heldToolbar
                            ? { width: heldToolbar.width, minHeight: heldToolbar.height }
                            : undefined
                        }
                      />
                    )}
                    <Box className="ml-auto shrink-0">
                      <EditorShortcutList variant="hint" {...shortcutListProps} />
                    </Box>
                  </Flex>
                )}
                {/* X-6: Plain keeps a toolbar, in the rich tools' box (desktop) or the touch dock. */}
                {/* FABLE-2684 S4: on touch, Plain keeps the dock, so More and the switch stay put. */}
                {(baselineDisplay || editorMode === "plain") && (
                  <PlainTemplateToolbar
                    variant={baselineDisplay ? "baseline" : useTouchToolbar ? "plainTouch" : "plain"}
                    container={baselineDisplay ? undefined : toolbarContainer}
                    onCut={() => plainTextRef.current?.cut()}
                    onCopy={() => plainTextRef.current?.copy()}
                    onPaste={() => plainTextRef.current?.paste()}
                    canUndo={plainHistory.canUndo}
                    canRedo={plainHistory.canRedo}
                    onUndo={() => plainTextRef.current?.undo()}
                    onRedo={() => plainTextRef.current?.redo()}
                    onInsert={(text) => plainTextRef.current?.insert(text)}
                    hasSelection={plainSelection}
                    onFocus={() => plainTextRef.current?.focus()}
                    moreContent={mirrorMoreContent}
                  />
                )}
              </Box>
            </Box>

            {/* Room for the fixed touch toolbar belongs at the end of the
            editor's scroll area (page-editor-shell), not here: the IDE's
            status row and Inspector follow, and 80px of it sat between them
            at every width (BB-B-29). Standalone, the builder keeps it. */}
            <CardContent className={cn("flex flex-col flex-1 min-h-0 px-0 lg:px-4 pt-0", embedded ? "pb-4" : "pb-20")}>
              <Box className="min-w-0">
                {/* F7-2: a restored new page says so in the state line; no banner row moves the workspace. */}
                {/* One workspace (184:159319; BB-E-7): Explorer | template, Console and
                Timeline | preview and Inspector. Each column is its own stack (UX-8-3),
                so nothing that opens in one column moves the other. The Creator IDE
                portals its regions into the column slots, so the DOM (and Tab) order
                follows the columns (BB-E-22). 768–1023 px: template | preview side by
                side, the Inspector under both (61:17544). Below 768 px the columns
                dissolve (display: contents) into the one docked stack. */}
                <Box
                  ref={setWorkspaceElement}
                  data-slot="page-editor-workspace"
                  className={cn(
                    "grid min-w-0 grid-cols-1 items-start gap-0 md:grid-cols-2 md:gap-4 lg:relative lg:gap-6",
                    workspaceSlots
                      ? // The preview gets the wider column (53:137378) until the Explorer opens (184:159319).
                        // From the shell's state, not `:has()`: Chrome re-matched that a frame
                        // late when the IDE's Explorer replaced the placeholder (UX-8-3).
                        // Closed, the Explorer takes no column: its toggle is in the toolbar row (UX-5-1).
                        // Below 1280 an open Explorer overlays the template instead (D8).
                        explorerColumn
                        ? "lg:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)]"
                        : // A board wider than 22 columns keeps 26rem for the template, which
                          // holds its numbers, a band rail and the columns at the 10 px floor
                          // (FABLE-2685 M3, 445:72720 draws 34 × 10 px fitting at 1024).
                          // Canvas stage A1 (3.11): on Canvases the panel is 22rem and the
                          // stage takes the rest, so a 32-column board fits at 4× at 1440.
                          canvasesSurface
                          ? "lg:grid-cols-[22rem_minmax(0,1fr)]"
                          : dims.cols > 22
                            ? "lg:grid-cols-[minmax(26rem,2fr)_minmax(0,3fr)]"
                            : "lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
                      : canvasesSurface
                        ? "lg:grid-cols-[22rem_minmax(0,1fr)]"
                        : "lg:grid-cols-2",
                  )}
                >
                  {workspaceSlots && (
                    <Box
                      ref={workspaceSlots.explorer}
                      data-slot="page-editor-explorer-column"
                      data-overlay={explorerOpen && !wideEditor ? "" : undefined}
                      className={cn(
                        "hidden min-w-0",
                        explorerColumn && "lg:col-start-1 lg:row-start-1 lg:block lg:self-stretch",
                        // D8 (DD-W157): at 1024–1279 the open Explorer is a panel over the
                        // template column, not a third column (three columns in ~900 px
                        // starve the template). Out of the grid's flow, so the template
                        // never moves when it opens or closes.
                        explorerOpen &&
                          !wideEditor &&
                          "lg:absolute lg:inset-y-0 lg:left-0 lg:z-30 lg:block lg:*:shadow-lg",
                      )}
                    />
                  )}
                  <Box
                    data-slot="page-editor-template-column"
                    className={cn(
                      "contents md:flex md:min-w-0 md:flex-col md:gap-4",
                      workspaceSlots && (explorerColumn ? "lg:col-start-2" : "lg:col-start-1"),
                      workspaceSlots && "lg:row-start-1",
                    )}
                  >
                    {/* Keep both surfaces mounted so switching preserves selection, undo and canvas tools. */}
                    <Box
                      hidden={!!pixelBoard && editingSurface !== "text"}
                      className="order-1 min-w-0 px-2 lg:order-none lg:px-0"
                    >
                      <Stack gap="3" className="min-w-0">
                        {complexEditing.active && (
                          <Suspense fallback={null}>
                            <ComplexTemplateHeader
                              complex={complexEditing}
                              editorRootRef={
                                editorMode === "rich" && !baselineDisplay
                                  ? richTemplateContainerRef
                                  : plainTemplateContainerRef
                              }
                            />
                          </Suspense>
                        )}
                        {/* The rich editor owns its card header (FABLE-2648 ruling): "Template"
                        and Rich | Plain go in as its title, the count and caret are its own,
                        all in one card row (184:159319, UX-3-3). The other editors keep the
                        title row above the field, before it at every width (UX-10-1). */}
                        {/* Plain's title is in its card (X-6), so the card starts where the rich one does. */}
                        {!templateCardHeader && !plainCard && templateTitle}
                        {editorMode === "rich" && !baselineDisplay ? (
                          <Box
                            ref={richTemplateContainerRef}
                            data-slot="page-editor-template-card"
                            {...anchorProps("page-editor.template")}
                            className={cn(
                              "relative",
                              drawRulerBox &&
                                "[&_[data-testid=template-ruler-end]]:invisible [&_[data-testid=template-ruler]]:invisible",
                              // W-9: as tall as the preview card when side by side, drawing or not (X-6).
                              splitWorkspace && "flex min-h-(--preview-card-h) flex-col",
                            )}
                          >
                            {/* The card's header row: the shortcut list's anchor. */}
                            <Box
                              ref={templateCardAnchorRef}
                              aria-hidden
                              className="pointer-events-none absolute left-0 right-0 top-0 h-10"
                            />
                            {/* Template editor with device-specific dimensions */}
                            <Suspense
                              fallback={
                                <TemplateCardPlaceholder
                                  boardLines={numLines}
                                  cardTitle={templateCardHeader ? templateTitle : undefined}
                                />
                              }
                            >
                              {editorCharset ? (
                                // An LED target: its own character set decides what the
                                // editor reads, offers and keeps (spans, icons, case).
                                // No draw mode — it paints flap tiles.
                                <CharsetTemplateEditor
                                  canvasRegions={pixelBoard ? canvases : undefined}
                                  // L8-3 (498:81611): a click selects the canvas in place; Enter,
                                  // Space or a double-click open it. Selecting moves no focus (LED-B2).
                                  selectedCanvasId={textCanvasId}
                                  onCanvasActivate={(id, how) => {
                                    setTextCanvasId(id);
                                    if (how === "open") setEditingSurface("canvases");
                                    canvasesPanelRef.current?.activateCanvas(id);
                                    setStage({ activeId: id, selected: false, activated: true });
                                    // FABLE-2703: the region goes with the Text surface; focus goes
                                    // to the canvas's chip, never <body>.
                                    if (how === "open")
                                      requestAnimationFrame(() => {
                                        // Focus left on the hidden region (or dropped to <body>) moves.
                                        const active = document.activeElement;
                                        if (
                                          active &&
                                          active !== document.body &&
                                          active.isConnected &&
                                          !active.closest('[data-slot="charset-editor-host"]')
                                        )
                                          return;
                                        document
                                          .querySelector<HTMLElement>(
                                            '[data-slot="page-editor-canvases-panel"] [data-slot="canvas-chips"] [aria-pressed="true"]',
                                          )
                                          ?.focus();
                                      });
                                  }}
                                  moreContent={mirrorMoreContent}
                                  toolsHidden={canvasBarShown}
                                  charset={editorCharset}
                                  value={newPageEmpty ? "" : templateLines.join("\n")}
                                  onChange={handleRichEditorChange}
                                  lineAlignments={lineAlignments}
                                  lineWrapEnabled={lineWrapEnabled}
                                  onLineAlignmentChange={(lineIndex, alignment) => {
                                    setLineAlignments((prev) => {
                                      const next = [...prev];
                                      next[lineIndex] = alignment;
                                      return next;
                                    });
                                  }}
                                  onLineWrapChange={(lineIndex, wrapEnabled) => {
                                    setLineWrapEnabled((prev) => {
                                      const next = [...prev];
                                      next[lineIndex] = wrapEnabled;
                                      return next;
                                    });
                                  }}
                                  // X-14: any empty template asks what the board should say, saved or new.
                                  placeholder={tTouch("emptyPrompt", {
                                    board: previewBoard?.name ?? tTouch("thisDisplay"),
                                  })}
                                  boardWidth={dims.cols}
                                  boardLines={numLines}
                                  deviceType={deviceType}
                                  code62Glyph={effectiveCode62Glyph}
                                  // No Import here: the LED editor (kit) has no one-step replace
                                  // to undo it with (DD-W167, KIT-ASKS).
                                />
                              ) : (
                                <TipTapTemplateEditor
                                  className="flex-1"
                                  cardTitle={templateTitle}
                                  cardFooter={newPageEmpty ? starterRow : undefined}
                                  reserveCaptionLine
                                  ref={tipTapRef}
                                  scrollMargin={caretScrollMargin}
                                  value={newPageEmpty ? "" : templateLines.join("\n")}
                                  onChange={handleRichEditorChange}
                                  lineAlignments={lineAlignments}
                                  lineWrapEnabled={lineWrapEnabled}
                                  onLineAlignmentChange={(lineIndex, alignment) => {
                                    setLineAlignments((prev) => {
                                      const newAlignments = [...prev];
                                      newAlignments[lineIndex] = alignment;
                                      return newAlignments;
                                    });
                                  }}
                                  onLineWrapChange={(lineIndex, wrapEnabled) => {
                                    setLineWrapEnabled((prev) => {
                                      const newWrapStates = [...prev];
                                      newWrapStates[lineIndex] = wrapEnabled;
                                      return newWrapStates;
                                    });
                                  }}
                                  // X-14: any empty template asks what the board should say, saved or new.
                                  placeholder={tTouch("emptyPrompt", {
                                    board: previewBoard?.name ?? tTouch("thisDisplay"),
                                  })}
                                  showAlignmentControls={true}
                                  showToolbar={true}
                                  boardWidth={dims.cols}
                                  boardLines={numLines}
                                  deviceType={deviceType}
                                  code62Glyph={effectiveCode62Glyph}
                                  tileColors={previewTileColors}
                                  onSyncFromBoard={() => setImportOpen(true)}
                                  drawMode={drawMode}
                                  onDrawModeToggle={() => setDrawMode((v) => !v)}
                                  drawBrush={drawBrush}
                                  onDrawBrushChange={setDrawBrush}
                                  onDrawHistoryEvent={handleDrawHistoryEvent}
                                  boardName={previewBoard?.name}
                                  cutLines={lineOverflows.map((overflow) => overflow.line)}
                                  rowBands={rowBandsEnabled ? { onChange: applyTemplateRows } : undefined}
                                  previewRows={renderedRows}
                                  previewLineReports={shownLineReports}
                                  toolbarContainer={toolbarContainer}
                                  toolbarMoreContent={mirrorMoreContent}
                                />
                              )}
                            </Suspense>
                            {/* While drawing, the disabled Replay says why on hover (X-6). */}
                            {drawMode && (
                              <DisabledToolReasons reasons={{ [tTouch("replay")]: t("finishDrawingToReplay") }} />
                            )}
                            {/* X-6: said in the card's own foot, so the caption moves nothing.
                              F6-5 (474:78212): on a page with a column ruler it takes the
                              ruler row's box instead, the column numbers giving way. */}
                            {drawMode && (
                              <Text
                                as="p"
                                size="xs"
                                tone="muted"
                                data-slot="page-editor-drawing-caption"
                                data-in-ruler={drawRulerBox ? "" : undefined}
                                className={cn(
                                  "pointer-events-none absolute left-3 right-3 truncate",
                                  drawRulerBox ? "flex items-center bg-warning/15 px-2 text-foreground" : "bottom-2",
                                )}
                                style={
                                  drawRulerBox ? { top: drawRulerBox.top, height: drawRulerBox.height } : undefined
                                }
                              >
                                {t(coarseDrawing ? "drawingCaptionTouch" : "drawingCaption")}
                              </Text>
                            )}
                          </Box>
                        ) : (
                          <Box
                            ref={plainTemplateContainerRef}
                            data-slot="page-editor-template-card"
                            {...anchorProps("page-editor.template")}
                            className={cn(
                              plainCard && "flex flex-col gap-2",
                              // FABLE-2677: as tall as the preview card when side by side, as Rich is.
                              plainCard && splitWorkspace && "min-h-(--preview-card-h)",
                            )}
                          >
                            <PlainTextEditor
                              // Y-5: one card header in both modes, the title and count inside the card.
                              header={plainCard ? templateTitle : undefined}
                              variableSuggestions={plainCard}
                              onSelectionChange={setPlainSelection}
                              fill={plainCard && splitWorkspace}
                              ref={plainTextRef}
                              onHistoryChange={setPlainHistory}
                              id="page-template-plain"
                              lineMarkers={pixelBoard ? canvasMarkers(canvases, numLines) : undefined}
                              lineMarkerTitle={tCanvas("markerTitle")}
                              value={newPageEmpty ? "" : templateLines.join("\n")}
                              onChange={(newValue) => {
                                setTemplateInputStarted(true);
                                setTemplateLines(newValue.split("\n"));
                              }}
                              placeholder={
                                newPageEmpty
                                  ? tTouch("emptyPrompt", { board: previewBoard?.name ?? tTouch("thisDisplay") })
                                  : t("plainEditorPlaceholder")
                              }
                              boardLines={numLines}
                              boardWidth={dims.cols}
                              help={
                                baselineDisplay ? (
                                  <Text size="xs" tone="muted">
                                    {tTouch("plainTemplateHelp")}
                                  </Text>
                                ) : undefined
                              }
                            />
                          </Box>
                        )}
                        {/* The starter row; the rich card has it in its quiet area (W-9). */}
                        {newPageEmpty && !(editorMode === "rich" && !baselineDisplay && !editorCharset) && starterRow}

                        {/* Line count warning, only where the editor's own caption is
                      replaced; elsewhere the caption already says it (BB-E-10). */}
                        {lineCount > numLines && baselineDisplay && (
                          <Flex
                            align="start"
                            gap="2"
                            className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-xs text-warning"
                          >
                            <Text as="span" size="xs" weight="medium" tone="warning" className="shrink-0">
                              {t("warningLabel")}
                            </Text>
                            <Text as="span" size="xs" tone="warning">
                              {t("lineCountWarning", { lineCount, maxLines: numLines })}
                            </Text>
                          </Flex>
                        )}

                        {/* Wrap budget warnings */}
                        {wrapBudgetWarnings.map((lineNumber) => (
                          <Flex
                            key={`wrap-budget-${lineNumber}`}
                            align="start"
                            gap="2"
                            className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-xs text-warning"
                          >
                            <Text as="span" size="xs" weight="medium" tone="warning" className="shrink-0">
                              {t("warningLabel")}
                            </Text>
                            <Text as="span" size="xs" tone="warning">
                              {t("wrapBudgetWarning", { lineNumber })}
                            </Text>
                          </Flex>
                        ))}

                        {/* Cells the target board's character set draws differently
                      (the server's charset_issues for the rendered page). */}
                        {/* Where the Creator IDE is, these are its Warnings: said once, there (UX-6-2). */}
                        {charsetIssues.length > 0 && !(workspaceSlots && pageId) && (
                          <Flex
                            align="start"
                            gap="2"
                            data-testid="charset-issues"
                            className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-xs text-warning"
                          >
                            <Text as="span" size="xs" weight="medium" tone="warning" className="shrink-0">
                              {t("warningLabel")}
                            </Text>
                            <Stack gap="1">
                              {charsetIssues.slice(0, MAX_CHARSET_ISSUES_SHOWN).map((issue) => (
                                <Text as="span" size="xs" tone="warning" key={`${issue.row}-${issue.col}`}>
                                  {t("charsetIssue", {
                                    line: issue.row + 1,
                                    column: issue.col + 1,
                                    written: charsetTokenText(issue.token),
                                    shown: charsetTokenText(issue.fallback),
                                  })}
                                </Text>
                              ))}
                              {charsetIssues.length > MAX_CHARSET_ISSUES_SHOWN && (
                                <Text as="span" size="xs" tone="warning">
                                  {t("charsetIssuesMore", { count: charsetIssues.length - MAX_CHARSET_ISSUES_SHOWN })}
                                </Text>
                              )}
                            </Stack>
                          </Flex>
                        )}

                        {/* H4: lines the hub measured past the board's real width. */}
                        <LineOverflowWarnings
                          overflows={lineOverflows}
                          pastBoard={lineOverflow.pastBoard}
                          lines={templateLines}
                          rows={dims.rows}
                          boardName={previewBoard?.name}
                          checkedAt={lineOverflow.checkedAt}
                          touch={useTouchToolbar}
                          wrapped={lineWrapEnabled}
                          onWrap={wrapTemplateLine}
                          // L8-1: only the flap editor takes the plan as one editor step. An LED
                          // page's editor (the kit's) has no handle for it yet, so its rows take
                          // the plan (hostRows): Wrap moves the lines below, as it says.
                          onWrapLines={
                            editorCharset
                              ? undefined
                              : (lines, measure) => tipTapRef.current?.wrapLines(lines, measure) ?? false
                          }
                          onDeletePastLines={
                            editorCharset ? undefined : () => tipTapRef.current?.deletePastLines() ?? false
                          }
                          previewRows={renderedRows}
                          lineReports={shownLineReports}
                          cols={dims.cols}
                          measuring={overflowMeasuring}
                          hostRows={{
                            lines: templateLines,
                            alignments: lineAlignments,
                            wraps: lineWrapEnabled,
                            apply: applyTemplateRows,
                          }}
                        />
                        {/* L8-2 (498:81611): what a Hide canvas covers, said where the text
                          is, with the panel's one quiet line and its Flow around. */}
                        {pixelBoard &&
                          canvases.map((canvas) => {
                            const covered =
                              canvas.text === "flow" ? null : coveredText(canvas.area, boardLines, dims.cols);
                            if (!covered) return null;
                            return (
                              <Flex
                                key={canvas.id}
                                align="center"
                                gap="1"
                                className="w-fit flex-wrap rounded-md border px-2.5 py-1"
                                data-testid="text-canvas-covers"
                              >
                                <Text size="xs" tone="muted">
                                  {tCanvas(covered.first === covered.last ? "coversLine" : "coversLines", {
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
                                  onClick={() => flowAround(canvas.id)}
                                >
                                  {tCanvas("textFlow")}
                                </Button>
                              </Flex>
                            );
                          })}
                        {complexEditing.noteArray && (
                          <Suspense fallback={null}>
                            <NoteSeamSummary straddles={straddles} />
                          </Suspense>
                        )}
                        {formulaIde.leftSlot}
                      </Stack>
                    </Box>

                    {/* Pixel canvases: edited for an LED pixel board; on any other
                      board a page that has them says why their areas are blank. */}
                    {pixelBoard ? (
                      <Box
                        hidden={editingSurface !== "canvases" || canvasBarShown}
                        data-slot="page-editor-canvases-panel"
                        className={cn(
                          // Positioned, so the form's sr-only labels are laid out in the editor's
                          // scroller and never make the document itself scroll (FABLE-2700 must-fix 1).
                          "relative order-1 min-w-0 lg:order-none",
                        )}
                      >
                        {/* On the phone the panel lives in the stage's interim sheet (R2). */}
                        {!canvasBarShown && canvasesPanelNode}
                      </Box>
                    ) : (
                      canvases.length > 0 && (
                        <Alert data-testid="canvas-not-pixel-notice">
                          <AlertDescription>{tCanvas("notPixelNotice")}</AlertDescription>
                        </Alert>
                      )
                    )}
                    {/* The foot of the template column: the Console and Timeline. */}
                    {workspaceSlots && <Box ref={workspaceSlots.template} className="order-4 min-w-0 md:order-none" />}
                  </Box>
                  <Box
                    data-slot="page-editor-preview-column"
                    className={cn(
                      "contents md:flex md:min-w-0 md:flex-col md:gap-4",
                      workspaceSlots && (explorerColumn ? "lg:col-start-3" : "lg:col-start-2"),
                      workspaceSlots && "lg:row-start-1",
                    )}
                  >
                    {/* The sticky preview travels within this stack, as far as the template
                    card reaches, and never over the Inspector under it (BB-E-7). */}
                    <Box
                      data-slot="page-editor-preview-stack"
                      className={cn(
                        "contents md:flex md:min-w-0 md:flex-col md:gap-4 lg:min-h-(--template-card-reach)",
                        // L1-3: on the Canvases surface the board stays beside the form at
                        // every two-column width (768 up); in Text, 768–1023 keeps its
                        // workbench right under the preview as before.
                        pixelBoard && editingSurface === "canvases" && "md:min-h-(--template-card-reach)",
                      )}
                    >
                      {/* Preview is shared by both modes; the dock stays visible below 1024 px. */}
                      <EditorPreview
                        ref={dockPreviewRef}
                        id="page-editor-preview"
                        variant={dockedPreview ? "docked" : "pane"}
                        className={cn(
                          "@container/preview order-first lg:order-none min-w-0",
                          dockedPreview
                            ? !splitWorkspace
                              ? // F8-1 (503:81624): one column, the header scrolls away and the
                                // preview docks at the top of the viewport: nothing is painted
                                // above a docked board.
                                "top-[env(safe-area-inset-top,0px)] scroll-mt-[env(safe-area-inset-top,0px)] px-0"
                              : "top-16 scroll-mt-16 px-0 pointer-coarse:top-23 pointer-coarse:scroll-mt-23"
                            : "top-[var(--editor-chrome-h,4rem)] scroll-mt-[var(--editor-chrome-h,4rem)]",
                          // A landscape phone has no height for a docked board: it
                          // scrolls with the template instead (BB-B-4).
                          dockedPreview && "[@media(max-height:500px)]:static",
                          // F7-5: at 900 the board's name keeps 14 characters before the controls
                          // give way. Narrower (768's half-width card, with a new page's picker)
                          // there is no such room, and View and More must stay in the card (M3).
                          dockedPreview && "min-[880px]:[&_[data-slot=editor-preview-header]>[id]]:min-w-[14ch]",
                          // FABLE-2703: the title picker's 44 px finger target reaches past the
                          // title's own line; its text truncates in its own spans.
                          titlePicker && "pointer-coarse:[&_[data-slot=editor-preview-header]>[id]]:overflow-visible",
                        )}
                        // One stable title (BB-E-5): Sample shows in the switch and the dot, not
                        // by renaming the card, so the header never reflows. F7-5 (482:79136):
                        // under 1024 the words give way to the board, "Den TV (Panel) · 34 × 14";
                        // the dot stays and a screen reader still hears "Live preview".
                        title={
                          dockedPreview && !baselineDisplay
                            ? // Kit ask (KIT-ASKS W9-A): EditorPreview's `title` as a ReactNode.
                              (dockTitle as unknown as string)
                            : baselineDisplay
                              ? tTouch("plainText")
                              : tTouch("livePreview")
                        }
                        dotStatus={baselineDisplay ? "warning" : (formulaIde.dotStatus ?? "success")}
                        // D3 (DD-W159): a saved page's meta is plain text (its display is
                        // Inspector › Shows on's); a new page's is the target popover. The dock keeps the name.
                        boardName={dockedPreview && baselineDisplay ? previewBoard?.name : undefined}
                        details={
                          dockedPreview ? undefined : pageId || drawMode ? (
                            <Text
                              as="span"
                              size="xs"
                              tone="muted"
                              weight="medium"
                              {...anchorProps("page-editor.device")}
                              title={previewTargetLabel}
                              data-testid="preview-target-meta"
                              // X-16 (FABLE-2682): a drop order, not an ellipsis. The board name
                              // leads and stays: it is what the preview is of. The second part
                              // (the model, or while drawing the paint hint, X-6) carries the
                              // separator and wraps whole onto the line the fixed height clips.
                              // Only a name too long for the slot alone is cut, as a last resort.
                              className="flex h-4 min-w-0 flex-wrap overflow-hidden whitespace-pre font-mono leading-4"
                            >
                              {/* With no name to hold the line, this keeps a part too wide for it
                                from sitting there cut: flex-wrap never moves a line's only item. */}
                              {!previewBoard?.name && (
                                <Text as="span" size="xs" aria-hidden="true" className="h-4 w-0" />
                              )}
                              {previewBoard?.name && (
                                <Text
                                  as="span"
                                  size="xs"
                                  data-testid="preview-target-board"
                                  className="min-w-0 truncate"
                                >
                                  {previewBoard.name}
                                </Text>
                              )}
                              {(drawMode || previewTargetModel) && (
                                <Text
                                  as="span"
                                  size="xs"
                                  data-testid={drawMode ? "preview-target-hint" : "preview-target-model"}
                                  className="shrink-0"
                                >
                                  {`${previewBoard?.name ? " · " : ""}${drawMode ? t("drawPaintHint") : previewTargetModel}`}
                                </Text>
                              )}
                            </Text>
                          ) : (
                            <PreviewTargetPopover
                              target={previewTargetLabel}
                              parts={{ name: previewBoard?.name, model: previewTargetModel }}
                              triggerProps={anchorProps("page-editor.device")}
                            >
                              {previewTargetControls}
                            </PreviewTargetPopover>
                          )
                        }
                        liveAction={
                          showsReplay ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={previewReplay.replay}
                              disabled={!canReplay}
                              title={
                                canReplay
                                  ? tTouch(isLedModel(previewModel) ? "replayHintLed" : "replayHint")
                                  : undefined
                              }
                              data-testid="preview-replay"
                              // The disabled Replay still takes the hover that says why (DisabledToolReasons).
                              className="disabled:pointer-events-auto disabled:cursor-not-allowed"
                            >
                              <Play aria-hidden />
                              {tTouch("replay")}
                            </Button>
                          ) : undefined
                        }
                        live={liveOutputEnabled}
                        onLiveChange={changeMirroring}
                        liveDisabled={(mirrorUnavailable && !liveOutputEnabled) || formulaIde.mirrorLocked}
                        liveLabel={tTouch("mirror")}
                        mirroringLabel={tTouch("mirroring")}
                        statusLine={
                          mirrorUnavailable
                            ? tTouch("targetUnavailable")
                            : liveOutputEnabled
                              ? tTouch("mirrorHint")
                              : undefined
                        }
                        headerAction={
                          // One row (BB-E-5): the meta truncates, the controls never wrap.
                          // FABLE-2691 M3: the row is never wider than the card; the View
                          // label gives way, the picker, pills and More keep their size.
                          <Flex
                            align="center"
                            gap="1"
                            className="min-w-0 shrink flex-nowrap justify-end [&>*:not([data-testid=preview-data-controls])]:shrink-0"
                          >
                            {dockedPreview && !pageId && !titlePicker && (
                              <PreviewTargetPopover
                                target={previewTargetLabel}
                                variant="icon"
                                triggerProps={anchorProps("page-editor.device")}
                              >
                                {previewTargetControls}
                              </PreviewTargetPopover>
                            )}
                            {/* UX-4-1: Live | Sample | Missing, the time chip and ⋯ View (DD-W156). */}
                            {!baselineDisplay && (
                              <PreviewHeaderControls
                                data={switchesInMenu ? formulaIde.dataView : formulaIde.view}
                                zoom={complexEditing.ownsZoom || fitShrinks ? previewZoom : null}
                                zoomKeys={previewZoom}
                                ruler={
                                  complexEditing.bigBoard
                                    ? { on: complexEditing.rulerOpen, onChange: complexEditing.setRulerOpen }
                                    : null
                                }
                                boardColor={
                                  pageId && !dockedPreview
                                    ? { value: effectiveBoardColor, onChange: setPreviewBoardColor }
                                    : null
                                }
                                size={dockedPreview ? "touch" : "default"}
                                switchesInMenu={switchesInMenu}
                                chips={
                                  baselineDisplay || chipsInMore || switchesInHeader
                                    ? null
                                    : { value: chipsShow, onChange: setChipsShow, disabled: editorMode === "plain" }
                                }
                              />
                            )}
                            {dockedPreview &&
                              !baselineDisplay &&
                              // Plain keeps the dock (and its More) on touch too (FABLE-2684 S4).
                              !useTouchToolbar &&
                              (sheetPickers ? (
                                <ToolbarDropdown
                                  label={tToolbar("more")}
                                  icon={<Ellipsis />}
                                  size="touch"
                                  presentation="sheet"
                                >
                                  {mirrorMoreContent}
                                </ToolbarDropdown>
                              ) : (
                                // F8-5 (505:81849): More is one line, a word in the header's button style.
                                <EditorAnchoredTool label={tToolbar("more")} icon={<Ellipsis />} trigger="button">
                                  {() => mirrorMoreContent}
                                </EditorAnchoredTool>
                              ))}
                          </Flex>
                        }
                      >
                        {complexEditing.bigBoard && (
                          <Suspense fallback={null}>
                            <ComplexPreviewRuler complex={complexEditing} />
                          </Suspense>
                        )}
                        {/* Enlarged, the board runs past the screen: the way back is said above it. */}
                        {ledCapTouch && ledEnlarged && ledCaption}
                        <Box
                          ref={setBoardBox}
                          data-slot="preview-board-box"
                          className={cn(
                            "relative min-w-0",
                            // F6-5: while drawing too, or the kit's "Overview · 34 columns" line
                            // comes back under the board and pushes the card 26 px.
                            (bigPreview || (drawMode && isBigBoard(dims) && !baselineDisplay)) &&
                              "[&_[data-slot=board-viewport-indicator]]:hidden",
                          )}
                        >
                          {/* Review of #2688 M3: 10 px under the board, always, for the
                            "+51 cut off" badge, so it never lies on the caption. */}
                          <Box
                            ref={setBoardClip}
                            className={cn("min-w-0 pb-2.5", holdBoxHeight && fitBoxHeight && "overflow-auto")}
                            style={holdBoxHeight && fitBoxHeight ? { height: fitBoxHeight } : undefined}
                          >
                            {/* One stage element serves 2.9's lenses (previewStage) and 2.10's Inspect (board ref). */}
                            <Flex
                              justify="center"
                              {...formulaIde.boardProps}
                              ref={setPreviewStageElement}
                              className={cn("relative min-w-0", formulaIde.boardProps.className)}
                            >
                              {formulaIde.boardOverlay}
                              {/* H4: where the board cuts a line (BB-E-10, 307:41698). */}
                              {!drawMode && !baselineDisplay && !desktopStage && (
                                <PreviewCutMarkers
                                  stage={previewStage}
                                  overflows={lineOverflows}
                                  rows={dims.rows}
                                  cols={dims.cols}
                                  wrapped={lineWrapEnabled}
                                  lines={templateLines}
                                  previewRows={renderedRows}
                                  lineReports={shownLineReports}
                                  // F8-3 (W10-B): no cut claim on the board while the card is checking.
                                  measuring={overflowMeasuring}
                                />
                              )}
                              {baselineDisplay ? (
                                <Alert variant="warning" className="w-full">
                                  <AlertDescription>
                                    <Stack gap="2">
                                      <Text weight="semibold">{tTouch("unknownDisplay")}</Text>
                                      <Text>{tTouch("plainTextOnly")}</Text>
                                      <Box className="rounded-lg border bg-background p-3">
                                        <Text className="whitespace-pre-wrap font-mono">{editorPreviewMessage}</Text>
                                      </Box>
                                    </Stack>
                                  </AlertDescription>
                                </Alert>
                              ) : desktopStage ? (
                                // Canvas stage A1: the board is where a canvas is placed.
                                stageNode(false, { className: "w-full", style: { height: desktopStageHeight } })
                              ) : (
                                <DrawableBoardPreview
                                  active={drawMode}
                                  onStrokePreview={setStrokePreviewCells}
                                  onStrokeCommit={handleStrokeCommit}
                                >
                                  {/* An LED target board previews as its LED matrix; draw
                              mode hit-tests flap tiles, so it stays on the flaps. */}
                                  <LedPreviewCap
                                    board={ledCapped ? pixelBoard : null}
                                    height={ledCap.height}
                                    interactive={ledCapTouch}
                                    enlarged={ledEnlarged}
                                    onEnlargedChange={setLedEnlarged}
                                    label={tLed("boardEnlarge")}
                                  >
                                    <DevicePreview
                                      model={drawMode ? null : previewModel}
                                      ledLayout={previewBoard?.led_layout}
                                      layers={drawMode ? undefined : previewReplay.layers}
                                      // D7 on an LED board too: edits snap, only Replay plays.
                                      message={drawMode ? shownPreviewMessage : previewReplay.message}
                                      animate={!drawMode && previewReplay.animate}
                                      transition={previewBoard?.transition}
                                      size={dockedPreview ? "sm" : "md"}
                                    >
                                      <ScaledBoardDisplay
                                        message={previewReplay.message}
                                        // D7: edits snap; only Replay flaps.
                                        animate={previewReplay.animate}
                                        isLoading={
                                          drawMode
                                            ? false
                                            : (() => {
                                                const hasContent = debouncedTemplateLines.some(
                                                  (line) => line.trim().length > 0,
                                                );
                                                const isPending = previewMutation.isPending;
                                                const shouldIgnore = shouldIgnoreNextResponse.current;

                                                if (isTransitioning) return true;
                                                if (preview !== null) return false;
                                                if (!hasContent) return false;
                                                if (shouldIgnore) return false;
                                                return isPending && hasContent;
                                              })()
                                        }
                                        isStatic={drawMode}
                                        size={
                                          complexEditing.ownsZoom
                                            ? complexEditing.previewSize
                                            : dockedPreview
                                              ? "sm"
                                              : "md"
                                        }
                                        // Hero layouts settle a board that overflows by a
                                        // little into the pane (tiles stay >= 13 px): a
                                        // Flagship shows whole, Den TV still scrolls (BB-B-11).
                                        layout={dockedPreview ? "phone-hero" : "medium-hero"}
                                        mode={complexEditing.ownsZoom ? complexEditing.previewMode : previewMode}
                                        onModeChange={
                                          complexEditing.ownsZoom ? complexEditing.setMode : changePreviewMode
                                        }
                                        // Zoom is the header's (Fit / Actual, or the View menu): one place (UX-4-2).
                                        showModeToggle={false}
                                        // X-16: one caption line at Actual size; the keys are in the shortcut list.
                                        showHint={false}
                                        labelOverrides={viewportLabels}
                                        boardType={effectiveBoardColor}
                                        tileColors={previewTileColors}
                                        deviceType={deviceType}
                                        code62Glyph={effectiveCode62Glyph}
                                        notesWide={notesWide}
                                        notesTall={notesTall}
                                        gridRows={panelGrid?.rows}
                                        gridCols={panelGrid?.cols}
                                        // DrawableBoardPreview hit-tests strokes through the
                                        // tiles' data-row/data-col attributes; only this
                                        // editor preview opts into emitting them.
                                        emitCellMetadata
                                      />
                                    </DevicePreview>
                                  </LedPreviewCap>
                                </DrawableBoardPreview>
                              )}
                              {complexEditing.noteArray && (
                                <Suspense fallback={null}>
                                  <ComplexPreviewSeams complex={complexEditing} />
                                </Suspense>
                              )}
                            </Flex>
                          </Box>
                          {/* Z-4: the map floats in the board's lower-right corner, 8 px in. F8-4
                            (505:81849): when the cut row is in the lower half of the pane it
                            takes the top-right corner, so the map never sits on the cut. */}
                          {complexEditing.bigBoard && (
                            <Box
                              data-slot="preview-minimap-overlay"
                              data-corner={mapAtTop ? "top" : "bottom"}
                              // Review of #2688 M4: the map only, 110 px wide; the caption says
                              // its title, range and hint.
                              className={cn(
                                "absolute right-2 z-10 w-[110px] empty:hidden",
                                mapAtTop ? "top-2" : "bottom-4.5",
                                "[&_[data-slot=board-minimap]]:gap-0 [&_[data-slot=board-minimap]]:border-0 [&_[data-slot=board-minimap]]:bg-transparent [&_[data-slot=board-minimap]]:p-0",
                                "[&_[data-slot=board-minimap]>*:not([data-slot=board-minimap-surface]):not(.sr-only)]:hidden",
                                "[&_[data-slot=board-minimap-surface]]:w-[110px]",
                              )}
                            >
                              <Suspense fallback={null}>
                                <ComplexPreviewOverview
                                  complex={complexEditing}
                                  board={{
                                    message: shownPreviewMessage,
                                    boardType: effectiveBoardColor,
                                    tileColors: previewTileColors,
                                    deviceType,
                                    code62Glyph: effectiveCode62Glyph,
                                    notesWide,
                                    notesTall,
                                    gridRows: panelGrid?.rows,
                                    gridCols: panelGrid?.cols,
                                  }}
                                  minimapId={complexMinimapId}
                                />
                              </Suspense>
                            </Box>
                          )}
                        </Box>
                        {ledCapTouch && !ledEnlarged && ledCaption}
                        {/* L1-3: the pinned board says a refused canvas edit is not on it (496:81282). */}
                        {pixelBoard && canvasError && (
                          <Text as="p" size="xs" tone="destructive" data-testid="preview-canvas-kept">
                            {tLed("canvasKeptLastGood")}
                          </Text>
                        )}
                        {formulaIde.renderCaption(captionZoom)}

                        {liveTargetPaused && (
                          <Alert id="live-output-paused-notice" className="mt-2">
                            <AlertDescription>{t("livePausedNotice")}</AlertDescription>
                          </Alert>
                        )}
                        <LiveOutputSilenceStrip
                          liveOutputEnabled={liveOutputEnabled}
                          lastSilenced={liveSilenced}
                          silenceActive={liveSilence.active || liveSilenced}
                          overriding={liveOverrideSilence}
                          until={liveSilence.until}
                          onSendAnyway={() => setLiveOverrideSilence(true)}
                          onStopOverriding={() => setLiveOverrideSilence(false)}
                        />
                        {formulaIde.previewFooter}
                        {/* The IDE's status line, in the card's foot (UX-6-2, 184:159319). Its
                      height is kept before the IDE loads, so the card never grows: the
                      saved line's 32 px (its Add to schedule row), not 28 (F6-5). */}
                        {workspaceSlots && splitWorkspace && (
                          <Box
                            ref={workspaceSlots.status}
                            data-slot="page-editor-status-slot"
                            // F8-2: a finger's 44 px from the first paint, the saved line's row.
                            className="min-h-8 min-w-0 pointer-coarse:min-h-11"
                          />
                        )}
                      </EditorPreview>
                    </Box>
                    {/* The foot of the preview column: the Inspector (desktop). The formula
                      workbench takes its rect while open (FABLE-WALK-4 Y-6, 448:72407): one
                      grid cell holds both, the Inspector kept mounted (its tab comes back)
                      but hidden, so neither column moves. After the stack, so the sticky
                      preview never travels over it (FABLE-2649). */}
                    {workspaceSlots && !dockedPreview ? (
                      <Box data-slot="page-editor-preview-foot" className="grid min-w-0 *:[grid-area:1/1]">
                        <Box
                          ref={workspaceSlots.preview}
                          inert={!!formulaIde.rightSlot}
                          className={cn("min-w-0", formulaIde.rightSlot && "invisible")}
                        />
                        {formulaIde.rightSlot && (
                          <Box data-slot="page-editor-workbench" className="min-w-0">
                            {formulaIde.rightSlot}
                          </Box>
                        )}
                      </Box>
                    ) : (
                      formulaIde.rightSlot && (
                        <Box data-slot="page-editor-workbench" className="order-2 min-w-0 lg:order-none">
                          {formulaIde.rightSlot}
                        </Box>
                      )
                    )}
                  </Box>
                  {/* Below 1024 px the IDE stacks under the pair, across both columns (M5). */}
                  {workspaceSlots && dockedPreview && (
                    <Box ref={workspaceSlots.preview} className="order-5 min-w-0 md:col-span-2" />
                  )}
                </Box>
              </Box>
            </CardContent>
          </Card>
        </Box>

        <ChangePageDialog
          open={showPageId !== null}
          onOpenChange={(open) => {
            if (!open) setShowPageId(null);
          }}
          initialPageId={showPageId}
          // W-2 (DD-W172): the editor's Show now is about this page only, and the
          // editor re-reads its display so the state line and pair say it is live.
          pageScoped
          pageName={name}
          onShown={() => void queryClient.invalidateQueries({ queryKey: ["ide", "active"] })}
          board={boardSettings?.boards?.find((board) => board.id === selectedBoardId)}
          isPrimary={boardSettings?.boards?.[0]?.id === selectedBoardId}
          scheduleEnabled={targetDetail?.schedule_enabled ?? previewBoard?.schedule_enabled ?? false}
          nextChange={scheduleNextChange(targetDetail, new Date())}
          silence={liveSilence.active ? { until: liveSilence.until } : null}
        />
        {/* Export dialog */}
        <Dialog open={exportOpen} onOpenChange={setExportOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t("exportDialogTitle")}</DialogTitle>
              <DialogDescription>{t("exportDialogDescription")}</DialogDescription>
            </DialogHeader>
            <Box className="relative">
              <Textarea
                readOnly
                value={exportShareString}
                aria-label={t("exportStringAriaLabel")}
                className="h-28 pr-10 text-xs font-mono bg-muted resize-none"
                onFocus={(e) => e.target.select()}
              />
              <CopyButton
                value={exportShareString}
                size="icon-sm"
                labels={{ copy: t("exportCopyAriaLabel") }}
                className="absolute top-2 right-2 text-muted-foreground hover:text-foreground"
              />
            </Box>
          </DialogContent>
        </Dialog>

        {deleteDialog}
        <ImportFromBoardDialog
          open={importOpen}
          onOpenChange={setImportOpen}
          boardId={previewBoard?.id}
          boardName={previewBoard?.name ?? tTouch("thisDisplay")}
          geometry={{ deviceType, notesWide, notesTall, gridRows, gridCols }}
          savedPage={!!pageId}
          onReplace={replaceFromBoard}
        />
        {formulaIde.overlays}
        {canvasBarShown && pixelBoard && (
          // Canvas stage A1 on a phone (4.11, 4.17, 4.19, 4.20): header, stage, sheet, bar.
          <CanvasPhoneShell
            header={
              <>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-11 shrink-0"
                  onClick={onClose}
                  aria-label={t("backToPages")}
                >
                  <ArrowLeft className="size-4" />
                </Button>
                <Flex role="group" aria-label={t("editingSurfaceLabel")} className="rounded-lg border p-0.5" gap="0.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="min-h-11 min-w-11 px-2"
                    aria-pressed={false}
                    onClick={() => setEditingSurface("text")}
                  >
                    {t("textMode")}
                  </Button>
                  <Button size="sm" variant="secondary" className="min-h-11 min-w-11 px-2" aria-pressed>
                    {t("canvasesMode")}
                  </Button>
                </Flex>
                <Box className="flex-1" />
                <Button
                  variant="secondary"
                  size="icon"
                  className="size-11 shrink-0"
                  hidden={phoneDraftInMore || undefined}
                  onClick={requestSaveDraft ?? requestSave}
                  disabled={
                    saveMutation.isPending ||
                    stagingActive ||
                    !!draftState?.savingDraft ||
                    (!!draftState?.saveDraft && !!draftState.draftSavedAt)
                  }
                  aria-label={draftState?.saveDraft ? tIde("saveDraft") : t("savePageAriaLabel")}
                >
                  <Save className="size-4" aria-hidden="true" />
                </Button>
                <Button
                  variant="brand"
                  className="min-h-11 shrink-0 gap-1.5 px-3 text-sm"
                  disabled={saveMutation.isPending || stagingActive || (!draftState?.saveDraft && !selectedBoardId)}
                  onClick={draftState?.saveDraft ? requestSave : () => requestShowNowRef.current()}
                >
                  <Send className="size-4" aria-hidden="true" />
                  {draftState?.saveDraft ? tIde("saveAndUpdate") : tTouch("showNow")}
                </Button>
              </>
            }
            stage={stageNode(true, {
              className: "h-full",
              boardName: previewBoard?.name ?? tTouch("thisDisplay"),
              overlayStart: (
                <>
                  <CanvasMenuPill
                    canvases={canvases}
                    activeId={stage.activeId}
                    onActivate={(id) => setStage({ activeId: id, selected: false, activated: true })}
                    onAdd={addStageCanvas}
                    onRename={(id, next) => {
                      commitCanvases(canvasesRef.current.map((c) => (c.id === id ? { ...c, id: next } : c)));
                      setStage((current) => ({ ...current, activeId: next }));
                    }}
                    onDelete={deleteStageCanvas}
                  />
                </>
              ),
              overlayEnd: (
                <StageUndoRedo
                  onUndo={undoCanvases}
                  onRedo={redoCanvases}
                  canUndo={canvasHistory.canUndo}
                  canRedo={canvasHistory.canRedo}
                />
              ),
              emptyState: <CanvasEmptyState onAdd={addStageCanvas} />,
            })}
            textMode={
              canvasBarShown && textEdit && stageShape?.type === "text"
                ? textVariables === "none"
                  ? "typing"
                  : textVariables
                : null
            }
            sheetKind={
              !stageCanvas
                ? "none"
                : boundPrompt
                  ? // The prompt's two 44 px answers and its words need more than the 172 peek at 664.
                    "cap"
                  : shapesRow || paintArmed
                    ? "row"
                    : layersSheet || (stageShape && inspectorExpanded)
                      ? "cap"
                      : stageShape || stage.selected
                        ? "peek"
                        : "row"
            }
            sheet={
              stageCanvas &&
              (textEdit && stageShape?.type === "text" ? (
                // B (4.13, 4.14): the input row, and the variable list in the keyboard's place.
                <CanvasTextInput
                  value={stageShape.text}
                  onChange={(text) => changeStageShape({ ...stageShape, text })}
                  onDone={() => commitTextEdit()}
                  mode={textVariables === "none" ? "typing" : textVariables}
                  onModeChange={(mode) => setTextVariables(mode === "typing" ? "none" : mode)}
                  inputRef={phoneTextRef}
                />
              ) : paintArmed && !shapesRow ? (
                // C (4.15): the palette sheet, 120 px, under the board being painted.
                paintPanelFor(true)
              ) : shapesRow ? (
                <CanvasShapesRow
                  armed={stageTool}
                  onPick={(kind) => {
                    setStageTool(kind);
                    setShapesRow(false);
                    // Armed: the next touch on the board draws (focus on the stage, never <body>).
                    requestAnimationFrame(() => focusStage());
                  }}
                />
              ) : boundPrompt ? (
                // 4.18: the prompt takes the sheet's place.
                <CanvasBoundPrompt
                  touch
                  prompt={boundPrompt}
                  fieldLabel={(field) => tCanvas(`fields.${field}`)}
                  onUnbind={unbindPrompt}
                  onKeep={keepPrompt}
                />
              ) : layersSheet ? (
                <CanvasLayersList
                  touch
                  canvasId={stageCanvas.id}
                  shapes={stageCanvas.content?.shapes ?? []}
                  geometry={canvasGeometry?.byId[stageCanvas.id]?.shapes}
                  pixelsPainted={paintedCount(stageCanvas.content?.pixels)}
                  selected={stage.shapeIndex ?? null}
                  editable={!stageCanvas.source?.trim()}
                  contentSize={
                    stageCanvas.content?.size ??
                    (() => {
                      const px = canvasPixelSize(stageCanvas, pixelBoard);
                      return px ? ([px.width, px.height] as const) : undefined;
                    })()
                  }
                  onSelect={(index) => {
                    setStage((current) => ({ ...current, selected: false, activated: true, shapeIndex: index }));
                  }}
                  onChange={(change) =>
                    commitCanvases(
                      canvasesRef.current.map((c) =>
                        c.id === stageCanvas.id
                          ? { ...c, content: { ...(c.content ?? {}), shapes: change.shapes } }
                          : c,
                      ),
                    )
                  }
                  onClearPixels={() =>
                    commitCanvases(
                      canvasesRef.current.map((c) =>
                        c.id === stageCanvas.id
                          ? {
                              ...c,
                              content: {
                                ...(c.content ?? {}),
                                pixels: (c.content?.pixels ?? []).map((row) => row.replace(/[^.]/g, ".")),
                              },
                            }
                          : c,
                      ),
                    )
                  }
                />
              ) : stageShape && stage.shapeIndex != null ? (
                <CanvasShapeInspector
                  key={`${stageCanvas.id}:${stage.shapeIndex}`}
                  touch
                  expanded={inspectorExpanded}
                  onExpandedChange={setInspectorExpanded}
                  shape={stageShape}
                  index={stage.shapeIndex}
                  geometry={canvasGeometry?.byId[stageCanvas.id]?.shapes.filter((e) => e.index === stage.shapeIndex)}
                  focusTextSignal={editTextSignal}
                  onFocusTextDone={() => setEditTextSignal(0)}
                  title={
                    <Text size="sm" weight="medium" className="truncate">
                      {shapeLabel(stageCanvas.content?.shapes ?? [], stage.shapeIndex, tShapes, tCanvas)}
                    </Text>
                  }
                  onChange={changeStageShape}
                />
              ) : stage.selected ? (
                <Stack gap="2">
                  {/* B (3.16): a new canvas opens selected and empty: its quick starts come first. */}
                  {stageCanvasEmpty && <CanvasQuickStarts touch onStart={quickStart} />}
                  <CanvasAreaStepper
                    area={stageCanvas.area}
                    grid={{ rows: dims.rows, cols: dims.cols }}
                    onAreaChange={(area, burst) =>
                      commitCanvases(
                        canvasesRef.current.map((c) =>
                          c.id === stageCanvas.id ? areaEdit(c, area, pixelBoard, "move-with-canvas").canvas : c,
                        ),
                        { key: `${burst}:${stageCanvas.id}`, burstMs: TYPING_BURST_MS },
                      )
                    }
                  />
                </Stack>
              ) : stageCanvasEmpty ? (
                // B (3.16): an empty canvas's quick starts in the row sheet.
                <CanvasQuickStarts touch onStart={quickStart} />
              ) : (
                <Text size="sm" tone="muted" data-slot="canvas-phone-hint">
                  {stageCanvas.source?.trim() ? tStage("sourceHint") : tStage("activeHint")}
                </Text>
              ))
            }
            bar={
              <CanvasTouchBar
                controls={canvasesPanelRef}
                tool={stageTool}
                onToolChange={setBarTool}
                sheet={interimSheet}
                onOpenSheet={openInterim}
                hasCanvas={!!stageCanvas}
                onAddCanvas={addStageCanvas}
                canAddCanvas={canvases.length < MAX_CANVASES}
                layersOpen={layersSheet}
                onToggleLayers={() => {
                  setShapesRow(false);
                  // Layers while painting: the brush goes down and the list opens (FABLE-2712 must-fix 4).
                  if (isPaintTool(stageTool)) {
                    setStageTool("select");
                    setLayersSheet(true);
                    return;
                  }
                  setLayersSheet((open) => !open);
                }}
                canPlace={!!stageCanvas && shapesEditable(stageCanvas, pixelBoard)}
                shapesOpen={shapesRow}
                onToggleShapes={() => {
                  setLayersSheet(false);
                  setShapesRow((open) => !open);
                }}
              />
            }
            interim={canvasesPanelNode}
            interimOpen={!!interimSheet}
            onCloseInterim={closeInterim}
          />
        )}
      </EditorTileColors>
    </FormulaIdeContext.Provider>
  );
});
PageBuilder.displayName = "PageBuilder";
