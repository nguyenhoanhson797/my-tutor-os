#!/usr/bin/env node

/**
 * Generates the four 16 px monochrome tray icons the update UI uses:
 *   update-neutral.png  idle, no update state
 *   update-download.png an update is available or downloading
 *   update-ready.png    verified and waiting for a restart
 *   update-alert.png    a check or download failed
 *
 * No dependencies: PNG chunks are written by hand so the icons can be
 * regenerated anywhere. Run from desktop/: node scripts/make-update-icons.mjs
 */

import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SIZE = 16;

const COLORS = {
  neutral: [156, 163, 175, 255], // grey
  download: [59, 130, 246, 255], // blue
  ready: [34, 197, 94, 255], // green
  alert: [239, 68, 68, 255], // red
};

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeData = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeData));
  return Buffer.concat([length, typeData, crc]);
}

function encodePng(pixels) {
  const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
  for (let y = 0; y < SIZE; y += 1) {
    const rowStart = y * (SIZE * 4 + 1);
    raw[rowStart] = 0; // filter: none
    pixels.copy(raw, rowStart + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // colour type: RGBA
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function makeCanvas() {
  return Buffer.alloc(SIZE * SIZE * 4);
}

function setPixel(pixels, x, y, color) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
  const index = (y * SIZE + x) * 4;
  pixels[index] = color[0];
  pixels[index + 1] = color[1];
  pixels[index + 2] = color[2];
  pixels[index + 3] = color[3];
}

function stroke(pixels, x0, y0, x1, y1, color, thickness = 2) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let step = 0; step <= steps; step += 1) {
    const t = steps === 0 ? 0 : step / steps;
    const x = Math.round(x0 + (x1 - x0) * t);
    const y = Math.round(y0 + (y1 - y0) * t);
    for (let dx = 0; dx < thickness; dx += 1) {
      for (let dy = 0; dy < thickness; dy += 1) setPixel(pixels, x + dx, y + dy, color);
    }
  }
}

function circleOutline(pixels, cx, cy, radius, color) {
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const distance = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (distance >= radius - 0.9 && distance <= radius + 0.9) setPixel(pixels, x, y, color);
    }
  }
}

const neutral = makeCanvas();
circleOutline(neutral, 8, 8, 5.6, COLORS.neutral);

const download = makeCanvas();
stroke(download, 7, 3, 7, 8, COLORS.download, 2);
stroke(download, 4, 8, 11, 8, COLORS.download, 1);
stroke(download, 5, 9, 9, 9, COLORS.download, 1);
stroke(download, 6, 10, 8, 10, COLORS.download, 1);
stroke(download, 7, 11, 7, 11, COLORS.download, 1);

const ready = makeCanvas();
stroke(ready, 4, 8, 6, 11, COLORS.ready, 2);
stroke(ready, 6, 11, 12, 5, COLORS.ready, 2);

const alert = makeCanvas();
stroke(alert, 7, 3, 7, 8, COLORS.alert, 2);
stroke(alert, 7, 11, 7, 12, COLORS.alert, 2);

const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "icons");
mkdirSync(outDir, { recursive: true });
writeFileSync(path.join(outDir, "update-neutral.png"), encodePng(neutral));
writeFileSync(path.join(outDir, "update-download.png"), encodePng(download));
writeFileSync(path.join(outDir, "update-ready.png"), encodePng(ready));
writeFileSync(path.join(outDir, "update-alert.png"), encodePng(alert));
process.stdout.write(`wrote 4 icons to ${outDir}\n`);
