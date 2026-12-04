import { describe, expect, it, vi } from "vitest";
import { readPrivateDocumentForLocalCapture } from "./local-download";

describe("private local document loading", () => {
  it("reads inline attachment bytes without calling fetch", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const bytes = await readPrivateDocumentForLocalCapture(
      {
        kind: "inline",
        fileName: "invoice.pdf",
        contentType: "application/pdf",
        contentBase64: "JVBERi0=",
      },
      fetchImpl,
    );
    expect(Array.from(bytes)).toEqual([37, 80, 68, 70, 45]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fetches private signed URLs without ambient credentials and enforces bounded reads", async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-length": "3" },
        }),
    );
    const bytes = await readPrivateDocumentForLocalCapture(
      { kind: "url", fileName: "invoice.pdf", url: "https://storage.example/private?token=signed" },
      fetchImpl,
    );
    expect(Array.from(bytes)).toEqual([1, 2, 3]);
    expect(fetchImpl).toHaveBeenCalledWith(
      new URL("https://storage.example/private?token=signed"),
      expect.objectContaining({ credentials: "omit", cache: "no-store", redirect: "error" }),
    );

    const oversized = vi.fn<typeof fetch>(
      async () => new Response(null, { status: 200, headers: { "content-length": "9000000" } }),
    );
    await expect(
      readPrivateDocumentForLocalCapture(
        { kind: "url", fileName: "invoice.pdf", url: "https://storage.example/private" },
        oversized,
      ),
    ).rejects.toThrow("up to 8 MB");
  });

  it("rejects insecure and credential-bearing URLs before making a request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(
      readPrivateDocumentForLocalCapture(
        { kind: "url", fileName: "invoice.pdf", url: "http://storage.example/private" },
        fetchImpl,
      ),
    ).rejects.toThrow("secure connection");
    await expect(
      readPrivateDocumentForLocalCapture(
        { kind: "url", fileName: "invoice.pdf", url: "https://user:pass@storage.example/private" },
        fetchImpl,
      ),
    ).rejects.toThrow("invalid");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
