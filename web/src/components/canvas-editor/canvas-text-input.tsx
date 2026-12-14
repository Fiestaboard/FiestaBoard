"use client";

// The phone's text typing (canvas stage B, Figma 07c 4.13, 4.14): while a text
// shape is typed the sheet is one 56 px input row (the text, { } and Done);
// { } lowers the keyboard and the variable list takes its place; its search
// brings the keyboard back over a 160 px stage. A pick lands at the caret.

import { Box, Button, cn, Flex, Input, Text } from "@fiestaboard/ui";
import { lazy, type RefObject, Suspense, useEffect, useRef } from "react";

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
  // In the list, focus is on the list (never <body>); it raises no keyboard (FABLE-2711 must-fix 8).
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (mode === "list" && !listRef.current?.contains(document.activeElement))
      listRef.current?.focus({ preventScroll: true });
  }, [mode]);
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
          // A tap on the field while the list is open goes back to typing (a focus from code doesn't).
          onPointerDown={() => mode !== "typing" && onModeChange("typing")}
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
          ref={listRef}
          tabIndex={-1}
          aria-label={t("variablesTitle")}
          role="region"
          data-slot="canvas-text-variable-list"
          className={cn(
            "relative min-h-0 flex-1 overflow-hidden border-t outline-none [&_[role=option]]:min-h-14",
            mode === "search" && "pr-20",
          )}
          // Esc, in the list or its search, goes back to typing.
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            backToTyping();
          }}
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
          {/* Searching (4.14): Cancel sits beside the search field, so there is always a way back. */}
          {mode === "search" && (
            <Button
              size="sm"
              variant="ghost"
              className="absolute top-1 right-1 z-10 min-h-11"
              onPointerDown={(e) => e.preventDefault()}
              onClick={backToTyping}
            >
              {t("cancel")}
            </Button>
          )}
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
