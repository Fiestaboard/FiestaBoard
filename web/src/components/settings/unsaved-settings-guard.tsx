import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from "@fiestaboard/ui";
import { type RefObject, useCallback, useContext, useMemo } from "react";
import { UNSAFE_DataRouterContext, useBeforeUnload, useBlocker } from "react-router";

import { useTranslations } from "@/i18n/translations";

const NOT_LEAVING: RefObject<boolean> = { current: false };

/**
 * Asks Keep editing / Discard and leave before settings with unsaved edits
 * are left for another path (another Settings section, Home, …), and asks the
 * browser before a reload or close. Renders nothing outside a data router
 * (jsdom tests without one), where there is no blocker to ask with.
 *
 * `leaving` is set just before a deliberate exit (a save that navigates, a
 * sign-in leaving for the provider) in the same tick as the state that clears
 * `dirty` — too soon for this render to see it.
 */
export function UnsavedSettingsGuard({
  dirty,
  leaving,
  title,
  description,
}: {
  /** Or a reader, for state kept in a ref that must be read at the moment of leaving. */
  dirty: boolean | (() => boolean);
  leaving?: RefObject<boolean>;
  /** The question, when what is unsaved is not "these settings" (the Schedule entry sheet). */
  title?: string;
  description?: string;
}) {
  const hasDataRouter = useContext(UNSAFE_DataRouterContext) != null;
  return hasDataRouter ? (
    <RouterGuard dirty={dirty} leaving={leaving ?? NOT_LEAVING} title={title} description={description} />
  ) : null;
}

function RouterGuard({
  dirty,
  leaving,
  title,
  description,
}: {
  dirty: boolean | (() => boolean);
  leaving: RefObject<boolean>;
  title?: string;
  description?: string;
}) {
  const t = useTranslations("integrations");
  const isDirty = useMemo(() => (typeof dirty === "function" ? dirty : () => dirty), [dirty]);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      isDirty() && !leaving.current && currentLocation.pathname !== nextLocation.pathname,
  );
  useBeforeUnload(
    useCallback(
      (event: BeforeUnloadEvent) => {
        if (!isDirty() || leaving.current) return;
        event.preventDefault();
        event.returnValue = "";
      },
      [isDirty, leaving],
    ),
  );
  return (
    <AlertDialog
      open={blocker.state === "blocked"}
      onOpenChange={(open) => {
        if (!open && blocker.state === "blocked") blocker.reset();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title ?? t("discardChangesTitle")}</AlertDialogTitle>
          <AlertDialogDescription>{description ?? t("discardChangesDescription")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("keepEditing")}</AlertDialogCancel>
          <Button
            variant="destructive"
            onClick={() => {
              if (blocker.state === "blocked") blocker.proceed();
            }}
          >
            {t("discardAndLeave")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
