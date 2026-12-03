import { useEffect, useRef, type RefObject } from "react";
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

const transactionCleanEvent = "streakbooks:transaction-clean";

/** Clear the shared unsaved-change fallback after a transaction/import has persisted. */
export function markWorkspaceTransactionClean() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(transactionCleanEvent));
}

/** Fallback protection for transaction routes whose form has no domain-specific guard yet. */
export function useWorkspaceDirtyGuard(
  containerRef: RefObject<HTMLElement | null>,
  active: boolean,
) {
  const dirtyRef = useRef(false);
  const blocker = useBlocker({
    shouldBlockFn: () => dirtyRef.current && !hasLocalGuard(),
    enableBeforeUnload: () => dirtyRef.current && !hasLocalGuard(),
    withResolver: true,
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !active) return;
    const markDirty = (event: Event) => {
      if (hasLocalGuard()) return;
      const target = event.target;
      if (!(
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ))
        return;
      dirtyRef.current = true;
    };
    container.addEventListener("input", markDirty, true);
    container.addEventListener("change", markDirty, true);
    const markClean = () => {
      dirtyRef.current = false;
    };
    window.addEventListener(transactionCleanEvent, markClean);
    return () => {
      container.removeEventListener("input", markDirty, true);
      container.removeEventListener("change", markDirty, true);
      window.removeEventListener(transactionCleanEvent, markClean);
    };
  }, [active, containerRef]);

  useEffect(() => {
    if (active) return;
    dirtyRef.current = false;
  }, [active]);

  const reset = () => {
    dirtyRef.current = false;
  };
  const stay = () => {
    if (blocker.status === "blocked") blocker.reset();
  };
  const discard = () => {
    reset();
    if (blocker.status === "blocked") blocker.proceed();
  };

  return (
    <AlertDialog open={blocker.status === "blocked"} onOpenChange={(open) => !open && stay()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Leave this transaction?</AlertDialogTitle>
          <AlertDialogDescription>
            This transaction has unsaved changes. Stay to keep editing, or leave and discard those
            changes.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button type="button" variant="outline" onClick={stay}>
            Stay and edit
          </Button>
          <Button type="button" variant="destructive" onClick={discard}>
            Leave and discard
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function hasLocalGuard() {
  return document.querySelector("[data-transaction-navigation-guard]") !== null;
}
