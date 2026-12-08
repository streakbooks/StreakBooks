/** Configurable actions for a focused, ready document viewer. No reserved default keys. */
export const PDF_VIEWER_SHORTCUTS = [
  {
    id: "pdf.find",
    category: "Documents",
    label: "Find in PDF",
    description: "Focus the document search field.",
    defaults: [],
  },
  {
    id: "pdf.previous",
    category: "Documents",
    label: "Previous PDF page",
    description: "Move to the preceding page.",
    defaults: [],
  },
  {
    id: "pdf.next",
    category: "Documents",
    label: "Next PDF page",
    description: "Move to the following page.",
    defaults: [],
  },
  {
    id: "pdf.zoom-in",
    category: "Documents",
    label: "Zoom in PDF",
    description: "Increase document magnification.",
    defaults: [],
  },
  {
    id: "pdf.zoom-out",
    category: "Documents",
    label: "Zoom out PDF",
    description: "Decrease document magnification.",
    defaults: [],
  },
  {
    id: "pdf.rotate",
    category: "Documents",
    label: "Rotate PDF",
    description: "Rotate the document clockwise.",
    defaults: [],
  },
  {
    id: "pdf.thumbnails",
    category: "Documents",
    label: "Toggle PDF thumbnails",
    description: "Show or hide the page thumbnails.",
    defaults: [],
  },
  {
    id: "pdf.fullscreen",
    category: "Documents",
    label: "Toggle PDF fullscreen",
    description: "Expand or restore the focused document viewer.",
    defaults: [],
  },
  {
    id: "pdf.print",
    category: "Documents",
    label: "Print PDF",
    description: "Open the permission-checked print workflow.",
    defaults: [],
  },
  {
    id: "pdf.download",
    category: "Documents",
    label: "Download PDF",
    description: "Use the document's authorized download action.",
    defaults: [],
  },
] as const;

export function pdfShortcutTarget(id: (typeof PDF_VIEWER_SHORTCUTS)[number]["id"]) {
  if (typeof document === "undefined") return null;
  const root = document.activeElement?.closest('[data-pdf-viewer="ready"]');
  if (!root) return null;
  const action = id.slice(4);
  const target = root.querySelector<HTMLElement>(`[data-pdf-action="${action}"]`);
  if (
    !target ||
    target.matches(":disabled, [aria-disabled='true']") ||
    !target.getClientRects().length
  ) {
    return null;
  }
  return target;
}
