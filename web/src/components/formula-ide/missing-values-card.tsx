// "Missing values (H6)" (07c 307:46094 / 316:97494) under the preview board,
// and the one-line caption slot above it (UX-4-4) that carries the Sample,
// render-at and Inspect notes without moving anything.

"use client";

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Box,
  Button,
  type DataSource,
  Flex,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Skeleton,
  Stack,
  Text,
  TextLink,
} from "@fiestaboard/ui";
import { Sigma } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useTranslations } from "@/i18n/translations";
import type { FormulaDiagnostic, PreviewSource } from "@/lib/api/formula-debug";
import { appUrl } from "@/lib/base-path";
import { fallbackTip, type MissingEntry, missingReport } from "@/lib/formula-ide/data-source";
import { openIdeProblems } from "@/lib/ide/open-problems";
import { cn } from "@/lib/utils";

/**
 * Kit `AlertTitle` is always an `<h5>`. In the editor it sits under the page
 * name, the editor's h1 (BB-E-23), so announce it as level 2 to keep the
 * heading outline unbroken (axe heading-order). FiestaUI gap: AlertTitle has
 * no heading-level prop.
 */
const MISSING_TITLE_LEVEL = 2;

export interface PreviewCaptionProps {
  /** Desktop: the slot keeps its line even when empty, so nothing under it moves. */
  reserved: boolean;
  inspecting: boolean;
  mode: DataSource;
  /** Localized render-at time, or null for now. */
  atLabel: string | null;
  /** Referenced plugins with no example values (Sample keeps their hub data). */
  unsampled: readonly string[];
  /** Z-4: the board the page is previewed as ("not what Kitchen has now"). */
  board?: string | null;
  /** Z-4: when the live preview's data was read, localized ("as of 9:55 AM"). */
  asOf?: string | null;
  /** Z-4: how many values Missing blanks, once known. */
  missingCount?: number | null;
  /** Z-4: whether the page reads any integration (Missing has nothing to blank otherwise). */
  readsIntegrations?: boolean;
  /** Z-4: Missing's card, opened from the caption's Details instead of pushing the column. */
  missingDetails?: ReactNode;
  /** Z-4: a big board's zoom note, as drawn and as words for the title. */
  zoom?: CaptionZoomNote;
}

/** A big board's zoom note ("overview, 34 columns · View › Actual size to read"). */
export interface CaptionZoomNote {
  node: ReactNode;
  text: string;
}

/**
 * The fixed one-line caption under the board (UX-4-4): Inspect's hint, then
 * Sample's note, then the render-at note. One line with an ellipsis; the full
 * text is its tooltip.
 *
 * Z-4 (Figma 463:75965): on the desktop the line is always there and always
 * says which data the board shows ("Live data · as of 9:55 AM", "Sample data ·
 * not what Kitchen has now", "Missing data · 2 values are blank, as when a
 * source is down"), then a big board's zoom note. It replaces the Sample and
 * Missing cards that pushed the Inspector down, so switching moves nothing.
 */
