"use client";

import { Box, Text, TextLink } from "@fiestaboard/ui";
import { type RefObject, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useInRouterContext, useNavigate } from "react-router";

import { placeInlineList } from "@/components/tiptap-template-editor/components/InlineVariableSuggestion";
import { useVariableCatalog } from "@/components/tiptap-template-editor/components/use-variable-catalog";
import {
  buildMarkupGroups,
  rankVariableRows,
  type VariableRow,
  type VariableRowGroup,
} from "@/components/tiptap-template-editor/components/variable-rows";
import {
  VariableKeyHints,
  variableOptionId,
  VariableRowList,
} from "@/components/tiptap-template-editor/components/VariableRowList";
import { useTranslations } from "@/i18n/translations";

/** "Open Integrations", in-app inside the router so an unsaved page's leave guard still asks. */
function RouterIntegrationsLink({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  return (
    <TextLink
      href="/integrations"
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        void navigate("/integrations");
      }}
    >
      {children}
    </TextLink>
  );
}

function IntegrationsLink({ children }: { children: React.ReactNode }) {
  return useInRouterContext() ? (
    <RouterIntegrationsLink>{children}</RouterIntegrationsLink>
  ) : (
    <TextLink href="/integrations">{children}</TextLink>
  );
}

/** The open `{{query` the caret ends, as the rich editor reads it (X-8). */
const OPEN_TOKEN = /\{\{([A-Za-z0-9_.]*)$/;

export interface PlainTrigger {
  from: number;
  to: number;
  query: string;
}

/** The `{{query` directly before an empty selection in plain text, if there is one. */
export function plainVariableTrigger(value: string, start: number, end: number): PlainTrigger | null {
  if (start !== end) return null;
  const lineStart = value.lastIndexOf("\n", start - 1) + 1;
  const match = OPEN_TOKEN.exec(value.slice(lineStart, start));
  if (!match) return null;
  return { from: start - match[0].length, to: start, query: match[1] };
}

const MIRRORED = [
  "boxSizing",
  "width",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "letterSpacing",
  "lineHeight",
  "textTransform",
  "tabSize",
] as const;

/** Where a character offset of a textarea sits on screen (a mirror copy of its text up to there). */
function caretRect(textarea: HTMLTextAreaElement, offset: number) {
  const mirror = document.createElement("div");
  const style = window.getComputedStyle(textarea);
  for (const key of MIRRORED) mirror.style[key] = style[key];
  Object.assign(mirror.style, {
    position: "absolute",
    visibility: "hidden",
    top: "0",
    left: "-9999px",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    wordBreak: "break-word",
  });
  mirror.textContent = textarea.value.slice(0, offset);
  const marker = document.createElement("span");
  marker.textContent = "​";
  mirror.appendChild(marker);
  document.body.appendChild(mirror);
  const lineHeight = parseFloat(style.lineHeight) || marker.offsetHeight;
  const box = textarea.getBoundingClientRect();
  const top = box.top + marker.offsetTop - textarea.scrollTop;
  const left = box.left + marker.offsetLeft - textarea.scrollLeft;
  mirror.remove();
  return { left, top, bottom: top + lineHeight };
}

/**
 * The `{{` list in the Plain field (FABLE-WALK-4 Y-5): the rich editor's rows,
 * ranking and keys (X-8) at the caret of a textarea. Enter or Tab replaces
 * `{{query` with the variable's syntax, Esc closes the list and keeps the text;
 * the field keeps focus throughout.
 */
export function PlainVariableSuggestion({
  textareaRef,
  value,
  onPick,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  /** Replace `from`–`to` with `text`, one undo step. */
  onPick: (from: number, to: number, text: string) => void;
}) {
  const t = useTranslations("variablePicker");
  const tEditor = useTranslations("templateEditor");
  const tCard = useTranslations("templateCard");
  const listId = useId();
  const { groups, templateVars } = useVariableCatalog();
  const [trigger, setTrigger] = useState<PlainTrigger | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  // A token Esc closed stays closed until the caret leaves it.
  const dismissed = useRef<number | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  const colorNames = tEditor.raw("drawColors") as Record<string, string> | undefined;
  const markup = useMemo(
    () =>
      buildMarkupGroups(templateVars, {
        colors: tEditor("toolColor"),
        spacing: tCard("spacing"),
        colorName: (color) => colorNames?.[color] ?? color,
      }),
    [templateVars, tEditor, tCard, colorNames],
  );
  const rows = useMemo(
    () => (trigger ? rankVariableRows([...groups, ...markup], trigger.query) : []),
    [groups, markup, trigger],
  );
  const rowGroups = useMemo<VariableRowGroup[]>(() => [{ plugin: "__inline", name: "", rows }], [rows]);
  const active = rows.length ? Math.min(activeIndex, rows.length - 1) : -1;
  // FABLE-2684 S5: a query nothing matches says so, as the Rich picker does.
  const nothing = !!trigger && trigger.query.length > 0 && rows.length === 0;
  const open = !!trigger && (rows.length > 0 || nothing);

  const latest = useRef({ rows, active, trigger, open });
  useEffect(() => {
    latest.current = { rows, active, trigger, open };
  });

  const pick = (row: VariableRow) => {
    const token = latest.current.trigger;
    if (!token) return;
    latest.current.trigger = null;
    setTrigger(null);
    onPick(token.from, token.to, row.value);
  };
  const pickRef = useRef(pick);
  useEffect(() => {
    pickRef.current = pick;
  });

  const syncRef = useRef<() => void>(() => {});
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const sync = () => {
      const next =
        document.activeElement === textarea
          ? plainVariableTrigger(textarea.value, textarea.selectionStart, textarea.selectionEnd)
          : null;
      if (next && dismissed.current === next.from) return setTrigger(null);
      dismissed.current = null;
      const previous = latest.current.trigger;
      if (previous?.from === next?.from && previous?.to === next?.to && previous?.query === next?.query) return;
      // A new token or a new query starts on its first match.
      latest.current.trigger = next;
      setTrigger(next);
      setActiveIndex(0);
    };
    // Ahead of the field's own keys (undo bookkeeping), as the rich list is.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      const { rows: current, active: index, trigger: token, open: shown } = latest.current;
      if (!shown || !token) return;
      let used = true;
      switch (event.key) {
        case "ArrowDown":
        case "ArrowUp":
          if (!current.length) return;
          setActiveIndex((index + (event.key === "ArrowDown" ? 1 : -1) + current.length) % current.length);
          break;
        case "Enter":
        case "Tab":
          if (event.shiftKey || !current.length) used = false;
          else pickRef.current(current[index]);
          break;
        case "Escape":
          dismissed.current = token.from;
          latest.current.trigger = null;
          setTrigger(null);
          break;
        default:
          used = false;
      }
      if (used) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const onBlur = () => {
      latest.current.trigger = null;
      setTrigger(null);
    };
    syncRef.current = sync;
    textarea.addEventListener("keydown", onKeyDown, true);
    textarea.addEventListener("click", sync);
    textarea.addEventListener("keyup", sync);
    textarea.addEventListener("blur", onBlur);
    return () => {
      textarea.removeEventListener("keydown", onKeyDown, true);
      textarea.removeEventListener("click", sync);
      textarea.removeEventListener("keyup", sync);
      textarea.removeEventListener("blur", onBlur);
    };
  }, [textareaRef]);

  // The token is read once the field holds the new text (after React's own
  // change handling: reading it from a native `input` listener raced a fast
  // typist's next key), and again when only the caret moves (keyup, click).
  useEffect(() => {
    syncRef.current();
  }, [value]);

  // While the list is open the field names it and its highlighted row (S6).
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!open || !textarea) return;
    textarea.setAttribute("aria-expanded", "true");
    textarea.setAttribute("aria-controls", listId);
    if (active >= 0) textarea.setAttribute("aria-activedescendant", variableOptionId(listId, active));
    return () => {
      textarea.removeAttribute("aria-expanded");
      textarea.removeAttribute("aria-controls");
      textarea.removeAttribute("aria-activedescendant");
    };
  }, [textareaRef, open, listId, active]);

  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!open || !textarea || !trigger) return;
    const place = () => {
      const box = boxRef.current;
      if (!box) return;
      const line = caretRect(textarea, trigger.from);
      const viewport = window.visualViewport;
      const height = viewport ? viewport.height + viewport.offsetTop : window.innerHeight;
      box.style.left = `${Math.max(8, Math.min(line.left, window.innerWidth - box.offsetWidth - 8))}px`;
      box.style.top = `${placeInlineList(line, box.offsetHeight, height)}px`;
      box.style.visibility = "visible";
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, textareaRef, trigger, rows.length]);

  if (!open) return null;
  return createPortal(
    <Box
      ref={boxRef}
      data-testid="inline-variable-suggestion"
      style={{ visibility: "hidden" }}
      className="fixed z-50 flex w-[min(400px,calc(100vw-16px))] flex-col overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-lg"
    >
      {nothing ? (
        <Text tone="muted" size="sm" className="px-3 py-4 text-center">
          <Text as="span">{t("noVariableMatches", { query: trigger.query })}</Text>
          {" · "}
          <IntegrationsLink>{t("openIntegrations")}</IntegrationsLink>
        </Text>
      ) : (
        <VariableRowList
          listId={listId}
          label={t("listLabel")}
          groups={rowGroups}
          showGroups={false}
          activeIndex={active}
          onActiveIndexChange={setActiveIndex}
          onPick={pick}
          className="max-h-[224px] min-h-0"
        />
      )}
      <VariableKeyHints escape={t("hintKeepText")} />
    </Box>,
    document.body,
  );
}
