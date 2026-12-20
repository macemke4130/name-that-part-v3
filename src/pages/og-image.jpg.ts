// The share image (og:image), built once at build time: 1200 × 630, the size
// link previews expect. Both photos of one part, side by side, like a round of
// the game. Written to dist/og-image.jpg.

import path from "node:path";
import type { APIRoute } from "astro";
import sharp from "sharp";

export const OG_IMAGE = { width: 1200, height: 630, alt: "Two photos of a small bicycle part: name that part!" };
const PHOTOS = ["PXL_20210930_221619580.jpg", "PXL_20210930_221627598.jpg"]; // Shimano Road Shroud Bolt
const GAP = 6;
const BACKGROUND = "#343239"; // --bg-color

export const GET: APIRoute = async () => {
  const half = (OG_IMAGE.width - GAP) / 2;
  const photos = await Promise.all(
    PHOTOS.map((file) =>
      sharp(path.resolve("src/assets/parts", file)).resize(half, OG_IMAGE.height, { fit: "cover" }).toBuffer(),
    ),
  );
  const image = await sharp({ create: { width: OG_IMAGE.width, height: OG_IMAGE.height, channels: 3, background: BACKGROUND } })
    .composite(photos.map((input, i) => ({ input, left: i * (half + GAP), top: 0 })))
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();
  return new Response(new Uint8Array(image), { headers: { "Content-Type": "image/jpeg" } });
};
