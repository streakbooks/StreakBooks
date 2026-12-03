import { useEffect } from "react";

/** Keep transaction navigation anchored to the viewport after horizontal workspace scrolling. */
export function useTransactionViewport(pathname: string, transactionMode: boolean) {
  useEffect(() => {
    if (!transactionMode || typeof window === "undefined") return;

    // Wide list tables can leave the document horizontally scrolled when a create
    // route opens. Preserve vertical scroll restoration, but bring the shared
    // transaction bar and the form's leading edge back into view.
    const frame = window.requestAnimationFrame(() => {
      const scrollingElement = document.scrollingElement;
      if (window.scrollX !== 0) window.scrollTo({ left: 0, top: window.scrollY });
      if (scrollingElement && scrollingElement.scrollLeft !== 0) {
        scrollingElement.scrollLeft = 0;
      }
      if (document.body.scrollLeft !== 0) document.body.scrollLeft = 0;
    });

    return () => window.cancelAnimationFrame(frame);
  }, [pathname, transactionMode]);
}
