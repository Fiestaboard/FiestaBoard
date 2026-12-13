"use client";

import { Box, ColumnRuler, type GoToCellPosition, NoteFocus, Stack, Text } from "@fiestaboard/ui";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";

import type { ComplexEditing } from "@/components/complex-editing/use-complex-editing";
import { useTranslations } from "@/i18n/translations";
import { noteSeamMarks, type SeamStraddle } from "@/lib/complex-editing";

const RULER_TICK_INSET = 14;

/**
 * The template pane's header lens: Note focus with a seam ruler (note array,
 * 04b `127:135751`). A big board has none: the card header's caret readout
 * replaced the "Row · Col" Go to pill and its caption (editor UX UX-3-2;
 * Figma 184:159319 draws neither).
 */
export function ComplexTemplateHeader({
  complex,
  editorRootRef,
}: {
  complex: ComplexEditing;
  /** The template editor's container: the ruler lines up with its text. */
  editorRootRef: RefObject<HTMLElement | null>;
  /** Unused since the Go to pill left (UX-3-2); kept until the host stops passing it. */
  onGo?: (position: GoToCellPosition) => void;
}) {
  const t = useTranslations("complexEditing");
  if (!complex.noteArray) return null;
  return (
    <Stack gap="2" data-slot="complex-template-header">
      {complex.noteArray && (
        <>
          <NoteFocus
            note={complex.note}
            notesWide={complex.notesWide}
            notesTall={complex.notesTall}
            onNoteChange={(note, range) => {
              complex.setNote(note);
              complex.scrollToColumn(range ? range.columnStart + 1 : 1);
            }}
            labels={{
              group: t("noteFocusGroup"),
              allNotes: t("noteFocusAll"),
              note: (note) => t("noteFocusNote", { note }),
            }}
          />
          <TemplateSeamRuler complex={complex} editorRootRef={editorRootRef} />
        </>
      )}
    </Stack>
  );
}

/** A seam ruler above the template text, at the editor's monospace pitch. */
function TemplateSeamRuler({
  complex,
  editorRootRef,
}: {
  complex: ComplexEditing;
  editorRootRef: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations("complexEditing");
  const probeRef = useRef<HTMLSpanElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [metrics, setMetrics] = useState({ pitch: 0, left: 0 });

  useEffect(() => {
    const measure = () => {
      const probe = probeRef.current;
      const box = boxRef.current;
      const text = editorRootRef.current?.querySelector('[contenteditable="true"] p, textarea');
      if (!probe || !box) return;
      // A board wider than 22 columns spaces its characters to one cell each (Y-4).
      const spacing = text ? parseFloat(getComputedStyle(text).letterSpacing) || 0 : 0;
      const pitch = probe.getBoundingClientRect().width / 10 + spacing;
      const left = text ? text.getBoundingClientRect().left - box.getBoundingClientRect().left : 0;
      setMetrics((previous) => (previous.pitch === pitch && previous.left === left ? previous : { pitch, left }));
    };
    measure();
    // The template editor mounts lazily and reflows: follow it as well.
    const root = editorRootRef.current;
    const mutations = new MutationObserver(measure);
    if (root) mutations.observe(root, { childList: true, subtree: true });
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    if (boxRef.current) resize?.observe(boxRef.current);
    if (root) resize?.observe(root);
    return () => {
      mutations.disconnect();
      resize?.disconnect();
    };
  }, [editorRootRef]);

  const marks = useMemo(
    () => noteSeamMarks(complex.notesWide, t("seamMark")).map((mark) => ({ ...mark, gap: 0 })),
    [complex.notesWide, t],
  );
  return (
    <Box ref={boxRef} className="relative overflow-hidden" data-slot="complex-template-ruler">
      <Text as="span" ref={probeRef} aria-hidden="true" className="invisible absolute font-mono text-sm">
        MMMMMMMMMM
      </Text>
      {metrics.pitch > 0 && (
        <ColumnRuler
          columns={complex.cols}
          columnPitch={metrics.pitch}
          marks={marks}
          label={t("seamRulerLabel", { columns: complex.cols })}
          style={{ marginLeft: metrics.left + metrics.pitch / 2 - RULER_TICK_INSET }}
        />
      )}
    </Box>
  );
}

/** "Row 3 reads 30 / 30 … nothing straddles a seam" (04b `127:135751`), from the rendered rows. */
export function NoteSeamSummary({ straddles }: { straddles: readonly SeamStraddle[] }) {
  const t = useTranslations("complexEditing");
  return (
    <Stack gap="1" data-slot="note-seam-summary" role="status">
      {straddles.length === 0 ? (
        <Text size="xs" tone="muted">
          {t("seamsClear")}
        </Text>
      ) : (
        straddles.map((s) => (
          <Text key={`${s.row}-${s.column}`} size="xs" tone="warning">
            {t("seamStraddle", { row: s.row, word: s.word, column: s.column })}
          </Text>
        ))
      )}
    </Stack>
  );
}
