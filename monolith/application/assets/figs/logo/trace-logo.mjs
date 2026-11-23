#!/usr/bin/env node
// Re-trace the approved artwork into per-role vector paths (traced.json).
//
// The source PNG lives in ./source/. Pixels are classified against reference
// colours sampled from the artwork, split into connected components, assigned
// semantic roles by position, and traced with potrace. The result is what
// build-logo.mjs draws, so the logo's geometry is the artwork's geometry —
// head tilt, asymmetric eyes, page sweep and all — not a by-eye redraw.
//
// potrace is not a project dependency. Install it without touching manifests:
//   npm install --no-save potrace          # from application/
// or point TRACE_TOOLS at a directory whose node_modules contains it.
//
//   node assets/figs/logo/trace-logo.mjs   # from application/
//   node assets/figs/logo/build-logo.mjs
//   npm --prefix web run sync:logo

import { createRequire } from "node:module";
import { promisify } from "node:util";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const sharp = require("sharp");
let potrace;
try {
  potrace = require("potrace");
} catch {
  if (!process.env.TRACE_TOOLS) {
    console.error("potrace not found. Run: npm install --no-save potrace (or set TRACE_TOOLS)");
    process.exit(1);
  }
  potrace = createRequire(path.join(process.env.TRACE_TOOLS, "package.json"))("potrace");
}
const trace = promisify(potrace.trace);

const SRC = path.join(HERE, "source", "friendly-robot.png");
// Blur first: the source carries 8x8 blocking in its soft shadow, which would
// otherwise stair-step the classified head boundary. Crisp edges move <1px.
const { data, info } = await sharp(SRC).blur(2).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height, C = info.channels;

// Reference colours sampled from the artwork. The extra "shadow" refs keep the
// soft drop-shadow halo out of the head.
const REFS = [
  ["bg", 254, 254, 254],
  ["cream", 251, 248, 243],
  ["ink", 16, 47, 47],
  ["lime", 190, 246, 90],
  ["green", 84, 204, 104],
  ["shadow", 246, 244, 240],
  ["shadow", 252, 244, 244],
  ["shadow", 252, 252, 244],
];
const CLASS = { bg: 0, cream: 1, ink: 2, lime: 3, green: 4, shadow: 0 };

const label = new Uint8Array(W * H);
for (let i = 0; i < W * H; i++) {
  const r = data[i * C], g = data[i * C + 1], b = data[i * C + 2];
  let best = 0, bd = Infinity;
  for (let k = 0; k < REFS.length; k++) {
    const dr = r - REFS[k][1], dg = g - REFS[k][2], db = b - REFS[k][3];
    const d = dr * dr + dg * dg + db * db;
    if (d < bd) { bd = d; best = k; }
  }
  label[i] = CLASS[REFS[best][0]];
}

// Connected components (4-connectivity) per colour class.
function components(cls, minArea) {
  const seen = new Uint8Array(W * H);
  const out = [];
  const stack = new Int32Array(W * H);
  for (let start = 0; start < W * H; start++) {
    if (label[start] !== cls || seen[start]) continue;
    let sp = 0, area = 0;
    let x1 = W, y1 = H, x2 = 0, y2 = 0, sx = 0, sy = 0;
    stack[sp++] = start; seen[start] = 1;
    while (sp) {
      const p = stack[--sp];
      const x = p % W, y = (p / W) | 0;
      area++; sx += x; sy += y;
      if (x < x1) x1 = x; if (x > x2) x2 = x;
      if (y < y1) y1 = y; if (y > y2) y2 = y;
      if (x > 0 && label[p - 1] === cls && !seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1; }
      if (x < W - 1 && label[p + 1] === cls && !seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1; }
      if (y > 0 && label[p - W] === cls && !seen[p - W]) { seen[p - W] = 1; stack[sp++] = p - W; }
      if (y < H - 1 && label[p + W] === cls && !seen[p + W]) { seen[p + W] = 1; stack[sp++] = p + W; }
    }
    if (area >= minArea) out.push({ cls, area, x1, y1, x2, y2, cx: sx / area, cy: sy / area, seed: start });
  }
  return out;
}