export function PreviewCaption({
  reserved,
  inspecting,
  mode,
  atLabel,
  unsampled,
  board,
  asOf,
  missingCount = null,
  readsIntegrations = true,
  missingDetails = null,
  zoom,
}: PreviewCaptionProps) {
  const t = useTranslations("formulaIde");
  const tv = useTranslations("previewView");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const text = inspecting
    ? tv("inspectCaption")
    : mode === "sample"
      ? [t("sampleNote"), unsampled.length > 0 && t("sampleUnsampled", { plugins: unsampled.join(", ") })]
          .filter(Boolean)
          .join(" ")
      : atLabel
        ? t("renderAtNote", { time: atLabel })
        : "";
  const testId = inspecting
    ? "inspect-hint"
    : mode === "sample"
      ? "sample-note"
      : atLabel
        ? "render-at-note"
        : undefined;
  if (reserved && !inspecting) {
    const lead = t(mode === "sample" ? "captionSample" : mode === "missing" ? "captionMissing" : "captionLive");
    const detail =
      mode === "sample"
        ? board
          ? t("captionSampleBoard", { board })
          : t("captionSampleNoBoard")
        : mode === "missing"
          ? !readsIntegrations
            ? t("captionNoIntegrations")
            : missingCount === null
              ? ""
              : t("captionMissingCount", { count: missingCount })
          : atLabel
            ? t("captionAt", { time: atLabel })
            : asOf
              ? t("captionAsOf", { time: asOf })
              : "";
    const dataLine = `${lead}${detail ? ` · ${detail}` : ""}`;
    // Review of #2688 M5: under 480 px of preview the slot is two lines, 34 px in
    // every mode (the data, then the zoom note); the title always holds both.
    return (
      <Box
        as="div"
        aria-live="polite"
        title={[dataLine, zoom?.text, text].filter(Boolean).join(" · ")}
        data-slot="preview-caption"
        data-testid={testId}
        className="flex h-[18px] min-w-0 flex-nowrap text-xs leading-[18px] text-muted-foreground @max-[480px]/preview:h-[34px] @max-[480px]/preview:flex-wrap @max-[480px]/preview:leading-[17px]"
      >
        {/* Line 1: the data. Details sits outside the truncated words, so its hit
            area (24 px, 44 on a coarse pointer) is not clipped (re-review of #2688). */}
        <Text
          as="span"
          size="xs"
          tone="muted"
          className="flex max-w-full shrink-0 items-center @max-[480px]/preview:basis-full"
        >
          <Text as="span" size="xs" tone="muted" data-caption-line className="min-w-0 truncate">
            <Text as="span" size="xs" weight="medium" className="text-foreground">
              {lead}
            </Text>
            {detail && ` · ${detail}`}
            {/* The whole Sample note stays readable to a screen reader, not only in the tooltip. */}
            {text && (
              <Text as="span" className="sr-only">
                {` ${text}`}
              </Text>
            )}
          </Text>
          {missingDetails && (
            <>
              <Text as="span" size="xs" tone="muted" className="shrink-0 whitespace-pre">
                {" · "}
              </Text>
              <Popover open={detailsOpen} onOpenChange={setDetailsOpen}>
                {/* F6-8: the word's own box is the 24 px target (44 on a coarse pointer),
                    its overhang outside the 18 px line, so the line keeps its height. */}
                <PopoverTrigger className="relative -my-[3px] inline-flex h-6 shrink-0 items-center rounded-sm px-1 -mx-1 text-xs text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:-my-[13px] pointer-coarse:h-11">
                  {t("captionDetails")}
                </PopoverTrigger>
                <PopoverContent align="start" className="w-96 max-w-[calc(100vw-24px)]" label={t("captionMissing")}>
                  {/* An action that takes the reader elsewhere (See Problems, Open Integrations) closes it. */}
                  <Box
                    onClickCapture={(event) => {
                      if ((event.target as Element).closest("[data-navigates]")) setDetailsOpen(false);
                    }}
                  >
                    {missingDetails}
                  </Box>
                </PopoverContent>
              </Popover>
            </>
          )}
        </Text>
        {zoom && (
          <Text
            as="span"
            size="xs"
            tone="muted"
            data-caption-line
            className="min-w-0 truncate @max-[480px]/preview:basis-full"
          >
            {/* F7-6: whitespace-pre, or the flex item drops the space before the dot ("9:55 AM· overview"). */}
            <Text as="span" size="xs" tone="muted" className="whitespace-pre @max-[480px]/preview:hidden">
              {" · "}
            </Text>
            {zoom.node}
          </Text>
        )}
      </Box>
    );
  }
  if (!text && !reserved) return null;
  return (
    <Text
      size="xs"
      tone="muted"
      aria-live="polite"
      title={text || undefined}
      data-slot="preview-caption"
      data-testid={testId}
      className={cn(
        "block truncate",
        // The reserved slot's height in every mode, Inspect's hint included (two lines under 480 px).
        reserved ? "h-[18px] leading-[18px] @max-[480px]/preview:h-[34px]" : "h-4 leading-4",
      )}
    >
      {text}
    </Text>
  );
}

