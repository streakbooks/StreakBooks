import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ScanText } from "lucide-react";
import { getDocumentOcrProvenance } from "@/lib/documents/ocr.functions";
import { ocrProvenanceLabel } from "@/lib/documents/ocr-provenance";
import { retryNetworkFailures } from "@/lib/network-retry";

/** "Processed by" line for a company document: which OCR provider and engine last read it. */
export function DocumentOcrProvenance({
  companyId,
  attachmentId,
}: {
  companyId: string;
  attachmentId: string;
}) {
  const provenanceFn = useServerFn(getDocumentOcrProvenance);
  const provenance = useQuery({
    queryKey: ["document-ocr-provenance", companyId, attachmentId],
    queryFn: () => provenanceFn({ data: { companyId, attachmentId } }),
    retry: retryNetworkFailures,
  });
  if (provenance.isPending || provenance.isError) return null;
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <ScanText className="size-3.5" aria-hidden="true" />
      {provenance.data ? (
        <span>
          OCR processed by: {ocrProvenanceLabel(provenance.data)} ·{" "}
          <time dateTime={provenance.data.processedAt}>
            {new Date(provenance.data.processedAt).toLocaleString()}
          </time>
        </span>
      ) : (
        <span>OCR: not processed yet.</span>
      )}
    </p>
  );
}