const cream = components(1, 200);
const ink = components(2, 60);
const lime = components(3, 60);
const green = components(4, 200);

// --- role assignment: largest component wins each role ---------------------
const head = cream.sort((a, b) => b.area - a.area)[0];
const visor = ink.filter(c => c.cy < 0.52 * H).sort((a, b) => b.area - a.area)[0];
const roles = new Map();
const holder = new Map();
function assign(c, role) {
  if (!c) return;
  const old = holder.get(role);
  if (old && old.area >= c.area) return;
  if (old) roles.delete(old);
  holder.set(role, c);
  roles.set(c, role);
}
assign(head, "head");
assign(visor, "visor");
for (const c of ink) {
  if (c === visor) continue;
  if (c.cy < 0.34 * H) assign(c, "stem");
  else if (c.cy > 0.58 * H) assign(c, c.cx < W / 2 ? "handL" : "handR");
  else if (c.cx < head.x1 || c.cx > head.x2) assign(c, c.cx < W / 2 ? "earL" : "earR");
  else assign(c, "chin");
}
for (const c of lime) {
  if (c.cy < visor.y1 - 0.04 * H) assign(c, "ball");
  else if (c.cx > visor.x1 && c.cx < visor.x2 && c.cy > visor.y1 && c.cy < visor.y2) assign(c, c.cx < W / 2 ? "eyeL" : "eyeR");
  else assign(c, "pageL");
}
assign(green.sort((a, b) => b.area - a.area)[0], "pageR");

// Draw order: muffs and stem behind the head, visor and chin over it, eyes and
// ball over the visor, pages over the chin, fists over the pages.
const ORDER = ["earL", "earR", "stem", "head", "visor", "chin", "eyeL", "eyeR", "ball", "pageL", "pageR", "handL", "handR"];
const all = [...cream, ...ink, ...lime, ...green].filter(c => roles.has(c));
const byRole = new Map(all.map(c => [roles.get(c), c]));
for (const r of ORDER) if (!byRole.has(r)) throw new Error(`missing role ${r}`);