export interface MissingValuesCardProps {
  mode: DataSource;
  /** The caption's count of the board's blanks: the badge says the same number (re-review of #2688). */
  count?: number | null;
  template: readonly string[];
  roots: readonly string[];
  /** Referenced integrations that are switched off (BB-E-12): named in Live, and as the reason in Missing. */
  offRoots?: readonly { root: string; name: string }[];
  formulas: readonly FormulaDiagnostic[];
  sources: Record<string, PreviewSource> | null;
  loading: boolean;
  failed: boolean;
  /** Wraps `{{path}}` on a line in DEFAULT(path, "--"). */
  onAddFallback: (line: number, path: string) => void;
}

/** One blank on the board: a value the template reads, and the line it shows on. */
interface MissingBlank {
  entry: MissingEntry;
  path: string;
  /** Null when the template reads the root but no line shows it blank. */
  line: number | null;
  shows: "unknown" | "ref" | "fallback" | null;
}

function pathPattern(root: string): RegExp {
  const escaped = root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\w.])${escaped}(?::[\\w-]+)?(?:\\.\\w+)+`);
}

/**
 * F6-8 (FABLE-WALK-6): every blank value, one row each, in line order. One row
 * per integration listed 3 of Den TV's 4 blanks beside a caption that said 4:
 * `{{date_time.day_of_week}} {{date_time.date}}` on line 8 was one row.
 */
function missingBlanks(
  entries: readonly MissingEntry[],
  template: readonly string[],
  formulas: readonly FormulaDiagnostic[],
) {
  const blanks: MissingBlank[] = [];
  for (const entry of entries) {
    const pattern = pathPattern(entry.root);
    const before = blanks.length;
    for (const line of entry.variableLines) {
      for (const match of (template[line - 1] ?? "").matchAll(/\{\{(?!=)([^}]*)\}\}/g)) {
        const path = match[1].trim().match(pattern)?.[0];
        if (path) blanks.push({ entry, path, line, shows: "unknown" });
      }
    }
    for (const [lines, shows] of [
      [entry.formulaLines, "ref"],
      [entry.fallbackLines, "fallback"],
    ] as const) {
      for (const line of lines) {
        const source = formulas.find((formula) => formula.line === line && pattern.test(formula.source))?.source;
        blanks.push({ entry, path: source?.match(pattern)?.[0] ?? entry.path, line, shows });
      }
    }
    if (blanks.length === before) blanks.push({ entry, path: entry.path, line: null, shows: null });
  }
  // Stable: two on one line keep the order the line reads them in.
  return blanks.sort((a, b) => (a.line ?? Infinity) - (b.line ?? Infinity));
}

function useReason(offRoots: readonly { root: string; name: string }[]) {
  const t = useTranslations("formulaIde");
  return ({ entry, line, shows }: MissingBlank): string => {
    const off = offRoots.find((item) => item.root === entry.root);
    const where =
      line === null || shows === null
        ? null
        : t(
            shows === "unknown" ? "missingShowsUnknown" : shows === "ref" ? "missingShowsRef" : "missingShowsFallback",
            { lines: line },
          );
    const why = off
      ? t("missingOff", { plugin: off.name })
      : entry.state === "stale" && entry.updatedAt
        ? t("missingStale", {
            time: new Date(entry.updatedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }),
          })
        : entry.state === "none"
          ? t("missingNone")
          : t("missingSimulated");
    return [why, where].filter(Boolean).join(" → ");
  };
}

export function MissingValuesCard({
  mode,
  template,
  roots,
  offRoots = [],
  formulas,
  sources,
  loading,
  failed,
  onAddFallback,
  count = null,
}: MissingValuesCardProps) {
  const t = useTranslations("formulaIde");
  const tv = useTranslations("previewView");
  const reason = useReason(offRoots);

  // Live: an integration that is switched off prints ??? on the real board, so
  // the panel says which and why (Figma 307:46094, BB-E-12).
  const liveOff = mode === "live" && !failed && offRoots.length > 0;
  // Live says what it needs in the caption slot (UX-4-4).
  if (mode === "live" && !liveOff) return null;
  if (failed && !liveOff) {
    return (
      <Alert variant="destructive" data-testid="preview-context-error">
        <AlertDescription>{t("previewFailed")}</AlertDescription>
      </Alert>
    );
  }
  if (mode === "sample") return null;

  if (loading && !liveOff) return <Skeleton className="h-24 w-full rounded-lg" />;

  const entries = missingReport({
    template,
    roots: liveOff ? offRoots.map((item) => item.root) : roots,
    formulas,
    sources,
  });
  if (entries.length === 0) {
    // Nothing is missing, but a formula error still shows on the board: name
    // it as what it is, and send the user to Problems (UX-4-4).
    const broken = formulas.find((formula) => formula.error);
    if (broken) {
      return (
        <Stack gap="1" data-testid="missing-values">
          <Alert>
            <AlertTitle aria-level={MISSING_TITLE_LEVEL}>{tv("missingNoDataTitle")}</AlertTitle>
            <AlertDescription>
              <Flex align="center" gap="2" wrap>
                <Text size="sm">{tv("missingFormulaError", { error: broken.error!, line: broken.line })}</Text>
                <Button variant="link" size="sm" className="h-auto px-0" data-navigates onClick={openIdeProblems}>
                  {tv("seeProblems")}
                </Button>
              </Flex>
            </AlertDescription>
          </Alert>
        </Stack>
      );
    }
    return (
      <Stack gap="1" data-testid="missing-values">
        <Alert variant="success">
          <AlertTitle aria-level={MISSING_TITLE_LEVEL}>{t("missingNothingTitle")}</AlertTitle>
          <AlertDescription>{t("missingNothingBody")}</AlertDescription>
        </Alert>
      </Stack>
    );
  }

  const fixable = entries.find((entry) => entry.variableLines.length > 0 && entry.path !== entry.root);
  const blanks = missingBlanks(entries, template, formulas);
  return (
    <Stack gap="2" data-testid="missing-values">
      <Alert variant="warning">
        <AlertTitle aria-level={MISSING_TITLE_LEVEL}>
          <Flex align="center" gap="2" wrap>
            <Badge variant="outline">{t("missingCount", { count: count ?? blanks.length })}</Badge>
            {t("missingTitle")}
          </Flex>
        </AlertTitle>
        <AlertDescription>
          <Stack gap="1">
            {blanks.map((blank, index) => (
              <Text key={`${blank.entry.root}-${index}`} size="sm" data-missing-blank>
                <Text as="span" size="sm" weight="medium" className="font-mono">
                  {blank.path}
                </Text>
                {" — "}
                {reason(blank)}
              </Text>
            ))}
            {fixable && (
              <Text size="sm" className="font-mono">
                {t("missingTip", { formula: fallbackTip(fixable.path) })}
              </Text>
            )}
            <Flex gap="2" wrap className="pt-1">
              <Button asChild variant="outline" size="sm">
                <TextLink href={appUrl("/integrations")} data-navigates className="text-foreground no-underline">
                  {t("openIntegrations")}
                </TextLink>
              </Button>
              {fixable && (
                <Button variant="ghost" size="sm" onClick={() => onAddFallback(fixable.variableLines[0], fixable.path)}>
                  <Sigma aria-hidden />
                  {t("addFallback", { line: fixable.variableLines[0] })}
                </Button>
              )}
            </Flex>
          </Stack>
        </AlertDescription>
      </Alert>
      <Text size="xs" tone="muted">
        {t("missingExplainer")}
      </Text>
    </Stack>
  );
}
