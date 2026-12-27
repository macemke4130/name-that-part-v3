// Reads just enough of a JPEG to check an uploaded photo without an image
// library (sharp isn't installed on Heroku): its size, and whether it still
// carries camera metadata. Photos re-encoded by a browser canvas have none.

export type JpegInfo = { width: number; height: number; metadata: boolean };

/** null if the bytes aren't a complete baseline or progressive JPEG. */
export function readJpeg(bytes: Uint8Array): JpegInfo | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return null;

  let metadata = false;
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    if (marker === 0xff) {
      offset++; // fill byte
      continue;
    }
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (length < 2 || offset + 2 + length > bytes.length) return null;
    const segment = bytes.subarray(offset + 4, offset + 2 + length);

    // APP1 holds Exif (camera, GPS location) and XMP.
    if (marker === 0xe1) metadata = true;
    // Start of frame (SOF0–SOF15, except DHT, JPG and DAC): precision, height, width.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (segment.length < 5) return null;
      const height = (segment[1] << 8) | segment[2];
      const width = (segment[3] << 8) | segment[4];
      return width && height ? { width, height, metadata } : null;
    }
    if (marker === 0xda) return null; // image data before any frame header
    offset += 2 + length;
  }
  return null;
}
