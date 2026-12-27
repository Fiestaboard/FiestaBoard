"use client";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Box,
  Button,
  characterSetForDevice,
  characterSetForModel,
  type DeviceModel,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Flex,
  Input,
  Label,
  parseLine,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Stack,
  Text,
  Textarea,
  validateMessage,
} from "@fiestaboard/ui";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, Save } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { DevicePreview } from "@/components/device-preview";
import { HomeConnectionNotice } from "@/components/home/connection-notice";
import { defaultDurationChoice, DurationStep } from "@/components/home/duration-step";
import { type DurationChoice, durationMinutes, type ScheduleNextChange } from "@/components/home/home-status";
import { dismissOverrideUndo, nudgeDisplay, useRefreshHomeStatus } from "@/components/home/use-home-data";
import { PHONE_QUERY, useMediaQuery } from "@/components/home/use-media-query";
import { ScaledBoardDisplay } from "@/components/scaled-board-display";
import { SilenceNotice } from "@/components/silence-notice";
import Link from "@/components/smart-link";
import { queryKeys } from "@/hooks/use-board";
import { useCloseOnBack } from "@/hooks/use-close-on-back";
import { useDepsChanged } from "@/hooks/use-deps-changed";
import { useHubConnection } from "@/hooks/use-hub-connection";
import { useRouter } from "@/hooks/use-router";
import { useTranslations } from "@/i18n/translations";
import type { BoardLedLayout, DeviceType, PageCreate, SetTemporaryOverrideRequest } from "@/lib/api";
import { api } from "@/lib/api";
import { resolveDimensions } from "@/lib/board-dimensions";
import { drawnDifferently } from "@/lib/charset-issues";

const PREVIEW_DEBOUNCE_MS = 250;

interface ComposePageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Geometry of the board this message will be SENT to — which is the primary
   * board, not necessarily the one selected in the sidebar. The caller resolves
   * that; the dialog just previews and validates against what it is given.
   */
  deviceType?: DeviceType;
  notesWide?: number;
  notesTall?: number;
  /** A panel board's character grid (only used when deviceType === "panel"). */
  gridRows?: number | null;
  gridCols?: number | null;
  boardColor?: "black" | "white";
  code62Glyph?: "degree" | "heart";
  /** The destination display's name, for the description and the toast. */
  targetBoardLabel?: string;
  /**
   * The display to hold the message on (H1: every display has its own
   * override); omitted → the primary.
   */
  sendBoardId?: string;
  /** "Show on": pick the destination display (07a `310:20283`). */
  showOn?: { value: string; onValueChange: (id: string) => void; options: { id: string; label: string }[] };
  /** The destination is in Schedule Mode (the outcome line says what resumes). */
  scheduleEnabled?: boolean;
  /** H2's next Schedule change on the destination, for the "Until <time>" chip. */
  nextChange?: ScheduleNextChange | null;
  /** The page the Schedule resumes with after it. */
  nextPageName?: string | null;
  /** The destination draws capitals only (a split-flap board): the helper says so. */
  showsCapitals?: boolean;
  /** The destination board's device model: an LED board previews as its LED matrix. */
  model?: DeviceModel | null;
  /** The destination board's LED layout choices (`led_layout`), drawn with the model. */
  ledLayout?: BoardLedLayout | null;
  /** The destination (primary) board's id; omitted → the primary board. */
  targetBoardId?: string;
  /**
   * The destination board's silence, while it is silenced (#1943, #1944):
   * when it ends, and whether its schedule holds messages until then. Null or
   * omitted when the board is not silenced — the dialog is then unchanged.
   */
  silence?: { until: string | null; holds: boolean } | null;
  /** The display chosen in Show on has gone: Show now and Hold wait for a new choice. */
  targetMissing?: boolean;
  /** The displays have not loaded yet: there is no target to send to. */
  targetsLoading?: boolean;
}

/**
 * Compose a message (07a §4): Show on · Message · Preview · the shared
 * duration step · Show now. One of CANON's two verbs; it ends in the same
 * DurationChipGroup as Change Page, and the result is the Override state.
 *
 * A one-off message, sent without saving it (issue #1787).
 *
 * The send goes through the temporary-override machinery rather than a bare
 * "push these characters" call: that gives the message a defined lifetime, a
 * cancel affordance (the existing override badge on Home), and survival across
 * a restart. A naive send would instead live until some unrelated re-render of
 * the display loop happened to evict it.
 *
 * Saving is genuinely optional — Send never creates a page, and Save as Page
 * never sends.
 */
