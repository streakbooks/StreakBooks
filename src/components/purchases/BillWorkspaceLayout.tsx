"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { PanelRightOpen } from "lucide-react";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/hooks/use-media-query";
import {
  SupplierIntelligenceSidebar,
  ShowSupplierSummaryButton,
  type AttachmentPreview,
} from "@/components/purchases/SupplierIntelligenceSidebar";
import type { BillSidebarState } from "@/lib/settings/ui-preferences.functions";

type Props = {
  companyId: string;
  contactId: string | null;
  currency: string;
  sidebarState: BillSidebarState;
  sidebarWidthPx: number;
  sidebarTab: string;
  onSidebarStateChange: (s: BillSidebarState) => void;
  onSidebarWidthChange: (w: number) => void;
  onSidebarTabChange: (t: string) => void;
  attachments?: AttachmentPreview[] | undefined;
  onDownloadAttachment?: ((id: string) => void) | undefined;
  header: ReactNode;
  fullScreen?: boolean;
  /** Sticky save / authorise bar — remains visible while scrolling line entry. */
  stickyActions?: ReactNode;
  documentPreview?: ReactNode;
  onCloseDocumentPreview?: () => void;
  children: ReactNode;
  className?: string | undefined;
};

/**
 * StreakBooks original three-pane New Bill shell: header + expanding main workspace + supplier
 * insight sidebar. Uses AppShell density tokens and StreakBooks surfaces — not a competitor layout.
 * Closing/collapsing the sidebar expands the main form without remounting children.
 */
export function BillWorkspaceLayout({
  companyId,
  contactId,
  currency,
  sidebarState,
  sidebarWidthPx,
  sidebarTab,
  onSidebarStateChange,
  onSidebarWidthChange,
  onSidebarTabChange,
  attachments,
  onDownloadAttachment,
  header,
  fullScreen = false,
  stickyActions,
  documentPreview,
  onCloseDocumentPreview,
  children,
  className,
}: Props) {
  const [mobileSummaryOpen, setMobileSummaryOpen] = useState(false);
  const [previewWidth, setPreviewWidth] = useState(42);
  const wide = useMediaQuery("(min-width: 1280px)");
  useEffect(() => {
    if (wide) setMobileSummaryOpen(false);
  }, [wide]);
  return (
    <div
      data-slot="bill-workspace-layout"
      className={cn(
        "flex min-h-[calc(100dvh-var(--lb-header-height))] min-w-0 flex-col",
        fullScreen && "w-full min-w-0 overflow-x-hidden bg-background",
        stickyActions ? "pb-24" : undefined,
        className,
      )}
    >
      <div className="shrink-0 border-b border-border/75 bg-card px-2 py-2 sm:px-3">
        {header}
        {sidebarState === "closed" ? (
          <div className="mt-2 hidden items-center gap-3 xl:flex">
            <ShowSupplierSummaryButton onClick={() => onSidebarStateChange("open")} />
            {contactId ? (
              <span className="text-xs text-muted-foreground">
                Review supplier balances, recent bills and attachments.
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="flex min-h-0 flex-1 flex-col xl:flex-row">
        <div
          role="region"
          aria-label="Bill entry"
          data-slot="bill-entry"
          className="min-w-0 flex-1 px-2 py-2 sm:px-3"
        >
          {children}
        </div>
        {documentPreview ? (
          <aside
            aria-label="Draft document preview"
            className="min-w-0 shrink-0 self-start border bg-card p-2 print:hidden xl:sticky xl:top-4"
            style={wide ? { width: `${previewWidth}%` } : { width: "100%" }}
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Document preview</h2>
              <Button type="button" size="sm" variant="ghost" onClick={onCloseDocumentPreview}>
                Hide preview
              </Button>
            </div>
            <label className="mb-2 hidden items-center gap-2 text-xs xl:flex">
              Preview width
              <input
                type="range"
                min={30}
                max={60}
                value={previewWidth}
                onChange={(event) => setPreviewWidth(Number(event.target.value))}
                className="min-w-0 flex-1"
              />
              <span>{previewWidth}%</span>
            </label>
            {documentPreview}
          </aside>
        ) : wide ? (
          <SupplierIntelligenceSidebar
            companyId={companyId}
            contactId={contactId}
            currency={currency}
            state={sidebarState}
            widthPx={sidebarWidthPx}
            tab={sidebarTab}
            onStateChange={onSidebarStateChange}
            onWidthChange={onSidebarWidthChange}
            onTabChange={onSidebarTabChange}
            attachments={attachments}
            onDownloadAttachment={onDownloadAttachment}
            className="hidden xl:flex"
          />
        ) : null}
      </div>
      <Sheet open={mobileSummaryOpen} onOpenChange={setMobileSummaryOpen}>
        <div
          className={cn(
            "sticky z-10 border-t border-border/80 bg-card/95 p-3 shadow-raised xl:hidden print:hidden",
            stickyActions ? "bottom-16" : "bottom-0",
          )}
        >
          <SheetTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className="w-full"
              aria-label="Show supplier summary"
            >
              <PanelRightOpen aria-hidden />
              Supplier summary
            </Button>
          </SheetTrigger>
        </div>
        <SheetContent side="right" className="w-full overflow-y-auto p-0 pt-12 sm:max-w-lg">
          <SheetTitle className="sr-only">Supplier summary</SheetTitle>
          <SheetDescription className="sr-only">
            Supplier balances, recent bills and attachment previews. Close to return to your bill.
          </SheetDescription>
          <SupplierIntelligenceSidebar
            companyId={companyId}
            contactId={contactId}
            currency={currency}
            state="open"
            widthPx={420}
            tab={sidebarTab}
            onStateChange={() => setMobileSummaryOpen(false)}
            onWidthChange={onSidebarWidthChange}
            onTabChange={onSidebarTabChange}
            attachments={attachments}
            onDownloadAttachment={onDownloadAttachment}
            className="max-w-full border-l-0"
          />
        </SheetContent>
      </Sheet>
      {stickyActions ? (
        <div
          data-slot="bill-sticky-actions"
          className={cn(
            "fixed inset-x-0 bottom-0 z-20 border-t border-border/80 bg-card/95 px-3 py-3 backdrop-blur-sm supports-[backdrop-filter]:bg-card/85 print:hidden",
            !fullScreen && "lg:left-[var(--lb-sidebar-current-width,var(--lb-sidebar-width))]",
          )}
        >
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-end gap-2">
            {stickyActions}
          </div>
        </div>
      ) : null}
    </div>
  );
}
