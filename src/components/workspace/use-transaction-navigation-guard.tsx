import { useRef, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/** Shared route and browser-unload protection for transaction editors. */
export function useTransactionNavigationGuard({
  dirty,
  title,
  description,
  saveDraft,
  saveDraftLabel = "Save draft and leave",
  canSaveDraft = true,
  saving = false,
}: {
  dirty: boolean;
  title: string;
  description: string;
  saveDraft?: () => Promise<unknown>;
  saveDraftLabel?: string;
  canSaveDraft?: boolean;
  saving?: boolean;
}) {
  const [saveError, setSaveError] = useState<string | null>(null);
  const allowNextNavigation = useRef(false);
  const blocker = useBlocker({
    shouldBlockFn: () => {
      if (allowNextNavigation.current) {
        allowNextNavigation.current = false;
        return false;
      }
      return dirty;
    },
    enableBeforeUnload: dirty,
    withResolver: true,
  });
  const blocked = blocker.status === "blocked";

  const stay = () => {
    setSaveError(null);
    if (blocker.status === "blocked") blocker.reset();
  };

  const discardAndLeave = () => {
    setSaveError(null);
    if (blocker.status === "blocked") blocker.proceed();
  };

  const saveAndLeave = async () => {
    if (!saveDraft || !canSaveDraft || saving) return;
    setSaveError(null);
    try {
      await saveDraft();
      if (blocker.status === "blocked") blocker.proceed();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "The draft could not be saved.");
    }
  };

  const bypassNextNavigation = () => {
    allowNextNavigation.current = true;
  };

  const dialog = (
    <>
      <span data-transaction-navigation-guard="true" className="hidden" aria-hidden="true" />
      <AlertDialog open={blocked} onOpenChange={(open) => !open && stay()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription>{description}</AlertDialogDescription>
          </AlertDialogHeader>
          {saveError ? (
            <p role="alert" className="text-sm text-destructive">
              {saveError}
            </p>
          ) : null}
          <AlertDialogFooter className="flex-col gap-2 sm:flex-row">
            <Button type="button" variant="outline" disabled={saving} onClick={stay}>
              Stay and edit
            </Button>
            {saveDraft ? (
              <Button
                type="button"
                disabled={saving || !canSaveDraft}
                onClick={() => void saveAndLeave()}
              >
                {saveDraftLabel}
              </Button>
            ) : null}
            <Button type="button" variant="destructive" disabled={saving} onClick={discardAndLeave}>
              Discard and leave
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );

  return { blocked, dialog, stay, discardAndLeave, saveAndLeave, bypassNextNavigation };
}
