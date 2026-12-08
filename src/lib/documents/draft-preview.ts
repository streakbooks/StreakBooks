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

