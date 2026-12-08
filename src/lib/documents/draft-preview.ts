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

const MAX_PREVIEW_BYTES = 20 * 1024 * 1024;

/** Bound allocation before decoding, and reject mislabeled or malformed document headers. */
export function decodeDraftPreview(file: DraftPreviewFile, mime: string): Uint8Array<ArrayBuffer> {
  if (
    draftPreviewType(file) !== mime ||
    !Number.isSafeInteger(file.sizeBytes) ||
    file.sizeBytes <= 0 ||
    file.sizeBytes > MAX_PREVIEW_BYTES ||
    file.contentBase64.length > Math.ceil(file.sizeBytes / 3) * 4
  ) {
    throw new Error("Invalid attachment size or type");
  }
  const raw = atob(file.contentBase64);
  if (raw.length !== file.sizeBytes) throw new Error("Invalid attachment size");
  const valid =
    (mime === "application/pdf" && raw.slice(0, 1024).includes("%PDF-")) ||
    (mime === "image/png" && raw.startsWith("\x89PNG\r\n\x1a\n")) ||
    (mime === "image/jpeg" && raw.startsWith("\xff\xd8\xff")) ||
    (mime === "image/gif" && (raw.startsWith("GIF87a") || raw.startsWith("GIF89a"))) ||
    (mime === "image/webp" && raw.startsWith("RIFF") && raw.slice(8, 12) === "WEBP") ||
    (mime === "image/bmp" && raw.startsWith("BM"));
  if (!valid) throw new Error("Invalid attachment header");
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index);
  return bytes;
}
