import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readJpeg } from "./jpeg.ts";

const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body];
const sof = (width: number, height: number) => segment(0xc0, [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3]);
const jpeg = (...segments: number[][]) => Uint8Array.from([0xff, 0xd8, ...segments.flat(), 0xff, 0xd9]);

describe("readJpeg", () => {
  it("reads the size of a JPEG without metadata", () => {
    assert.deepEqual(readJpeg(jpeg(segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0]), sof(1600, 1200))), { width: 1600, height: 1200, metadata: false });
  });

  it("notices Exif metadata", () => {
    assert.equal(readJpeg(jpeg(segment(0xe1, [0x45, 0x78, 0x69, 0x66, 0, 0]), sof(800, 600)))?.metadata, true);
  });

  it("refuses what isn't a whole JPEG", () => {
    assert.equal(readJpeg(Uint8Array.from([0x89, 0x50, 0x4e, 0x47])), null);
    assert.equal(readJpeg(jpeg(sof(800, 600)).subarray(0, 10)), null);
    assert.equal(readJpeg(jpeg(segment(0xe0, [1, 2, 3]))), null);
  });
});
