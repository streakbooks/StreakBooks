const MAX_FILE_BYTES = 8 * 1024 * 1024;

export type PrivateDocumentDownload =
  | { kind: "url"; url: string; fileName: string }
  | { kind: "inline"; fileName: string; contentType: string | null; contentBase64: string };

async function readBoundedResponse(response: Response): Promise<Uint8Array> {
  if (!response.ok)
    throw new Error("Could not retrieve the private document for local processing.");
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > MAX_FILE_BYTES) throw new Error("Local capture supports documents up to 8 MB.");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Private document download was empty.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const read = await reader.read();
      if (read.done) break;
      size += read.value.byteLength;
      if (size > MAX_FILE_BYTES) throw new Error("Local capture supports documents up to 8 MB.");
      chunks.push(read.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function readPrivateDocumentForLocalCapture(
  file: PrivateDocumentDownload,
  fetchImpl: typeof fetch = fetch,
): Promise<Uint8Array> {
  if (file.kind === "inline") {
    if (
      typeof file.contentBase64 !== "string" ||
      file.contentBase64.length > Math.ceil((MAX_FILE_BYTES * 4) / 3) + 8
    )
      throw new Error("Local capture supports documents up to 8 MB.");
    const binary = atob(file.contentBase64);
    if (binary.length > MAX_FILE_BYTES)
      throw new Error("Local capture supports documents up to 8 MB.");
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  }
  let url: URL;
  try {
    url = new URL(file.url);
  } catch {
    throw new Error("Private document URL was invalid.");
  }
  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))
  )
    throw new Error("Private document URL must use a secure connection.");
  if (url.username || url.password || url.hash)
    throw new Error("Private document URL was invalid.");
  const response = await fetchImpl(url, {
    method: "GET",
    mode: "cors",
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  return readBoundedResponse(response);
}
