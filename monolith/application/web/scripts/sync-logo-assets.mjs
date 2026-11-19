#!/usr/bin/env node
// Run from the source checkout: npm --prefix web run sync:logo
// sharp is installed with Next.js. Keep the approved source images untouched.
import { copyFile, mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoot = path.resolve(webRoot, "../assets/figs/logo");
const publicRoot = path.join(webRoot, "public");
const targetRoot = path.join(publicRoot, "brand");
await mkdir(targetRoot, { recursive: true });

// Imagegen exports contain large transparent margins and a few nearly invisible
// pixels. Bound the visible artwork, but retain its original alpha and colors.
async function artwork(source) {
  const { data, info } = await sharp(source).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let left = info.width, top = info.height, right = -1, bottom = -1;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * info.channels + info.channels - 1] <= 32) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < left) throw new Error(`No visible logo in ${source}`);
  left = Math.max(0, left - 4);
  top = Math.max(0, top - 4);
  right = Math.min(info.width - 1, right + 4);
  bottom = Math.min(info.height - 1, bottom + 4);
  return sharp(source).extract({ left, top, width: right - left + 1, height: bottom - top + 1 });
}

for (const color of ["color", "black", "white", "dark"]) {
  for (const kind of ["logo", "word", "full"]) {
    const name = `${color}-${kind}.png`;
    const pipeline = await artwork(path.join(sourceRoot, name));
    if (kind === "logo") {
      pipeline.resize(512, 512, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } });
    } else {
      pipeline.resize({ width: kind === "word" ? 1200 : 1600, withoutEnlargement: true });
    }
    const info = await pipeline.png().toFile(path.join(targetRoot, name));
    console.log(`${name}: ${info.width} × ${info.height}`);
  }
}

// Keep old URLs useful for images embedded in already-saved notes/documents.
for (const [alias, source] of Object.entries({
  "logo.png": "color-logo.png",
  "logo_black.png": "black-logo.png",
  "banner.png": "color-word.png",
  "logo-ver2.png": "color-logo.png",
})) {
  await copyFile(path.join(targetRoot, source), path.join(publicRoot, alias));
}

// The SVG sources are already tightly framed and need no processing.
for (const name of (await readdir(sourceRoot)).filter((file) => file.endsWith(".svg"))) {
  await copyFile(path.join(sourceRoot, name), path.join(targetRoot, name));
}

const transparent = { r: 0, g: 0, b: 0, alpha: 0 };
async function squarePng(source, size) {
  const pipeline = await artwork(path.join(sourceRoot, source));
  return pipeline.resize(size, size, { fit: "contain", background: transparent }).png().toBuffer();
}

const favicons = {};
for (const size of [16, 32, 48]) favicons[size] = await squarePng("favicon-symbol.png", size);
await writeFile(path.join(targetRoot, "favicon-16x16.png"), favicons[16]);
await writeFile(path.join(targetRoot, "favicon-32x32.png"), favicons[32]);

// ICO entries may hold PNG data directly; sharp cannot write .ico itself.
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, index) => {
    const entry = 6 + 16 * index;
    header.writeUInt8(size, entry);
    header.writeUInt8(size, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(data.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map(({ data }) => data)]);
}
await writeFile(
  path.join(publicRoot, "favicon.ico"),
  ico([16, 32, 48].map((size) => ({ size, data: favicons[size] }))),
);

// Installable-app icons. The "any" icons keep a transparent margin so the OS does
// not show the symbol edge to edge.
for (const size of [192, 512]) {
  await sharp({ create: { width: size, height: size, channels: 4, background: transparent } })
    .composite([{ input: await squarePng("color-logo.png", Math.round(size * 0.8)), gravity: "center" }])
    .png()
    .toFile(path.join(targetRoot, `icon-${size}.png`));
}

// Maskable icons are cropped to a circle or squircle, so the symbol stays inside
// the central 80% safe zone on an opaque background.
await sharp({ create: { width: 512, height: 512, channels: 4, background: "#ffffff" } })
  .composite([{ input: await squarePng("color-logo.png", 280), gravity: "center" }])
  .png()
  .toFile(path.join(targetRoot, "icon-maskable-512.png"));

// iOS renders transparent touch icons on black, so place the symbol on white.
const white = "#ffffff";
const appleIcon = await artwork(path.join(sourceRoot, "color-logo.png"));
await appleIcon
  .flatten({ background: white })
  .resize(148, 148, { fit: "contain", background: white })
  .extend({ top: 16, bottom: 16, left: 16, right: 16, background: white })
  .png()
  .toFile(path.join(targetRoot, "apple-touch-icon.png"));

for (const name of ["favicon-16x16.png", "favicon-32x32.png", "apple-touch-icon.png"]) {
  await copyFile(path.join(targetRoot, name), path.join(publicRoot, name));
}
