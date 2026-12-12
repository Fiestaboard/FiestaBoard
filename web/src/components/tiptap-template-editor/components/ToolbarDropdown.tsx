/**
 * Simple dropdown component for toolbar
 */
"use client";

import { Box, Text, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@fiestaboard/ui";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { EDITOR_OVERLAY_ATTR, EDITOR_SHORTCUTS, matchesShortcut } from "@/lib/editor-shortcuts";
import { cn } from "@/lib/utils";

interface ToolbarDropdownProps {
  label: string;
  icon?: React.ReactNode;
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
  className?: string;
  onClose?: () => void;
  /** When false, clicking outside will NOT close the dropdown. Default: true */
  closeOnOutsideClick?: boolean;
  /** Disables the trigger button and prevents opening. */
  disabled?: boolean;
  /**
   * The label as visible text beside the icon from 1280 px (X-7, 07c 435:58992);
   * below that it stays the tooltip and the accessible name.
   */
  showLabel?: boolean;
  /** Where focus goes when Esc closes the panel (the template, so the caret is back). */
  returnFocus?: () => void;
  /** Told when the panel opens and closes. */
  onOpenChange?: (open: boolean) => void;
  /** Close when Tab moves focus out of the trigger and panel (a panel that stays open after a pick). */
  closeOnTabOut?: boolean;
  /**
   * With `closeOnTabOut`: focus may also rest in this element (the template a
   * pick hands focus to) without closing; focus anywhere else closes the panel.
   */
  keepOpenWithin?: () => Element | null;
  "data-testid"?: string;
}

export function ToolbarDropdown({
  label,
  icon,
  children,
  className,
  onClose,
  closeOnOutsideClick = true,
  disabled = false,
  showLabel = false,
  returnFocus,
  onOpenChange,
  closeOnTabOut = false,
  keepOpenWithin,
  "data-testid": dataTestId,
}: ToolbarDropdownProps) {
  const [isOpen, setIsOpenState] = useState(false);
  const setIsOpen = (open: boolean) => {
    setIsOpenState(open);
    onOpenChange?.(open);
  };
  const dropdownRef = useRef<HTMLElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const tabbing = useRef(false);
  const [panelShift, setPanelShift] = useState(0);

  // The panel is plain `absolute top-full left-0` with no collision handling,
  // so a wide picker anchored to a right-side toolbar button runs off narrow
  // (mobile) viewports. Measure after open/content changes and shift it back
  // into view.
  // The reset on close used to live in this effect. It is redundant: the panel
  // is only rendered while open, and `clamp()` below runs synchronously in the
  // same layout effect that opening triggers — before paint — so a shift left
  // over from the previous open is always overwritten before it can be seen.
  // Dropping it removes a setState from the effect body
  // (react-hooks/set-state-in-effect, issue #1568).
  useLayoutEffect(() => {
    if (!isOpen) {
      return;
    }
    const clamp = () => {
      const panel = panelRef.current;
      if (!panel) return;
      // Measure the untransformed position so repeated clamps don't compound.
      const prevTransform = panel.style.transform;
      panel.style.transform = "none";
      const rect = panel.getBoundingClientRect();
      panel.style.transform = prevTransform;
      const viewportWidth = document.documentElement.clientWidth;
      const margin = 8;
      let shift = 0;
      if (rect.right > viewportWidth - margin) {
        shift = viewportWidth - margin - rect.right;
      }
      if (rect.left + shift < margin) {
        shift = margin - rect.left;
      }
      setPanelShift(shift);
    };
    clamp();
    // Pickers change width as the user switches tabs or filters, and rotation
    // changes the viewport — re-clamp on both.
    const observer = new ResizeObserver(clamp);
    if (panelRef.current) observer.observe(panelRef.current);
    window.addEventListener("resize", clamp);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", clamp);
    };
  }, [isOpen]);

  const handleClose = () => {
    setIsOpen(false);
    onClose?.();
  };

  // Close dropdown when clicking outside (only if closeOnOutsideClick is true)
  useEffect(() => {
    if (!isOpen || !closeOnOutsideClick) return;
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        onClose?.();
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, closeOnOutsideClick, onClose]);

  // A panel that stays open after a pick closes once focus is somewhere that
  // is neither it nor the element it hands focus to.
  useEffect(() => {
    if (!isOpen || !closeOnTabOut) return;
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as Node;
      if (dropdownRef.current?.contains(target) || keepOpenWithin?.()?.contains(target)) return;
      setIsOpen(false);
      onClose?.();
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, closeOnTabOut, keepOpenWithin, onClose]);

  // Always close on Escape
  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (matchesShortcut(event, EDITOR_SHORTCUTS.closePicker)) {
        event.stopPropagation();
        setIsOpen(false);
        onClose?.();
        returnFocus?.();
      }
    }
    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
    // setIsOpen is a fresh closure each render; it only wraps state + onOpenChange.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, onClose, returnFocus]);

  return (
    <TooltipProvider>
      <Box
        ref={dropdownRef}
        className="relative"
        // Tab or Shift+Tab out of the trigger and panel closes a panel that stays
        // open after a pick; a pick that hands focus to the template does not.
        onKeyDown={(event: React.KeyboardEvent) => {
          tabbing.current = event.key === "Tab";
        }}
        onBlur={(event: React.FocusEvent) => {
          const viaTab = tabbing.current;
          tabbing.current = false;
          if (!closeOnTabOut || !isOpen || !viaTab) return;
          const next = event.relatedTarget as Node | null;
          if (!next || !dropdownRef.current?.contains(next)) handleClose();
        }}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              disabled={disabled}
              data-testid={dataTestId}
              onClick={() => {
                if (disabled) return;
                setIsOpen(!isOpen);
              }}
              className={cn(
                "flex items-center justify-center gap-1 p-1.5 rounded-md",
                "hover:bg-muted/50 transition-colors",
                "border border-transparent",
                "pointer-coarse:min-h-11 pointer-coarse:min-w-11",
                showLabel && "xl:px-2 text-sm font-medium",
                isOpen && "bg-muted/70 border-border",
                disabled && "opacity-60 cursor-not-allowed",
                className,
              )}
              aria-expanded={isOpen}
              aria-haspopup="dialog"
              aria-label={label || "Menu"}
              data-toolbar-item=""
            >
              {icon && (
                <Text as="span" className="flex w-4 h-4 items-center justify-center">
                  {icon}
                </Text>
              )}
              {label && showLabel && (
                <Text as="span" className="hidden xl:inline">
                  {label}
                </Text>
              )}
            </button>
          </TooltipTrigger>
          {label && (
            <TooltipContent>
              <Text>{label}</Text>
            </TooltipContent>
          )}
        </Tooltip>

        {isOpen && (
          <Box
            ref={panelRef}
            data-testid="toolbar-dropdown-panel"
            role="dialog"
            aria-label={label || "Menu"}
            {...{ [EDITOR_OVERLAY_ATTR]: "" }}
            className="absolute top-full left-0 mt-1 z-50 bg-popover border border-border rounded-md shadow-lg max-w-[calc(100vw-16px)] overflow-x-auto"
            style={{ transform: panelShift ? `translateX(${panelShift}px)` : undefined }}
          >
            {typeof children === "function" ? children(handleClose) : children}
          </Box>
        )}
      </Box>
    </TooltipProvider>
  );
}