/**
 * Colour markers the literal Hold path draws itself (src/text_to_board.py
 * COLOR_MARKER_PATTERN): {63}–{71}, {red}…{filled}, {/red}, {/}.
 */
const LITERAL_COLOR_MARKER =
  /\{(?:6[3-9]|7[01]|red|orange|yellow|green|blue|violet|purple|white|black|filled|\/(?:red|orange|yellow|green|blue|violet|purple|white|black|filled)?)\}/gi;

/**
 * Whether Hold would put something other than the preview on the board.
 * The preview and Show now go through the template engine; Hold queues the
 * lines as typed and draws them literally, interpreting only colour markers.
 * Any other brace (a variable, formula or formatting such as a centre or wrap
 * directive, an extended span) or an escape would show as written. Kept
 * conservative: plain text and colour markers are the safe cases.
 */
export function holdDiffersFromPreview(text: string): boolean {
  return /[{}\\]/.test(text.replace(LITERAL_COLOR_MARKER, ""));
}

export function ComposePageDialog({
  open,
  onOpenChange,
  deviceType = "flagship",
  notesWide = 1,
  notesTall = 1,
  gridRows = null,
  gridCols = null,
  boardColor = "black",
  code62Glyph,
  targetBoardLabel,
  sendBoardId,
  showOn,
  scheduleEnabled = false,
  nextChange = null,
  nextPageName = null,
  showsCapitals = false,
  model = null,
  ledLayout = null,
  targetBoardId,
  silence = null,
  targetMissing = false,
  targetsLoading = false,
}: ComposePageDialogProps) {
  const router = useRouter();
  /** Where Discard goes after asking, when the way out was a link (not a close). */
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const t = useTranslations("composeDialog");
  const isPhone = useMediaQuery(PHONE_QUERY);
  // Back closes the sheet and stays on the screen (BB-A-12).
  // Through the same guard as the close button (see requestOpenChange). A
  // vetoed Back has already used up the guard's history entry, so it is
  // re-armed (the hook pushes a fresh one when it sees open again) and a
  // second Back asks again instead of leaving (review 2026-12-16).
  const backRef = useRef<(open: boolean) => void>(onOpenChange);
  const [rearmBack, setRearmBack] = useState(false);
  useCloseOnBack(open && !rearmBack, () => backRef.current(false));
  const tb = useTranslations("home.banners");
  const connection = useHubConnection();
  const sendsDisabled = !connection.deviceOnline || !connection.hubReachable;
  const queryClient = useQueryClient();
  const messageId = useId();
  const pageNameId = useId();
  const showOnId = useId();
  const countId = useId();
  const refresh = useRefreshHomeStatus();
  const boardLabel = targetBoardLabel ?? "";

  const [text, setText] = useState("");
  const [debouncedText, setDebouncedText] = useState("");
  const [showSaveForm, setShowSaveForm] = useState(false);
  // Closing the save form after a save removes the focused Save button while
  // the dialog stays open; focus goes back to the Save as Page button that
  // opened the form instead of falling to <body> (WCAG 2.4.3).
  const refocusSaveAs = useRef(false);
  const saveAsRef = useCallback((button: HTMLButtonElement | null) => {
    if (button && refocusSaveAs.current) {
      refocusSaveAs.current = false;
      button.focus();
    }
  }, []);
  const [pageName, setPageName] = useState("");
  // null follows the default (07a preselects the next change, which may load
  // after the dialog opens); a tap on a chip pins the choice.
  const [choice, setChoice] = useState<DurationChoice | null>(null);

  // Reset during render (not in an effect) so the first painted frame of a
  // reopened dialog is already empty — react-hooks/set-state-in-effect,
  // same pattern as the Change Page dialog (issue #1568).
  // Each opening is its own session: a completion from an earlier one never
  // changes this one's form (round-2 review 2026-12-16).
  const [sessionId, setSessionId] = useState(0);
  const session = useRef(sessionId);
  useEffect(() => {
    session.current = sessionId;
  }, [sessionId]);
  // The message as last saved as a page in this session ("" = not saved).
  const [savedText, setSavedText] = useState("");
  if (useDepsChanged([open]) && open) {
    setSessionId((id) => id + 1);
    setText("");
    setDebouncedText("");
    setShowSaveForm(false);
    setPageName("");
    setChoice(null);
    setSavedText("");
  }
  // Show on picked another display: its chips differ, so start from its
  // default rather than carry the old display's choice over.
  if (useDepsChanged([sendBoardId]) && open) {
    setChoice(null);
  }
  // Never carry a chip that is no longer offered (the new display's next
  // change still loading, or gone): "next-change" with no next change would
  // send no duration, an indefinite hold nobody chose (review M2).
  const effectiveChoice: DurationChoice =
    choice === null || (choice === "next-change" && !nextChange)
      ? defaultDurationChoice(nextChange, { scheduleEnabled })
      : choice;

  const dims = useMemo(
    () => resolveDimensions(deviceType, notesWide, notesTall, gridRows, gridCols),
    [deviceType, notesWide, notesTall, gridRows, gridCols],
  );
  // The geometry fields a request needs beyond device_type: notes for a note
  // array, the character grid for a panel (the server rejects a panel without
  // it), nothing for a flagship or Note.
  const geometryFields = useMemo(() => {
    if (deviceType === "note_array") return { notes_wide: notesWide, notes_tall: notesTall };
    if (deviceType === "panel") return { grid_rows: dims.rows, grid_cols: dims.cols };
    return {};
  }, [deviceType, notesWide, notesTall, dims.rows, dims.cols]);
  const panelGrid = deviceType === "panel" ? { rows: dims.rows, cols: dims.cols } : null;

  const lines = useMemo(() => (text === "" ? [] : text.split("\n")), [text]);
  const isEmpty = lines.every((line) => line.trim() === "");
  const isOverLimit = lines.length > dims.rows;
  // Width in tiles, not characters: `{red}` is one flap (B5). A line wider
  // than the board is cut, which loses text just as too many lines does, so
  // it blocks Show now the same way. Only for literal lines (text and colour
  // markers): a variable, formula or directive such as `{wrap}` is not its
  // typed width, so those lines are left to the hub's fit report below.
  const literal = useMemo(() => lines.map((line) => !holdDiffersFromPreview(line)), [lines]);
  const lineWidths = useMemo(() => lines.map((line) => parseLine(line).length), [lines]);
  const longest = lineWidths.reduce((m, w, i) => (literal[i] ? Math.max(m, w) : m), 0);
  const firstWideLine = lineWidths.findIndex((w, i) => literal[i] && w > dims.cols);
  // Characters the destination's set cannot draw show as blank tiles (an
  // emoji, an accented letter on a flap board). Only one cell is lost, so this
  // warns without blocking, as the page editor does. Lowercase is not one of
  // them: the board shows it in capitals.
  const unsupportedChars = useMemo(() => {
    if (text === "") return [];
    const set = model ? characterSetForModel(model, code62Glyph) : characterSetForDevice(deviceType, code62Glyph);
    const issues = drawnDifferently(validateMessage(text, set).issues as Parameters<typeof drawnDifferently>[0], lines);
    return [
      ...new Set(
        issues
          // Template syntax is not drawn as typed: its braces are not blank tiles.
          .filter((i) => i.reason === "char" && i.token.value && literal[i.row])
          .map((i) => i.token.value as string),
      ),
    ];
  }, [text, lines, literal, model, code62Glyph, deviceType]);
  const canSend = !isEmpty && !isOverLimit && firstWideLine === -1;

  useEffect(() => {
    const handle = setTimeout(() => setDebouncedText(text), PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [text]);

  const previewLines = useMemo(() => (debouncedText === "" ? [] : debouncedText.split("\n")), [debouncedText]);

  // The display the message goes to: its capabilities and display-dependent
  // variables shape the render, so it is part of the preview's identity.
  const previewBoardId = sendBoardId ?? targetBoardId ?? null;
  const {
    data: preview,
    isFetching: previewFetching,
    isError: previewFailed,
    isPlaceholderData: previewIsPlaceholder,
  } = useQuery({
    // The note-array geometry is part of the key and the request: without it
    // the server previews every array as one 3x15 Note (issue #2032).
    queryKey: ["composePreview", previewLines, deviceType, notesWide, notesTall, gridRows, gridCols, previewBoardId],
    queryFn: () =>
      api.renderTemplate(
        previewLines,
        undefined,
        deviceType,
        notesWide,
        notesTall,
        panelGrid,
        previewBoardId,
        undefined,
        {
          diagnostics: true,
        },
      ),
    // No target, no preview: never an unscoped render for a message that has
    // nowhere to go (aba2406 review).
    enabled: open && previewLines.length > 0 && !targetMissing && !targetsLoading,
    // Never reuse a cached render: A→B→A must render A again before Show now
    // (dynamic content may have changed; review 2026-12-16).
    staleTime: 0,
    // Hold the last preview while the next renders (BB-A-2): dropping to blank
    // between keystrokes would replay the flap cascade from blank each time.
    placeholderData: keepPreviousData,
  });
  // A cleared message disables the query; the held placeholder must not outlive it.
  const previewMessage = previewLines.length > 0 ? (preview?.rendered ?? "") : "";
  // Show now sends what is typed; it waits until the preview shows exactly
  // that, for this display (a held placeholder or a debounce in flight is not it).
  const previewFresh =
    !isEmpty &&
    text === debouncedText &&
    preview != null &&
    !previewIsPlaceholder &&
    !previewFetching &&
    !previewFailed;
  // The hub's own word on width, in drawn tiles ({red} is one tile): the rows
  // it would cut. Said before Show now, which waits (review 2026-12).
  // A fit report counts only if it covers every authored line exactly once
  // (1…n); an empty or partial one is no evidence (round-2b review).
  const rawReport = previewFresh ? preview?.diagnostics?.lines : undefined;
  const lineReport =
    Array.isArray(rawReport) &&
    rawReport.length === lines.length &&
    // Each row checked before anything reads it (a null row is no evidence).
    rawReport.every(
      (line) =>
        !!line &&
        typeof line === "object" &&
        Number.isInteger(line.line) &&
        line.line >= 1 &&
        line.line <= lines.length &&
        Number.isInteger(line.rows_wanted) &&
        Number.isInteger(line.rows_shown) &&
        line.rows_wanted >= 0 &&
        line.rows_shown >= 0 &&
        typeof line.cut === "boolean" &&
        (line.clip === null || typeof line.clip === "string"),
    ) &&
    new Set(rawReport.map((line) => line.line)).size === lines.length
      ? rawReport
      : null;
  // A fresh render that carries no fit report cannot say the message fits.
  const fitUnchecked = previewFresh && lineReport === null;
  const cutLine = lineReport?.find((line) => line.cut)?.line;
  // A wrap or multi-row line that runs out of board shows only part of itself.
  // The one row that is fine to lose: an authored blank line an earlier line's
  // wrap covered (`covered`), whose owner itself shows in full — that row is
  // where the wrap was meant to go (src/templates/diagnostics.py Clip).
  const shownInFull = (line: number | null | undefined) => {
    const owner = lineReport?.find((entry) => entry.line === line);
    return !!owner && !owner.cut && owner.clip == null && owner.rows_shown >= owner.rows_wanted;
  };
  const clippedLine =
    cutLine === undefined
      ? lineReport?.find(
          (line) =>
            (line.clip != null || line.rows_shown < line.rows_wanted) &&
            !(
              line.clip === "covered" &&
              (lines[line.line - 1] ?? "").trim() === "" &&
              // The owner is an earlier line whose wrap ran into this one.
              typeof line.clip_line === "number" &&
              line.clip_line < line.line &&
              shownInFull(line.clip_line)
            ),
        )?.line
      : undefined;
  const fits = previewFresh && !fitUnchecked && cutLine === undefined && clippedLine === undefined;
  // What the warnings say: the last fresh verdict, held while the next render
  // is in flight. Tied to previewFresh directly, a warning left on every
  // keystroke and came back after every pause, announced again each time
  // (FABLE-2717 S2). Show now still waits on the fresh verdict above.
  const failedNow = !isEmpty && previewFailed && text === debouncedText;
  const [shownFit, setShownFit] = useState<{
    cut?: number;
    clipped?: number;
    unchecked: boolean;
    failed: boolean;
  }>({ unchecked: false, failed: false });
  const settledFit = isEmpty
    ? { unchecked: false, failed: false }
    : previewFresh
      ? { cut: cutLine, clipped: clippedLine, unchecked: fitUnchecked, failed: false }
      : failedNow
        ? { unchecked: false, failed: true }
        : null;
  if (
    settledFit &&
    (settledFit.cut !== shownFit.cut ||
      settledFit.clipped !== shownFit.clipped ||
      settledFit.unchecked !== shownFit.unchecked ||
      settledFit.failed !== shownFit.failed)
  ) {
    setShownFit(settledFit);
  }
  // A display chosen in Show on that has since gone: never send elsewhere.
  // Until the displays have loaded there is no target: nothing is sent to the
  // primary by default (round-2b review).
  const sendReady = canSend && fits && !targetMissing && !targetsLoading;

  const sendMutation = useMutation({
    mutationFn: ({ request }: { request: SetTemporaryOverrideRequest; boardLabel: string }) => {
      dismissOverrideUndo(request.board_id);
      return api.setTemporaryOverride(request);
    },
    // Not retried: a second POST can reapply a timed override (review 2026-12-16).
    retry: false,
    onSuccess: (_result, { request, boardLabel: submittedLabel }) => {
      queryClient.invalidateQueries({ queryKey: ["schedules", "active"] });
      queryClient.invalidateQueries({ queryKey: ["temporaryOverride"] });
      refresh();
      // Completion belongs to the submitted display even if Show on changes
      // while the request is in flight (review R1).
      nudgeDisplay(request.board_id);
      // The hub accepted it; the display updates after. Not "on the board now",
      // which nothing here has confirmed (review 2026-12-16).
      toast.success(submittedLabel ? t("toastAccepted", { board: submittedLabel }) : t("toastAcceptedNoBoard"));
      onOpenChange(false);
    },
    onError: (error: Error) => {
      toast.error(error.message || t("toastSendError"));
    },
  });

  // Hold until silence ends (#1944): POST /v1/boards/{board}/message answers
  // 202 `held: true` when the board's schedule holds messages. Unlike Send,
  // this never wakes the board.
  const holdMutation = useMutation({
    mutationFn: (holdLines: string[]) => api.sendBoardMessage(targetBoardId, { lines: holdLines }),
    // Not retried: a retry could cross the end of silence and send instead.
    retry: false,
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.silenceStatus() });
      if (result.held) {
        toast.success(silence?.until ? t("toastHeld", { time: silence.until }) : t("toastHeldNoTime"));
      } else if (result.sent === false) {
        // Neither held nor sent: say so and keep the message (review 2026-12-16).
        toast.error(t("toastHoldError"));
        return;
      } else {
        // Silence ended between opening the dialog and pressing Hold.
        toast.success(boardLabel ? t("toastAccepted", { board: boardLabel }) : t("toastAcceptedNoBoard"));
      }
      onOpenChange(false);
    },
    onError: () => {
      toast.error(t("toastHoldError"));
    },
  });

  const saveMutation = useMutation({
    mutationFn: ({ page }: { page: PageCreate; session: number; text: string }) => api.createPage(page),
    // Not retried: a retried create can make a second page.
    retry: false,
    onSuccess: (_result, { page, session: savedIn, text: savedMessage }) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.pages });
      toast.success(t("toastSaved", { pageName: page.name }));
      // Only the session that saved closes its form; a reopened one is untouched.
      if (savedIn !== session.current) return;
      refocusSaveAs.current = true;
      setShowSaveForm(false);
      setPageName("");
      setSavedText(savedMessage);
    },
    onError: (error: Error) => {
      toast.error(error.message || t("toastSaveError"));
    },
  });

  const handleSend = useCallback(() => {
    if (!sendReady || sendsDisabled) return;
    // The shared duration step: a timed chip holds it that long, "Until I
    // cancel" sends no duration_minutes, so it stays until it is cancelled.
    const minutes = durationMinutes(effectiveChoice, nextChange, new Date());
    sendMutation.mutate({
      boardLabel,
      request: {
        ...(sendBoardId ? { board_id: sendBoardId } : {}),
        template: lines,
        device_type: deviceType,
        ...(minutes !== undefined ? { duration_minutes: minutes } : {}),
        ...geometryFields,
      },
    });
  }, [
    sendReady,
    sendsDisabled,
    lines,
    deviceType,
    geometryFields,
    sendMutation,
    effectiveChoice,
    nextChange,
    sendBoardId,
    boardLabel,
  ]);

  const handleHold = useCallback(() => {
    if (!sendReady || sendsDisabled || holdDiffersFromPreview(lines.join("\n"))) return;
    holdMutation.mutate(lines);
  }, [sendReady, sendsDisabled, lines, holdMutation]);

  const handleSave = useCallback(() => {
    // Never with another display's geometry, or none (aba2406 review).
    if (isEmpty || pageName.trim() === "" || targetMissing || targetsLoading) return;
    saveMutation.mutate({
      page: {
        name: pageName.trim(),
        type: "template",
        device_type: deviceType,
        template: lines,
        ...geometryFields,
      },
      session: sessionId,
      text,
    });
  }, [
    isEmpty,
    pageName,
    lines,
    deviceType,
    geometryFields,
    saveMutation,
    text,
    sessionId,
    targetMissing,
    targetsLoading,
  ]);

  // While a send or hold is in flight the message and target are locked, so
  // its late success can only close the message it sent (review 2026-12).
  const submitting = sendMutation.isPending || holdMutation.isPending;
  // Hold queues the lines as typed and shows them literally when silence ends
  // (src/silence_queue.py HeldSend.lines, src/main.py held "lines"); only the
  // template path behind the preview and Show now interprets braces.
  const holdsLiterally = holdDiffersFromPreview(text);
  // Save and Show/Hold never overlap: either one locks the other.
  const saving = saveMutation.isPending;
  // A typed message is not dropped by accident: Escape, X, outside, Cancel
  // and Back ask first; a clean composer closes at once. Successes close
  // through onOpenChange directly.
  // Saved as a page and unchanged since: nothing left to lose.
  const dirty = (text.trim() !== "" && text !== savedText) || pageName.trim() !== "";
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // A reopened session never inherits an earlier session's question or link.
  if (useDepsChanged([open]) && open) {
    setConfirmDiscard(false);
    setLeaveTo(null);
  }
  const rearm = () => {
    setRearmBack(true);
    setTimeout(() => setRearmBack(false), 0);
  };
  // Called by the Sheet/Dialog as (open, eventDetails): always wrapped, so
  // the kit's event details are never read as `fromBack`.
  const requestOpenChange = (next: boolean, fromBack = false) => {
    // Every vetoed Back re-arms the guard, including one during a pending
    // Show or Hold (round-2 review 2026-12-16).
    // A pending page save vetoes too: Discard could not take it back (aca7222c review).
    if (!next && (submitting || saveMutation.isPending)) {
      if (fromBack) rearm();
      return;
    }
    if (!next && dirty) {
      setConfirmDiscard(true);
      if (fromBack) rearm();
      return;
    }
    onOpenChange(next);
  };
  // A reload or tab close asks first while a message is typed.
  useEffect(() => {
    if (!open || !dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [open, dirty]);
  useEffect(() => {
    backRef.current = (next: boolean) => requestOpenChange(next, true);
  });

  // 07a `310:25531`: on a phone Compose is a bottom sheet that scrolls as
  // one, so the duration choice is part of the flow, not below an inner
  // scroller's fold (BB-A-3). Wider screens keep the dialog.
  const buttonSize = isPhone ? ("touch" as const) : undefined;
  // BB-FH-2 (07a "Typing"): open with the caret in Message. The default lands
  // on the first control, the Show on select, where typing typeahead-picks
  // another display.
  const focusMessage = () => document.getElementById(messageId);
  const header = {
    title: t("title"),
    // 07a `310:25531`: a phone has no Show on; it names the header's display.
    description: boardLabel
      ? t(isPhone ? "descriptionPhone" : "description", { board: boardLabel })
      : t("descriptionNoBoard"),
  };
  const body = (
    <Stack gap="4" className={isPhone ? "pb-2" : "min-h-0 overflow-y-auto py-2"}>
      <HomeConnectionNotice composing />
      {showOn && !isPhone && (
        <Stack gap="2">
          <Label htmlFor={showOnId}>{t("showOn")}</Label>
          <Select
            value={showOn.value}
            // Locked while any write is out, a page save included.
            disabled={submitting || saveMutation.isPending}
            onValueChange={(v) => showOn.onValueChange(String(v))}
          >
            <SelectTrigger id={showOnId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {showOn.options.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Stack>
      )}

      {silence && (
        <SilenceNotice
          variant={silence.holds ? "info" : "warning"}
          until={silence.until}
          data-testid="compose-silence"
          description={
            silence.holds ? (
              t("silenceHold", { time: silence.until ?? "—" })
            ) : (
              <>
                {t("silenceNoHold")}{" "}
                <Link
                  href="/settings?section=scheduling#silence-schedule"
                  // Leaving for Settings asks first while a message is typed.
                  onClick={(event: { preventDefault: () => void }) => {
                    // A pending write vetoes leaving, as it vetoes closing.
                    if (submitting || saveMutation.isPending) {
                      event.preventDefault();
                      return;
                    }
                    if (!dirty) return;
                    event.preventDefault();
                    setLeaveTo("/settings?section=scheduling#silence-schedule");
                    setConfirmDiscard(true);
                  }}
                  className="font-medium underline underline-offset-2 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
                >
                  {t("openSettings")}
                </Link>
              </>
            )
          }
        />
      )}

      <Stack gap="2">
        <Label htmlFor={messageId}>{t("messageLabel")}</Label>
        {/* 07a `311:72982` / `310:25531`: a plain 3-line Textarea in the
            app's sans, as typed — not the template editor (BB-FH-1, -3). */}
        <Textarea
          id={messageId}
          value={text}
          readOnly={submitting || saving}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("messagePlaceholder")}
          rows={3}
          // 07a's 80 px field (510×80): three 20 px lines plus padding.
          className="min-h-20"
          aria-describedby={countId}
        />
        {/* 07a's one line; shown on a phone too, where a long line is just as cut (B5). */}
        <Text id={countId} size="xs" tone="muted">
          {[
            t("countLines", { lines: lines.length, max: dims.rows }),
            t("countLongest", { longest, width: dims.cols }),
            showsCapitals ? t("countCapitals") : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        {isOverLimit && (
          <Text size="xs" weight="medium" tone="warning" role="alert">
            {t("tooManyLines", { max: dims.rows })}
          </Text>
        )}
        {/* Shown in the phone sheet too. One polite region that stays mounted:
            the hub's warnings change when its verdict does, not on every
            keystroke (FABLE-2717 S2). Every warning uses the warning tone for
            AA contrast. */}
        <Stack gap="1" role="status">
          {/* Width, said at once from the typed tiles of plain-text lines (B5);
              once the hub's settled fit report names a cut line, its word
              replaces this one so the same cut is not said twice. */}
          {shownFit.cut === undefined && firstWideLine !== -1 && (
            <Text size="xs" weight="medium" tone="warning">
              {t("lineTooWide", { line: firstWideLine + 1, length: lineWidths[firstWideLine], width: dims.cols })}
            </Text>
          )}
          {!isOverLimit && shownFit.cut !== undefined && (
            <Text size="xs" weight="medium" tone="warning">
              {t("lineTooLong", { line: shownFit.cut, width: dims.cols })}
            </Text>
          )}
          {!isOverLimit && shownFit.cut === undefined && shownFit.clipped !== undefined && (
            <Text size="xs" weight="medium" tone="warning">
              {t("lineDoesNotFit", { line: shownFit.clipped })}
            </Text>
          )}
          {unsupportedChars.length > 0 && (
            <Text size="xs" weight="medium" tone="warning">
              {t("unsupportedChars", { chars: unsupportedChars.join(" ") })}
            </Text>
          )}
          {silence?.holds && holdsLiterally && (
            <Text size="xs" weight="medium" tone="warning">
              {t("holdLiteralTemplate")}
            </Text>
          )}
          {shownFit.unchecked && (
            <Text size="xs" weight="medium" tone="warning">
              {t("fitUnchecked")}
            </Text>
          )}
          {targetsLoading && (
            <Text size="xs" tone="muted">
              {t("targetsLoading")}
            </Text>
          )}
          {targetMissing && (
            <Text size="xs" weight="medium" tone="warning">
              {t("targetMissing")}
            </Text>
          )}
          {shownFit.failed && (
            <Text size="xs" weight="medium" tone="warning">
              {t("previewFailed")}
            </Text>
          )}
        </Stack>
      </Stack>

      <Stack gap="2">
        {/* 07a's bare preview row (DD-W15): what WILL show, not sent yet. */}
        <Flex align="center" gap="2">
          <Badge variant="outline">{t("previewLabel")}</Badge>
          <Text size="xs" tone="muted">
            {boardLabel ? t("notSentYetOn", { board: boardLabel }) : t("notSentYet")}
          </Text>
        </Flex>
        {/* The kit's Tile sm hero placement: on a phone it runs edge to edge
            so a Flagship shows whole without Fit/Actual (BB-A-3); in the
            dialog the bezel hugs the board, centred (07a `311:72982`
            "Board (Tile sm, not scaled)", BB-FH-1). */}
        <Box className={isPhone ? "-mx-4 min-w-0" : "flex min-w-0 justify-center"}>
          <DevicePreview model={model} ledLayout={ledLayout} message={previewMessage} size="sm">
            <ScaledBoardDisplay
              message={previewMessage}
              layout="phone-hero"
              boardType={boardColor}
              deviceType={deviceType}
              notesWide={notesWide}
              notesTall={notesTall}
              gridRows={panelGrid?.rows}
              gridCols={panelGrid?.cols}
              code62Glyph={code62Glyph}
            />
          </DevicePreview>
        </Box>
      </Stack>

      <DurationStep
        value={effectiveChoice}
        onValueChange={setChoice}
        nextChange={nextChange}
        nextPageName={nextPageName}
        scheduleEnabled={scheduleEnabled}
        now={new Date()}
      />

      {showSaveForm && (
        <Stack gap="2">
          <Label htmlFor={pageNameId}>{t("pageNameLabel")}</Label>
          <Flex gap="2" align="center">
            <Input
              id={pageNameId}
              value={pageName}
              // Locked while any write is pending, so a completion never takes it.
              readOnly={submitting || saving}
              onChange={(e) => setPageName(e.target.value)}
              placeholder={t("pageNamePlaceholder")}
              autoFocus
            />
            <Button
              variant="outline"
              onClick={handleSave}
              disabled={
                isEmpty ||
                pageName.trim() === "" ||
                saveMutation.isPending ||
                submitting ||
                targetMissing ||
                targetsLoading
              }
            >
              {saveMutation.isPending ? t("saving") : t("save")}
            </Button>
          </Flex>
        </Stack>
      )}
    </Stack>
  );
  const cancelButton = (
    <Button variant="ghost" size={buttonSize} onClick={() => requestOpenChange(false)} disabled={submitting}>
      {t("cancel")}
    </Button>
  );
  const saveButton = !showSaveForm && (
    <Button
      ref={saveAsRef}
      variant="outline"
      size={buttonSize}
      onClick={() => setShowSaveForm(true)}
      // Never with another display's geometry (or none): a missing or
      // unloaded target blocks Save as Page too.
      disabled={isEmpty || submitting || targetMissing || targetsLoading}
    >
      <Save className="mr-1.5 h-4 w-4" />
      {t("saveAsPage")}
    </Button>
  );
  // During silence the send is named for what it does: it wakes the board
  // (#949). With holds on, Hold is the primary action.
  const sendButton = (
    <Button
      variant={silence?.holds ? "outline" : "default"}
      size={buttonSize}
      onClick={handleSend}
      disabled={sendsDisabled || !sendReady || submitting || saving}
      data-testid={silence ? "compose-send-anyway" : undefined}
    >
      {sendMutation.isPending ? t("sending") : t("send")}
    </Button>
  );
  const holdButton = silence?.holds && (
    <Button
      size={buttonSize}
      onClick={handleHold}
      disabled={sendsDisabled || !sendReady || submitting || saving || holdsLiterally}
      data-testid="compose-hold"
    >
      <Clock className="mr-1.5 h-4 w-4" />
      {holdMutation.isPending ? t("holding") : silence.until ? t("hold", { time: silence.until }) : t("holdNoTime")}
    </Button>
  );

  const discardConfirm = (
    <AlertDialog
      open={confirmDiscard}
      onOpenChange={(next) => {
        setConfirmDiscard(next);
        // Keep editing: the link is not followed later by accident.
        if (!next) setLeaveTo(null);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("discardTitle")}</AlertDialogTitle>
          <AlertDialogDescription>{t("discardDescription")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("keepEditing")}</AlertDialogCancel>
          <Button
            variant="destructive"
            onClick={() => {
              setConfirmDiscard(false);
              onOpenChange(false);
              if (leaveTo) router.push(leaveTo);
              setLeaveTo(null);
            }}
          >
            {t("discard")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  if (isPhone) {
    return (
      <Sheet open={open} onOpenChange={(next) => requestOpenChange(next)}>
        <SheetContent side="bottom" grabber className="max-h-[92dvh]" initialFocus={focusMessage}>
          <SheetHeader className="pe-12 text-start">
            <SheetTitle>{header.title}</SheetTitle>
            <SheetDescription>{header.description}</SheetDescription>
          </SheetHeader>
          {body}
          {sendsDisabled && (
            <Text size="sm" tone="muted">
              {tb("sendReason")}
            </Text>
          )}
          {/* 07a `310:25531`: one full-width Show now after the duration
              choice, in the one scrolling flow — never pinned above it. The
              primary comes first so it sits above the fold (BB-FH-3); the
              sheet's close and grabber dismiss it, so there is no Cancel.
              Save as Page stays below it (DD-W51). */}
          <Stack gap="2" className="pb-2 [&>button]:w-full" data-slot="compose-actions">
            {holdButton}
            {sendButton}
            {saveButton}
          </Stack>
          {discardConfirm}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Dialog open={open} onOpenChange={(next) => requestOpenChange(next)}>
      {/* 07a `311:72982`: the 560 px Dialog shell, 20 px title and 40 px close
          (BB-FH-1, BB-FH-4). */}
      <DialogContent variant="wide" className="max-h-[90vh] flex flex-col overflow-hidden" initialFocus={focusMessage}>
        <DialogHeader className="shrink-0">
          <DialogTitle>{header.title}</DialogTitle>
          <DialogDescription>{header.description}</DialogDescription>
        </DialogHeader>

        {body}

        {sendsDisabled && (
          <Text size="sm" tone="muted">
            {tb("sendReason")}
          </Text>
        )}
        {/* 07a draws Cancel · Show now at the right edge; the wide shell's
            footer starts left. */}
        <DialogFooter className="shrink-0 flex-wrap pt-2 sm:group-data-[variant=wide]/dialog:justify-end">
          {cancelButton}
          {saveButton}
          {sendButton}
          {holdButton}
        </DialogFooter>
        {discardConfirm}
      </DialogContent>
    </Dialog>
  );
}
