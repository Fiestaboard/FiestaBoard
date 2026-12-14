"use client";

// The phone's text typing (canvas stage B, Figma 07c 4.13, 4.14): while a text
// shape is typed the sheet is one 56 px input row (the text, { } and Done);
// { } lowers the keyboard and the variable list takes its place; its search
// brings the keyboard back over a 160 px stage. A pick lands at the caret.

import { Box, Button, Flex, Input, Text } from "@fiestaboard/ui";
import { lazy, type RefObject, Suspense, useRef } from "react";

import type { PhoneTextMode } from "@/components/canvas-editor/canvas-phone-shell";
import { useTranslations } from "@/i18n/translations";

const VariablePickerContent = lazy(() =>
  import("@/components/tiptap-template-editor/components/VariablePickerContent").then((m) => ({
    default: m.VariablePickerContent,
  })),
);

export function CanvasTextInput({
  value,
  onChange,
  onDone,
  mode,
  onModeChange,
  inputRef,
}: {
  value: string;
  onChange: (next: string) => void;
  /** Done, or Enter: the text is committed. */
  onDone: () => void;
  mode: PhoneTextMode;
  onModeChange: (mode: PhoneTextMode) => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const t = useTranslations("canvasStage");
  // Single line in v1: a text whose earlier lines came from Source JSON keeps them; the row
  // edits its last line (an <input> can't hold a line break).
  const cut = value.lastIndexOf("\n");
  const before = cut === -1 ? "" : value.slice(0, cut + 1);
  const line = value.slice(cut + 1);
  const setLine = (next: string) => onChange(`${before}${next.replace(/\n/g, "")}`);
  // Where the caret was when the list opened: the pick goes there.
  const caretAt = useRef<number | null>(null);
  const openList = () => {
    caretAt.current = inputRef.current?.selectionStart ?? line.length;
    // The keyboard goes down; the list takes its place (4.14).
    inputRef.current?.blur();
    onModeChange("list");
  };
  const backToTyping = () => {
    onModeChange("typing");
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      const at = caretAt.current ?? input.value.length;
      input.setSelectionRange(at, at);
    });
  };
  const insert = (expression: string) => {
    const at = Math.min(caretAt.current ?? line.length, line.length);
    setLine(`${line.slice(0, at)}${expression}${line.slice(at)}`);
    caretAt.current = at + expression.length;
    backToTyping();
  };
  return (
    <Box data-slot="canvas-text-input" className="flex h-full flex-col">
      {/* 4.14: searching, the keyboard is back over a 160 px stage: the search row and two
          results take the room, so the input row and the list's header step aside. */}
      <Flex
        align="center"
        gap="1.5"
        className="h-14 shrink-0 px-2"
        data-slot="canvas-text-input-row"
        hidden={mode === "search" || undefined}
      >
        <Input
          ref={inputRef}
          value={line}
          aria-label={t("textField")}
          placeholder={t("textPlaceholder")}
          enterKeyHint="done"
          autoComplete="off"
          autoCorrect="off"
          className="h-11 min-w-0 flex-1 font-mono"
          onChange={(e) => setLine(e.target.value)}
          onFocus={() => mode !== "typing" && onModeChange("typing")}
          onKeyDown={(e) => {
            if (e.key === "{") {
              e.preventDefault();
              openList();
            } else if (e.key === "Enter" || e.key === "Escape") {
              e.preventDefault();
              onDone();
            }
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-11 shrink-0 font-mono"
          aria-label={t("insertVariable")}
          aria-pressed={mode !== "typing"}
          data-slot="canvas-text-variables"
          // Keeps the input's caret: a tap here doesn't take focus first.
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => (mode === "typing" ? openList() : backToTyping())}
        >
          {"{ }"}
        </Button>
        <Button type="button" className="min-h-11 shrink-0" data-slot="canvas-text-done" onClick={onDone}>
          {t("done")}
        </Button>
      </Flex>
      {mode !== "typing" && (
        <Box
          data-slot="canvas-text-variable-list"
          className="min-h-0 flex-1 overflow-hidden border-t [&_[role=option]]:min-h-14"
          // Its search brings the keyboard back over a 160 px stage (4.14).
          onFocus={(e) => {
            if ((e.target as HTMLElement).matches("input")) onModeChange("search");
          }}
          onBlur={(e) => {
            if ((e.target as HTMLElement).matches("input") && mode === "search") onModeChange("list");
          }}
        >
          <Flex align="center" justify="between" className="h-11 px-2" hidden={mode === "search" || undefined}>
            <Text size="xs" tone="muted">
              {t("variablesTitle")}
            </Text>
            <Button size="sm" variant="ghost" className="min-h-11" onClick={backToTyping}>
              {t("cancel")}
            </Button>
          </Flex>
          <Suspense fallback={null}>
            <VariablePickerContent
              autoFocusSearch={false}
              maxHeight="100%"
              className="w-full min-w-0"
              onInsert={insert}
            />
          </Suspense>
        </Box>
      )}
    </Box>
  );
}
