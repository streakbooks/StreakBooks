import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { PdfCanvasPreview } from "@/components/documents/PdfCanvasPreview";
import "../../src/styles.css";

export function Fixture() {
  const [url, setUrl] = useState<string | null>(null);
  const [downloads, setDownloads] = useState(0);
  const [submissions, setSubmissions] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | undefined;
    const prepare = async () => {
      const document = await PDFDocument.create();
      const font = await document.embedFont(StandardFonts.Helvetica);
      for (let index = 1; index <= 5; index++) {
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
  }, []);
  return (
    <main className="p-4">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setSubmissions((value) => value + 1);
        }}
      >
        {url ? (
          <PdfCanvasPreview
            url={url}
            renderKey="fixture"
            title="Five page fixture"
            className="h-[640px] w-full"
            onDownload={() => setDownloads((value) => value + 1)}
          />
        ) : null}
        <p>Downloads: {downloads}</p>
        <p>Form submissions: {submissions}</p>
      </form>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Fixture />);
