"use client";

/**
 * The template card's `Rich | Plain` switch, beside its title (Y-5). An
 * unknown display's plain field (`baseline`) has no rich editor: Rich is off
 * and Plain stays pressed.
 */
import { useTranslations } from "@/i18n/translations";

import { SegmentSwitch } from "./SegmentSwitch";

export type EditorMode = "rich" | "plain";

export function EditorModeSwitch({
  mode,
  baseline = false,
  onModeChange,
}: {
  mode: EditorMode;
  /** The plain field of a display without a rich editor. */
  baseline?: boolean;
  onModeChange: (mode: EditorMode) => void;
}) {
  const t = useTranslations("pageBuilder");
  return (
    <SegmentSwitch<EditorMode>
      aria-label={t("editorModeAriaLabel")}
      value={baseline ? "plain" : mode}
      onValueChange={onModeChange}
      options={[
        { value: "rich", label: t("richEditor"), disabled: baseline },
        { value: "plain", label: t("plainEditor") },
      ]}
    />
  );
}
