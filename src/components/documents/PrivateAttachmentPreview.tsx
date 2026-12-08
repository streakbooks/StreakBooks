import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getAttachmentDownload, getAttachmentPreview } from "@/lib/documents/attachments.functions";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { PdfCanvasPreview } from "@/components/documents/PdfCanvasPreview";
import { downloadBase64 } from "@/lib/documents/upload-client";
import { openSignedDownload } from "@/lib/documents/ui";
import { friendlyAuthError } from "@/lib/auth-helpers";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { LookupSelect } from "@/components/lookup/LookupSelect";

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
  if (preview.isPending)
    return (
      <p role="status" className="text-sm">
        Loading private preview…
      </p>
    );
  if (preview.isError)
    return <QueryErrorState queries={[preview]} title="Could not load attachment preview" />;
  const result = preview.data;
  if (!result || result.kind === "unsupported") {
    return (
      <p className="text-sm text-muted-foreground">
        This format cannot be previewed. Download the original.
      </p>
    );
  }
  const url = result.kind === "url" ? result.url : inline?.data === result ? inline.url : null;
  if (!url)
    return (
      <p role="status" className="text-sm">
        Preparing preview…
      </p>
    );
  return result.previewType === "image" ? (
    <img
      src={url}
      alt={fileName}
      referrerPolicy="no-referrer"
      className="max-h-[65vh] max-w-full rounded border object-contain"
    />
  ) : (
    <PdfCanvasPreview
      url={url}
      renderKey={companyId + ":" + attachmentId}
      title={fileName}
      className="h-[65vh] min-h-80 w-full overflow-auto rounded border"
      onDownload={onDownload}
      onRefresh={() => preview.refetch({ throwOnError: true })}
      downloadPending={downloadPending}
    />
  );
}

/** Read-only record evidence navigator. No upload, editing or posting side effects. */
export function RecordAttachmentPreview({
  companyId,
  attachments,
}: {
  companyId: string;
  attachments: Array<{ id: string; file_name: string; content_type: string | null }>;
}) {
  const fetchDownload = useServerFn(getAttachmentDownload);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected =
    attachments.find((attachment) => attachment.id === selectedId) ??
    attachments.find(
      (attachment) =>
        attachment.content_type === "application/pdf" ||
        attachment.file_name.toLowerCase().endsWith(".pdf"),
    ) ??
    attachments[0];
  const download = useMutation({
    mutationFn: (attachmentId: string) => fetchDownload({ data: { companyId, attachmentId } }),
    onSuccess: (result) => {
      if (result.kind === "url") openSignedDownload(result.url, result.fileName);
      else downloadBase64(result.fileName, result.contentType, result.contentBase64);
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });

  if (!selected) return <p className="p-3 text-sm text-muted-foreground">No attachments.</p>;

  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="min-w-0 flex-1 space-y-1 text-xs font-medium">
          Attachment
          <LookupSelect
            ariaLabel="Attachment"
            companyId={companyId}
            value={selected.id}
            onChange={setSelectedId}
            allowClear={false}
            options={attachments.map((attachment) => ({
              id: attachment.id,
              label: attachment.file_name,
              companyId,
            }))}
          />
        </label>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={download.isPending}
          onClick={() => download.mutate(selected.id)}
        >
          Download
        </Button>
      </div>
      <PrivateAttachmentPreview
        key={companyId + ":" + selected.id}
        companyId={companyId}
        attachmentId={selected.id}
        fileName={selected.file_name}
        onDownload={() => download.mutate(selected.id)}
        downloadPending={download.isPending}
      />
    </div>
  );
}
