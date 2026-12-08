import path from 'node:path';
import fs from 'node:fs';
import { Jimp } from 'jimp';
import { config } from './config.js';
import { randomOpaqueToken } from './security.js';

export interface SplitFragmentAsset {
  slotIndex: number;
  opaqueId: string;
  assetPath: string;
}

function drawRect(img: InstanceType<typeof Jimp>, x: number, y: number, w: number, h: number, rgba: number): void {
  const xEnd = Math.min(img.width, Math.max(0, x + w));
  const yEnd = Math.min(img.height, Math.max(0, y + h));
  const xStart = Math.max(0, x);
  const yStart = Math.max(0, y);
  for (let py = yStart; py < yEnd; py++) {
    for (let px = xStart; px < xEnd; px++) {
      img.setPixelColor(rgba, px, py);
    }
  }
}

function drawStrokeRect(img: InstanceType<typeof Jimp>, x: number, y: number, w: number, h: number, thickness: number, rgba: number): void {
  drawRect(img, x, y, w, thickness, rgba);
  drawRect(img, x, y + h - thickness, w, thickness, rgba);
  drawRect(img, x, y, thickness, h, rgba);
  drawRect(img, x + w - thickness, y, thickness, h, rgba);
}

function drawCircle(img: InstanceType<typeof Jimp>, cx: number, cy: number, radius: number, rgba: number, ringOnly = false, ringThickness = 4): void {
  const r2 = radius * radius;
  const innerR2 = Math.max(0, radius - ringThickness) ** 2;
  for (let py = Math.max(0, cy - radius); py <= Math.min(img.height - 1, cy + radius); py++) {
    for (let px = Math.max(0, cx - radius); px <= Math.min(img.width - 1, cx + radius); px++) {
      const d2 = (px - cx) ** 2 + (py - cy) ** 2;
      if (d2 <= r2 && (!ringOnly || d2 >= innerR2)) {
        img.setPixelColor(rgba, px, py);
      }
    }
  }
}

/**
 * Generates an unmistakable, visually distinct 800x1000 FULL HOUSE festive crest poster
 * using Deep Teal (#003A48 / #004B59), Warm Ivory (#FFF4DF), and Gold (#D9AE39)
 * so every 4x4 fragment has unique visual alignment cues across edges.
 */
