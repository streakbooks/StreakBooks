const MAX_IMAGE_DIMENSION = 20_000;
const MAX_IMAGE_PIXELS = 32_000_000;

export type RasterDimensions = { width: number; height: number };

export function assertBoundedRasterDimensions(width: number, height: number): RasterDimensions {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > MAX_IMAGE_DIMENSION ||
    height > MAX_IMAGE_DIMENSION ||
    width * height > MAX_IMAGE_PIXELS
  ) {
    throw new Error("This image is too large for local document capture.");
  }
  return { width, height };
}

function jpegDimensions(bytes: Uint8Array): RasterDimensions {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff)
    throw new Error("The selected file is not a valid JPEG image.");

  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) throw new Error("The selected JPEG image is malformed.");
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === undefined || marker === 0x00 || marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

    const segmentLength = (bytes[offset]! << 8) | bytes[offset + 1]!;
    if (segmentLength < 2 || offset + segmentLength > bytes.length)
      throw new Error("The selected JPEG image is malformed.");

    if (
      [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(
        marker,
      )
    ) {
      if (segmentLength < 7) throw new Error("The selected JPEG image is malformed.");
      const height = (bytes[offset + 3]! << 8) | bytes[offset + 4]!;
      const width = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      return assertBoundedRasterDimensions(width, height);
    }
    offset += segmentLength;
  }

  throw new Error("The selected JPEG image has no supported frame header.");
}

export function readBoundedRasterDimensions(bytes: Uint8Array, mimeType: string): RasterDimensions {
  if (mimeType === "image/jpeg") return jpegDimensions(bytes);
  if (mimeType !== "image/png") throw new Error("Unsupported local image format.");

  const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (
    bytes.length < 24 ||
    !pngSignature.every((value, index) => bytes[index] === value) ||
    bytes[12] !== 0x49 ||
    bytes[13] !== 0x48 ||
    bytes[14] !== 0x44 ||
    bytes[15] !== 0x52
  ) {
    throw new Error("The selected file is not a valid PNG image.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return assertBoundedRasterDimensions(view.getUint32(16), view.getUint32(20));
}