// --- trace each component --------------------------------------------------
async function traceComponent(c) {
  // Flood from the component's own origin pixel (its centroid can fall in a
  // hole, e.g. the head ring around the visor).
  const mask = new Uint8Array(W * H);
  const stack = new Int32Array(W * H);
  let sp = 0;
  stack[sp++] = c.seed; mask[c.seed] = 1;
  while (sp) {
    const p = stack[--sp];
    const x = p % W;
    if (x > 0 && label[p - 1] === c.cls && !mask[p - 1]) { mask[p - 1] = 1; stack[sp++] = p - 1; }
    if (x < W - 1 && label[p + 1] === c.cls && !mask[p + 1]) { mask[p + 1] = 1; stack[sp++] = p + 1; }
    if (p >= W && label[p - W] === c.cls && !mask[p - W]) { mask[p - W] = 1; stack[sp++] = p - W; }
    if (p < W * (H - 1) && label[p + W] === c.cls && !mask[p + W]) { mask[p + W] = 1; stack[sp++] = p + W; }
  }
  // Opening (erode then dilate) strips the 1-2px anti-aliasing rings that the
  // classifier appends to shapes, e.g. ink-on-white edges reading as green.
  const er = new Uint8Array(W * H);
  for (let p = W; p < W * (H - 1); p++) {
    const x = p % W;
    if (x === 0 || x === W - 1) continue;
    if (mask[p] && mask[p - 1] && mask[p + 1] && mask[p - W] && mask[p + W]) er[p] = 1;
  }
  mask.fill(0);
  for (let p = 0; p < W * H; p++) {
    if (!er[p]) continue;
    const x = p % W;
    mask[p] = 1;
    if (x > 0) mask[p - 1] = 1;
    if (x < W - 1) mask[p + 1] = 1;
    if (p >= W) mask[p - W] = 1;
    if (p < W * (H - 1)) mask[p + W] = 1;
  }
  // Fill enclosed holes so the head is a solid shape under the visor.
  const reach = new Uint8Array(W * H);
  sp = 0;
  for (let x = 0; x < W; x++) for (const p of [x, W * (H - 1) + x]) if (!mask[p] && !reach[p]) { reach[p] = 1; stack[sp++] = p; }
  for (let y = 0; y < H; y++) for (const p of [y * W, y * W + W - 1]) if (!mask[p] && !reach[p]) { reach[p] = 1; stack[sp++] = p; }
  while (sp) {
    const p = stack[--sp];
    const x = p % W;
    if (x > 0 && !mask[p - 1] && !reach[p - 1]) { reach[p - 1] = 1; stack[sp++] = p - 1; }
    if (x < W - 1 && !mask[p + 1] && !reach[p + 1]) { reach[p + 1] = 1; stack[sp++] = p + 1; }
    if (p >= W && !mask[p - W] && !reach[p - W]) { reach[p - W] = 1; stack[sp++] = p - W; }
    if (p < W * (H - 1) && !mask[p + W] && !reach[p + W]) { reach[p + W] = 1; stack[sp++] = p + W; }
  }
  for (let p = 0; p < W * H; p++) if (!mask[p] && !reach[p]) mask[p] = 1;
  // Dilate 1px so neighbouring parts overlap instead of leaving a seam.
  const dil = new Uint8Array(mask);
  for (let p = 0; p < W * H; p++) {
    if (!mask[p]) continue;
    const x = p % W;
    if (x > 0) dil[p - 1] = 1;
    if (x < W - 1) dil[p + 1] = 1;
    if (p >= W) dil[p - W] = 1;
    if (p < W * (H - 1)) dil[p + W] = 1;
  }
  const raw = Buffer.alloc(W * H * 4, 255);
  for (let p = 0; p < W * H; p++) if (dil[p]) { const i = p * 4; raw[i] = 0; raw[i + 1] = 0; raw[i + 2] = 0; }
  const png = await sharp(raw, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
  // The colour-class boundary wanders inside the artwork's soft shading;
  // blur + re-threshold turns that noise into a smooth curve.
  const soft = await sharp(png).blur(5).raw().toBuffer();
  const crisp = Buffer.alloc(W * H * 4, 255);
  for (let p = 0; p < W * H; p++) {
    if (soft[p * 4] < 128) { const i = p * 4; crisp[i] = 0; crisp[i + 1] = 0; crisp[i + 2] = 0; }
  }
  const png2 = await sharp(crisp, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
  const svg = await trace(png2, {
    threshold: 128, turdSize: 2, optCurve: true, optTolerance: 0.2,
    turnPolicy: "minority", alphaMax: 1, color: "#000000", background: "transparent",
  });
  const ds = [...svg.matchAll(/<path[^>]*d="([^"]+)"/g)].map(m => m[1]);
  return ds.join(" ");
}

const layers = [];
for (const role of ORDER) {
  const c = byRole.get(role);
  const d = await traceComponent(c);
  layers.push({ role, d, bbox: [c.x1, c.y1, c.x2, c.y2] });
  console.log("traced", role, d.length, "chars");
}

// --- fit into the 444x380 symbol box ---------------------------------------
const x1 = Math.min(...layers.map(l => l.bbox[0]));
const y1 = Math.min(...layers.map(l => l.bbox[1]));
const x2 = Math.max(...layers.map(l => l.bbox[2]));
const y2 = Math.max(...layers.map(l => l.bbox[3]));
const bw = x2 - x1, bh = y2 - y1;
const s = Math.min(444 / bw, 380 / bh);
const tx = (444 - bw * s) / 2 - x1 * s;
const ty = (380 - bh * s) / 2 - y1 * s;
await writeFile(path.join(HERE, "traced.json"), JSON.stringify({ source: { w: W, h: H }, bbox: [x1, y1, x2, y2], s, tx, ty, layers }), "utf8");
console.log("traced.json written", { bw, bh, s, tx, ty });