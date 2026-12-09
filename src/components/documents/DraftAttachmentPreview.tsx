import { useEffect, useState } from "react";
import { PdfCanvasPreview } from "@/components/documents/PdfCanvasPreview";

import {
  decodeDraftPreview,
  draftPreviewType,
  type DraftPreviewFile,
} from "@/lib/documents/draft-preview";

/** Browser-local evidence: no upload, document ID, server mutation or accounting write. */
export function DraftAttachmentPreview({ file }: { file: DraftPreviewFile }) {
  const [preview, setPreview] = useState<{ file: DraftPreviewFile; url: string } | null>(null);
  const [failed, setFailed] = useState<DraftPreviewFile | null>(null);
  const mime = draftPreviewType(file);
  useEffect(() => {
    if (!mime) return;
    let url: string | undefined;
    try {
      const bytes = decodeDraftPreview(file, mime);
      url = URL.createObjectURL(new Blob([bytes], { type: mime }));
      setPreview({ file, url });
      setFailed(null);
    } catch {
      setFailed(file);
      setPreview(null);
    }
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, mime]);

  if (!mime || failed === file) {
    return (
      <p role="status" className="p-3 text-sm text-muted-foreground">
        This attachment cannot be safely previewed. The original remains attached to your draft.
      </p>
    );
  }
  if (preview?.file !== file) {
    return (
      <p role="status" className="p-3 text-sm">
        Preparing local preview…
      </p>
    );
  }

  return mime === "application/pdf" ? (
    <PdfCanvasPreview
      url={preview.url}
      renderKey={preview.url}
      title={file.fileName}
      className="h-[65vh] min-h-80 w-full rounded border"
    />
  ) : (
    <img
      src={preview.url}
      alt={file.fileName}
      className="max-h-[65vh] max-w-full rounded border object-contain"
      referrerPolicy="no-referrer"
    />
  );
}
