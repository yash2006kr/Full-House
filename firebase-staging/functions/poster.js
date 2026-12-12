import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { Jimp } from 'jimp';

const MAX_POSTER_EDGE = 800;

export async function slicePoster(bytes) {
  const raw = await Jimp.read(bytes);
  let image = raw;
  const maxDim = Math.max(raw.bitmap.width, raw.bitmap.height);
  if (maxDim < 4 || raw.bitmap.width * raw.bitmap.height > 20000000) {
    throw new Error('Unsupported poster dimensions');
  }
  if (maxDim > MAX_POSTER_EDGE) {
    image = raw.bitmap.width >= raw.bitmap.height
      ? raw.clone().resize({ w: MAX_POSTER_EDGE })
      : raw.clone().resize({ h: MAX_POSTER_EDGE });
  }
  const { width, height } = image.bitmap;
  if (width < 16 || height < 16) {
    throw new Error('Poster dimensions too small');
  }
  const tiles = [];
  const hashes = new Set();
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const x = Math.floor((col * width) / 4);
      const y = Math.floor((row * height) / 4);
      const w = Math.floor(((col + 1) * width) / 4) - x;
      const h = Math.floor(((row + 1) * height) / 4) - y;
      const piece = image.clone().crop({ x, y, w, h });
      const hash = createHash('sha256').update(piece.bitmap.data).digest('hex');
      if (hashes.has(hash)) {
        throw new Error('Poster contains identical tiles');
      }
      hashes.add(hash);
      tiles.push({
        id: randomUUID(),
        row,
        col,
        hash,
        bytes: await piece.getBuffer('image/png'),
      });
    }
  }
  return { tiles, width, height };
}

/**
 * Loads the official FULL HOUSE poster from assets/official-poster.jpg unchanged,
 * falling back to a generated 400x400 schematic only if the asset file is missing.
 */
export async function createDefaultPosterBuffer() {
  const officialUrl = new URL('./assets/official-poster.jpg', import.meta.url);
  if (existsSync(officialUrl)) {
    return readFile(officialUrl);
  }
  const size = 400;
  const img = new Jimp({ width: size, height: size, color: 0x003a48ff });
  const tilePalette = [
    0x004b59ff, 0x0b5d6eff, 0xd9ae39ff, 0x2e6f5eff,
    0x17364cff, 0xb88b1eff, 0x136a7aff, 0x8f3a42ff,
    0x275b4dff, 0xc7952eff, 0x003a48ff, 0x1c4b68ff,
    0xa84336ff, 0x235c50ff, 0xd9ae39ff, 0x0f4c5cff,
  ];
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const tileIdx = row * 4 + col;
      const baseColor = tilePalette[tileIdx];
      const accent = tileIdx % 2 === 0 ? 0xfff4dfff : 0xd9ae39ff;
      const x0 = col * 100;
      const y0 = row * 100;
      for (let py = 0; py < 100; py++) {
        for (let px = 0; px < 100; px++) {
          let c = baseColor;
          if (px < 4 || py < 4 || px > 95 || py > 95) {
            c = 0xfff4dfff;
          } else if (Math.abs(px - py) < 5 && tileIdx % 3 === 0) {
            c = accent;
          } else if ((px - 50) * (px - 50) + (py - 50) * (py - 50) < (12 + tileIdx) * (12 + tileIdx)) {
            c = accent;
          }
          // Unique per-tile bar code bits near top-left so pixel SHA-256 is 100% unique
          if (py >= 10 && py <= 18 && px >= 12 && px <= 12 + (tileIdx + 1) * 4) {
            c = 0x17364cff;
          }
          img.setPixelColor(c, x0 + px, y0 + py);
        }
      }
    }
  }
  return img.getBuffer('image/png');
}
