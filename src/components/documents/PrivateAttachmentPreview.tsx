import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getAttachmentPreview } from "@/lib/documents/attachments.functions";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { PdfCanvasPreview } from "@/components/documents/PdfCanvasPreview";

export function PrivateAttachmentPreview({
  companyId,
  attachmentId,
  fileName,
  onDownload,
  downloadPending,
}: {
  companyId: string;
  attachmentId: string;
  fileName: string;
  onDownload: () => void;
  downloadPending: boolean;
}) {
  const fetchPreview = useServerFn(getAttachmentPreview);
  const preview = useQuery({
    queryKey: ["quick-attachment-preview", companyId, attachmentId],
    queryFn: () => fetchPreview({ data: { companyId, attachmentId } }),
    staleTime: 0,
    gcTime: 0,
  });
  const [inline, setInline] = useState<{ data: typeof preview.data; url: string } | null>(null);
  useEffect(() => {
    const data = preview.data;
    if (data?.kind !== "inline") {
      setInline(null);
      return;
    }
    const raw = atob(data.contentBase64);
    const bytes = new Uint8Array(raw.length);
    for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index);
    const url = URL.createObjectURL(new Blob([bytes], { type: data.contentType }));
    setInline({ data, url });
    return () => URL.revokeObjectURL(url);
  }, [preview.data]);
  if (preview.isPending) return <p role="status" className="text-sm">Loading private preview…</p>;
  if (preview.isError) return <QueryErrorState queries={[preview]} title="Could not load attachment preview" />;
  const result = preview.data;
  if (!result || result.kind === "unsupported") {
    return <p className="text-sm text-muted-foreground">This format cannot be previewed. Download the original.</p>;
  }
  const url = result.kind === "url" ? result.url : inline?.data === result ? inline.url : null;
  if (!url) return <p role="status" className="text-sm">Preparing preview…</p>;
  return result.previewType === "image" ? (
    <img src={url} alt={fileName} referrerPolicy="no-referrer" className="max-h-[65vh] max-w-full rounded border object-contain" />
  ) : (
    <PdfCanvasPreview url={url} renderKey={companyId + ":" + attachmentId} title={fileName} className="h-[65vh] min-h-80 w-full overflow-auto rounded border" onDownload={onDownload} downloadPending={downloadPending} />
  );
}

