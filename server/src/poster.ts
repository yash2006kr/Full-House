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
 * Generates an unmistakable, visually distinct 800x1000 schematic poster
 * where every 4x4 cell has unique circuit/geometric features so teams can
 * genuinely reconstruct it visually without ambiguity.
 */
export async function generateDefaultPosterBuffer(): Promise<Buffer> {
  const width = 800;
  const height = 1000;
  const img = new Jimp({ width, height, color: 0x080712ff });

  // Subtle background grid
  for (let x = 0; x < width; x += 40) {
    drawRect(img, x, 0, 1, height, 0x1e1a36ff);
  }
  for (let y = 0; y < height; y += 40) {
    drawRect(img, 0, y, width, 1, 0x1e1a36ff);
  }

  // Outer cyber frame
  drawStrokeRect(img, 24, 24, width - 48, height - 48, 6, 0x2cffc6ff);
  drawStrokeRect(img, 42, 42, width - 84, height - 84, 3, 0x8b5cf6ff);

  // Corner registration targets (distinct colors per corner for visual orientation)
  drawCircle(img, 76, 76, 28, 0x2cffc6ff, true, 6);
  drawCircle(img, width - 76, 76, 28, 0xff5c8aff, true, 6);
  drawCircle(img, 76, height - 76, 28, 0xffc857ff, true, 6);
  drawCircle(img, width - 76, height - 76, 28, 0x8b5cf6ff, true, 6);

  // Top header schematic bars
  drawRect(img, 140, 62, 520, 16, 0x2cffc6ff);
  drawRect(img, 190, 92, 420, 10, 0x8b5cf6ff);
  drawRect(img, 240, 114, 320, 6, 0xff5c8aff);

  // Asymmetric circuit traces connecting outer perimeter to center core
  const traceSpecs = [
    { x: 90, y: 200, w: 180, h: 10, c: 0x2cffc6ff },
    { x: 260, y: 200, w: 10, h: 160, c: 0x2cffc6ff },
    { x: 530, y: 180, w: 180, h: 10, c: 0xff5c8aff },
    { x: 530, y: 180, w: 10, h: 180, c: 0xff5c8aff },
    { x: 80, y: 420, w: 140, h: 12, c: 0xffc857ff },
    { x: 580, y: 450, w: 140, h: 12, c: 0x8b5cf6ff },
    { x: 100, y: 650, w: 170, h: 10, c: 0x8b5cf6ff },
    { x: 260, y: 580, w: 10, h: 180, c: 0x8b5cf6ff },
    { x: 530, y: 660, w: 190, h: 10, c: 0x2cffc6ff },
    { x: 530, y: 580, w: 10, h: 170, c: 0x2cffc6ff },
    { x: 130, y: 830, w: 540, h: 12, c: 0xffc857ff },
    { x: 210, y: 865, w: 380, h: 8, c: 0x2cffc6ff },
  ];
  for (const t of traceSpecs) {
    drawRect(img, t.x, t.y, t.w, t.h, t.c);
  }

  // Central Project X core reactor (spans middle 2x2 quadrants asymmetrically)
  drawRect(img, 240, 320, 320, 360, 0x100e1fff);
  drawStrokeRect(img, 240, 320, 320, 360, 6, 0x8b5cf6ff);
  drawStrokeRect(img, 264, 344, 272, 312, 3, 0x2cffc6ff);

  // Inner concentric emblem
  drawCircle(img, 400, 500, 96, 0x2cffc6ff, true, 8);
  drawCircle(img, 400, 500, 64, 0xff5c8aff, true, 6);
  drawCircle(img, 400, 500, 30, 0xffc857ff, false);

  // Diagonal X arms inside core for unmistakable directional alignment
  for (let i = -80; i <= 80; i++) {
    drawRect(img, 400 + i - 4, 500 + i - 4, 8, 8, 0xf4f2ffff);
    drawRect(img, 400 + i - 4, 500 - i - 4, 8, 8, 0x2cffc6ff);
  }

  // Unique quadrant badges on edges so no two edge tiles look identical
  drawRect(img, 60, 290, 48, 48, 0x2cffc6ff);
  drawRect(img, 692, 290, 48, 48, 0xff5c8aff);
  drawRect(img, 60, 720, 48, 48, 0xffc857ff);
  drawRect(img, 692, 720, 48, 48, 0x8b5cf6ff);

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

  // Save full original poster privately on server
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
      // Preserve remainder pixels on outer edges so zero artwork is lost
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
