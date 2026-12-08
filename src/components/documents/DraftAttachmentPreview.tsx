import { useEffect, useState } from "react";
import { PdfCanvasPreview } from "@/components/documents/PdfCanvasPreview";

export type DraftPreviewFile = {
  fileName: string;
  contentType: string;
  contentBase64: string;
  sizeBytes: number;
};

/** Never load active HTML, SVG or arbitrary file types into a draft preview. */
export function draftPreviewType(file: DraftPreviewFile): string | null {
  const extension = file.fileName.toLowerCase().split(".").pop();
  const type = file.contentType.toLowerCase().split(";")[0];
  const accepted = new Map([
    ["pdf", "application/pdf"],
    ["jpg", "image/jpeg"],
    ["jpeg", "image/jpeg"],
    ["png", "image/png"],
    ["webp", "image/webp"],
    ["gif", "image/gif"],
    ["bmp", "image/bmp"],
  ]);
  const expected = accepted.get(extension ?? "");
  if (!expected || (type !== expected && type !== "application/octet-stream")) return null;
  return expected;
}

/** Browser-local evidence: no upload, document ID, server mutation or accounting write. */
export function DraftAttachmentPreview({ file }: { file: DraftPreviewFile }) {
  const [preview, setPreview] = useState<{ file: DraftPreviewFile; url: string } | null>(null);
  const [failed, setFailed] = useState<DraftPreviewFile | null>(null);
  const mime = draftPreviewType(file);
  useEffect(() => {
    if (!mime) return;
    let url: string | undefined;
    try {
      const raw = atob(file.contentBase64);
      if (raw.length !== file.sizeBytes || raw.length > 20 * 1024 * 1024) {
        throw new Error("Invalid attachment size");
      }
      const bytes = new Uint8Array(raw.length);
      for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index);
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
