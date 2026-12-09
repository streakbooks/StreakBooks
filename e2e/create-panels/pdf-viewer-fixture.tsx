import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { PdfCanvasPreview } from "@/components/documents/PdfCanvasPreview";
import { DraftAttachmentPreview } from "@/components/documents/DraftAttachmentPreview";
import type { DraftPreviewFile } from "@/lib/documents/draft-preview";
import "../../src/styles.css";

export function Fixture() {
  const [url, setUrl] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftPreviewFile | null>(null);
  const [show, setShow] = useState(true);
  const params = new URLSearchParams(window.location.search);
  const draftMode = params.has("draft");
  const pageCount = params.has("large") ? 100 : 5;
  const [downloads, setDownloads] = useState(0);
  const [submissions, setSubmissions] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | undefined;
    const prepare = async () => {
      const document = await PDFDocument.create();
      const font = await document.embedFont(StandardFonts.Helvetica);
      for (let index = 1; index <= pageCount; index++) {
        const page = document.addPage([612, 792]);
        page.drawText(index === 5 ? "UNIQUE FIFTH PAGE" : "Invoice page " + index, {
          x: 40,
          y: 720,
          size: 24,
          font,
        });
      }
      const bytes = await document.save();
      if (cancelled) return;
      if (draftMode) {
        let binary = "";
        for (const byte of bytes) binary += String.fromCharCode(byte);
        setDraft({
          fileName: "Unsaved invoice.pdf",
          contentType: "application/pdf",
          contentBase64: btoa(binary),
          sizeBytes: bytes.length,
        });
        return;
      }
      objectUrl = URL.createObjectURL(
        new Blob([new Uint8Array(bytes)], { type: "application/pdf" }),
      );
      setUrl(objectUrl);
    };
    void prepare();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [draftMode, pageCount]);
  return (
    <main className="p-4">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setSubmissions((value) => value + 1);
        }}
      >
        {draft && show ? <DraftAttachmentPreview file={draft} /> : null}
        {draft ? (
          <button type="button" onClick={() => setShow((value) => !value)}>
            {show ? "Hide draft" : "Show draft"}
          </button>
        ) : null}
        {url ? (
          <div style={{ height: 640 }}>
            <PdfCanvasPreview
              url={url}
              renderKey="fixture"
              title="Five page fixture"
              className="h-full w-full"
              onDownload={() => setDownloads((value) => value + 1)}
            />
          </div>
        ) : null}
        <p>Downloads: {downloads}</p>
        <p>Form submissions: {submissions}</p>
      </form>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Fixture />);