export async function generateDefaultPosterBuffer(): Promise<Buffer> {
  const width = 800;
  const height = 1000;
  const img = new Jimp({ width, height, color: 0x003a48ff });

  // Deep teal subtle lattice
  for (let x = 0; x < width; x += 40) {
    drawRect(img, x, 0, 1, height, 0x0a5363ff);
  }
  for (let y = 0; y < height; y += 40) {
    drawRect(img, 0, y, width, 1, 0x0a5363ff);
  }

  // Outer gold & cream institutional frame
  drawStrokeRect(img, 24, 24, width - 48, height - 48, 8, 0xd9ae39ff);
  drawStrokeRect(img, 44, 44, width - 88, height - 88, 3, 0xfff4dfff);

  // Distinct asymmetric corner ornaments for clear visual orientation
  drawCircle(img, 76, 76, 28, 0xd9ae39ff, true, 6);
  drawCircle(img, width - 76, 76, 28, 0xfff4dfff, true, 6);
  drawCircle(img, 76, height - 76, 28, 0x2e6f5eff, false);
  drawCircle(img, width - 76, height - 76, 28, 0xd9ae39ff, false);

  // Top gold ribbon banner
  drawRect(img, 120, 66, 560, 26, 0xd9ae39ff);
  drawRect(img, 180, 108, 440, 12, 0xfff4dfff);

  // Asymmetric festive branches & ribbons connecting outer frame to center medallion
  const ribbons = [
    { x: 90, y: 200, w: 180, h: 12, c: 0xd9ae39ff },
    { x: 260, y: 200, w: 12, h: 160, c: 0xd9ae39ff },
    { x: 530, y: 180, w: 180, h: 12, c: 0xfff4dfff },
    { x: 530, y: 180, w: 12, h: 180, c: 0xfff4dfff },
    { x: 80, y: 430, w: 140, h: 14, c: 0x2e6f5eff },
    { x: 580, y: 450, w: 140, h: 14, c: 0xd9ae39ff },
    { x: 100, y: 650, w: 170, h: 12, c: 0xfff4dfff },
    { x: 260, y: 580, w: 12, h: 180, c: 0xfff4dfff },
    { x: 530, y: 660, w: 190, h: 12, c: 0xd9ae39ff },
    { x: 530, y: 580, w: 12, h: 170, c: 0xd9ae39ff },
    { x: 130, y: 830, w: 540, h: 16, c: 0xd9ae39ff },
    { x: 210, y: 868, w: 380, h: 10, c: 0xfff4dfff },
  ];
  for (const r of ribbons) {
    drawRect(img, r.x, r.y, r.w, r.h, r.c);
  }

  // Central cream & gold Full House emblem
  drawRect(img, 240, 320, 320, 360, 0xfff4dfff);
  drawStrokeRect(img, 240, 320, 320, 360, 8, 0xd9ae39ff);
  drawStrokeRect(img, 264, 344, 272, 312, 4, 0x17364cff);

  // Concentric holiday medallion
  drawCircle(img, 400, 500, 96, 0x004b59ff, true, 10);
  drawCircle(img, 400, 500, 64, 0xd9ae39ff, true, 8);
  drawCircle(img, 400, 500, 30, 0x17364cff, false);

  // Asymmetric diagonal crossbars for unmistakable tile rotation/placement
  for (let i = -80; i <= 80; i++) {
    drawRect(img, 400 + i - 4, 500 + i - 4, 8, 8, 0xd9ae39ff);
    drawRect(img, 400 + i - 4, 500 - i - 4, 8, 8, 0x004b59ff);
  }

  // Edge registration blocks
  drawRect(img, 60, 290, 48, 48, 0xd9ae39ff);
  drawRect(img, 692, 290, 48, 48, 0xfff4dfff);
  drawRect(img, 60, 720, 48, 48, 0x2e6f5eff);
  drawRect(img, 692, 720, 48, 48, 0x17364cff);

  return img.getBuffer('image/png');
}

/**
 * Splits a poster image buffer into 16 equal rectangular fragments (4 rows x 4 cols)
 * preserving full artwork without cropping. Writes PNG files with opaque names.
 */
export async function splitPosterIntoFragments(posterBuffer: Buffer, eventSlug: string): Promise<{
  posterPath: string;
  width: number;
  height: number;
  fragments: SplitFragmentAsset[];
}> {
  const image = await Jimp.read(posterBuffer);
  const fullW = image.width;
  const fullH = image.height;

  const posterFilename = `${eventSlug}-poster-${Date.now()}.png`;
  const posterPath = path.join(config.postersDir, posterFilename);
  const fullPng = await image.getBuffer('image/png');
  fs.writeFileSync(posterPath, fullPng);

  const cellW = Math.floor(fullW / 4);
  const cellH = Math.floor(fullH / 4);
  const fragments: SplitFragmentAsset[] = [];

  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const slotIndex = row * 4 + col;
      const x = col * cellW;
      const y = row * cellH;
      const w = col === 3 ? fullW - x : cellW;
      const h = row === 3 ? fullH - y : cellH;

      const slice = image.clone().crop({ x, y, w, h });
      const opaqueId = `frag_${randomOpaqueToken(10)}`;
      const fragFilename = `${opaqueId}.png`;
      const assetPath = path.join(config.fragmentsDir, fragFilename);
      const fragBuf = await slice.getBuffer('image/png');
      fs.writeFileSync(assetPath, fragBuf);

      fragments.push({
        slotIndex,
        opaqueId,
        assetPath: fragFilename,
      });
    }
  }

  return { posterPath: posterFilename, width: fullW, height: fullH, fragments };
}
