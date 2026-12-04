import { describe, expect, it } from "vitest";
import { readBoundedRasterDimensions } from "./image-header";

function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

function jpegHeader(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x03,
    0x01,
    0x11,
    0x00,
    0x02,
    0x11,
    0x01,
    0x03,
    0x11,
    0x01,
  ]);
}

describe("local image header validation", () => {
  it("reads valid PNG and JPEG dimensions", () => {
    expect(readBoundedRasterDimensions(pngHeader(2400, 1600), "image/png")).toEqual({
      width: 2400,
      height: 1600,
    });
    expect(readBoundedRasterDimensions(jpegHeader(3000, 2000), "image/jpeg")).toEqual({
      width: 3000,
      height: 2000,
    });
  });

  it("rejects mismatched or malformed image signatures", () => {
    expect(() => readBoundedRasterDimensions(new Uint8Array(24), "image/png")).toThrow("valid PNG");
    expect(() =>
      readBoundedRasterDimensions(new Uint8Array([0xff, 0xd8, 0]), "image/jpeg"),
    ).toThrow("valid JPEG");
  });

  it("rejects decompression-bomb dimensions before image decode", () => {
    expect(() => readBoundedRasterDimensions(pngHeader(8000, 8000), "image/png")).toThrow(
      "too large",
    );
    expect(() => readBoundedRasterDimensions(jpegHeader(30_000, 100), "image/jpeg")).toThrow(
      "too large",
    );
  });
});
