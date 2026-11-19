#!/usr/bin/env node
// Build the myTutorOS mark: an agent reading a book.
//
// The geometry is NOT hand-drawn: it is traced from the approved artwork
// (source/friendly-robot.png) by trace-logo.mjs into traced.json — one vector
// path per part, in draw order, in source-pixel coordinates. This generator
// only fits those paths into the symbol box and paints them, so the head tilt,
// the asymmetric happy eyes, the page sweep and the fist shapes are exactly
// the artwork's.
//
// Two palettes are available so the same drawing can ship either in the
// artwork's own colours or in Pop's:
//
//   LOGO_PALETTE=mockup  node assets/figs/logo/build-logo.mjs
//   LOGO_PALETTE=pop     node assets/figs/logo/build-logo.mjs   (default)
//
// LOGO_OUT=<dir> writes elsewhere, which is how a variant is previewed without
// touching the committed assets.
//
// Emits (color / dark / black / white) x (logo / word / full) + favicon.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.LOGO_OUT ? path.resolve(process.env.LOGO_OUT) : HERE;
const PALETTE = process.env.LOGO_PALETTE === "mockup" ? "mockup" : "pop";

// --- palettes --------------------------------------------------------------
const P = {
  pop: {
    ink: "#060606", // ink
    head: "#eeeffa", // surfaceMuted, so the head reads on a white page
    light: "#feb4f7", // brand
    dark: "#8248cc", // violet
    darkInk: "#c9c4d0", // frame on dark surfaces
    darkVisor: "#201d26", // surface
    darkHead: "#f5f3f7", // text
    darkLight: "#f5b3dc",
    darkDark: "#cdb8ff",
    word: "#060606",
    wordDark: "#f5f3f7",
  },
  mockup: {
    ink: "#0f3b33",
    head: "#f7f5ee",
    light: "#b7f04b",
    dark: "#3ecd75",
    darkInk: "#8fb3a9",
    darkVisor: "#0b2b25",
    darkHead: "#f7f5ee",
    darkLight: "#c6ff5e",
    darkDark: "#45dd80",
    word: "#0f3b33",
    wordDark: "#f7f5ee",
  },
}[PALETTE];

const MONO_BLACK = "#060606";
const MONO_WHITE = "#ffffff";

// --- the traced artwork ----------------------------------------------------
const traced = JSON.parse(await readFile(path.join(HERE, "traced.json"), "utf8"));
const { s, tx, ty, bbox, layers } = traced;
const byRole = Object.fromEntries(layers.map(l => [l.role, l]));

// Which palette slot paints each traced part.
const SLOT = {
  earL: "frame", earR: "frame", stem: "frame", handL: "frame", handR: "frame",
  visor: "visor", chin: "visor",
  head: "head",
  eyeL: "light", eyeR: "light", ball: "light", pageL: "light",
  pageR: "dark",
};

// Source pixels -> the 444x380 symbol box.
const XF = `translate(${tx} ${ty}) scale(${s})`;

function palette(set) {
  if (set === "dark") {
    return { frame: P.darkInk, visor: P.darkVisor, head: P.darkHead, light: P.darkLight, dark: P.darkDark };
  }
  return { frame: P.ink, visor: P.ink, head: P.head, light: P.light, dark: P.dark };
}

// Layer order comes from traced.json: muffs and stem behind the head, visor and
// chin over it, eyes and ball over the visor, pages over the chin, fists last.
function figure(p) {
  return layers.map(l => `<path d="${l.d}" fill="${p[SLOT[l.role]]}"/>`).join("\n      ");
}

// A single ink cannot separate the head from the visor by fill, so the detail
// is cut out of the silhouette: the eyes become holes, and rings around the
// head, visor, chin and fists plus the spine line separate the merged shapes.
// The mask lives in source-pixel space, inside the same transform as the paths.
function monoMask() {
  const [x1, y1, x2, y2] = bbox;
  const mx = x1 - 10, my = y1 - 10, mw = x2 - x1 + 20, mh = y2 - y1 + 20;
  const spineX = (byRole.pageL.bbox[2] + byRole.pageR.bbox[0]) / 2;
  const py1 = byRole.pageL.bbox[1], py2 = byRole.pageL.bbox[3];
  const spineY1 = py1 + 0.42 * (py2 - py1);
  return `<mask id="mono-cut" maskUnits="userSpaceOnUse" x="${mx}" y="${my}" width="${mw}" height="${mh}">
      <rect x="${mx}" y="${my}" width="${mw}" height="${mh}" fill="#ffffff"/>
      <path d="${byRole.eyeL.d}" fill="#000000"/>
      <path d="${byRole.eyeR.d}" fill="#000000"/>
      <path d="${byRole.head.d}" fill="none" stroke="#000000" stroke-width="6"/>
      <path d="${byRole.visor.d}" fill="none" stroke="#000000" stroke-width="9"/>
      <path d="${byRole.chin.d}" fill="none" stroke="#000000" stroke-width="6"/>
      <path d="${byRole.handL.d}" fill="none" stroke="#000000" stroke-width="6"/>
      <path d="${byRole.handR.d}" fill="none" stroke="#000000" stroke-width="6"/>
      <path d="M${spineX} ${spineY1}L${spineX} ${py2}" fill="none" stroke="#000000" stroke-width="6"/>
    </mask>`;
}

function monoFigure(colour) {
  const paths = layers.map(l => `<path d="${l.d}" fill="${colour}"/>`).join("\n      ");
  return `<g mask="url(#mono-cut)">
      ${paths}
    </g>`;
}

function mark(set) {
  if (set === "black" || set === "white") {
    return `<defs>${monoMask()}</defs>
    <g transform="${XF}">${monoFigure(set === "black" ? MONO_BLACK : MONO_WHITE)}</g>`;
  }
  return `<g transform="${XF}">${figure(palette(set))}</g>`;
}

// --- favicon ---------------------------------------------------------------
// The same traced drawing, fitted to a 200x200 icon box with a 4px margin. No
// tile and no redraw: the icon is the mark, so it cannot drift from it.
const bw = bbox[2] - bbox[0], bh = bbox[3] - bbox[1];
const fs = Math.min(192 / bw, 192 / bh);
const ftx = (200 - bw * fs) / 2 - bbox[0] * fs;
const fty = (200 - bh * fs) / 2 - bbox[1] * fs;

function faviconMark() {
  return `<g transform="translate(${ftx} ${fty}) scale(${fs})">${figure(palette("color"))}</g>`;
}

// --- the wordmark ----------------------------------------------------------
// The approved Plus Jakarta Sans ExtraBold outlines, reused unchanged. The
// "OS" gradient runs from the mark's light accent to its dark accent.
const wordSource = await readFile(path.join(HERE, "color-word.svg"), "utf8");
const [wordMyTutor, wordOs] = [...wordSource.matchAll(/<path[^>]*d="([^"]+)"/g)].map(m => m[1]);

const OS_GRADIENT = {
  color: `<linearGradient id="mto-os" gradientUnits="userSpaceOnUse" x1="1363" y1="0" x2="1665" y2="0"><stop offset="0" stop-color="${P.light}"/><stop offset="0.5" stop-color="${PALETTE === "pop" ? "#d95ecb" : "#7ae45f"}"/><stop offset="1" stop-color="${P.dark}"/></linearGradient>`,
  dark: `<linearGradient id="mto-os" gradientUnits="userSpaceOnUse" x1="1363" y1="0" x2="1665" y2="0"><stop offset="0" stop-color="${P.darkLight}"/><stop offset="0.5" stop-color="${PALETTE === "pop" ? "#eeb2ee" : "#93f06a"}"/><stop offset="1" stop-color="${P.darkDark}"/></linearGradient>`,
};

function wordHeadColour(set) {
  if (set === "black") return MONO_BLACK;
  if (set === "white") return MONO_WHITE;
  if (set === "dark") return P.wordDark;
  return P.word;
}

// --- emitters --------------------------------------------------------------
const SYMBOL = { x: 105, y: 204, w: 444, h: 380 };

function symbolSvg(set) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${SYMBOL.x} ${SYMBOL.y} ${SYMBOL.w} ${SYMBOL.h}" width="${SYMBOL.w}" height="${SYMBOL.h}" role="img" aria-label="myTutorOS">
  <g transform="translate(${SYMBOL.x} ${SYMBOL.y})">
    ${mark(set)}
  </g>
</svg>
`;
}

function wordSvg(set) {
  const solid = set === "black" || set === "white";
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="540 324 1130 215" width="1130" height="215" role="img" aria-label="myTutorOS">
  <defs>${solid ? "" : OS_GRADIENT[set]}</defs>
  <path fill="${wordHeadColour(set)}" d="${wordMyTutor}"/>
  <path fill="${solid ? wordHeadColour(set) : "url(#mto-os)"}" d="${wordOs}"/>
</svg>
`;
}

function fullSvg(set) {
  const solid = set === "black" || set === "white";
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${SYMBOL.x} ${SYMBOL.y} 1565 ${SYMBOL.h}" width="1565" height="${SYMBOL.h}" role="img" aria-label="myTutorOS">
  <defs>${solid ? "" : OS_GRADIENT[set]}</defs>
  <g transform="translate(${SYMBOL.x} ${SYMBOL.y})">
    ${mark(set)}
  </g>
  <path fill="${wordHeadColour(set)}" d="${wordMyTutor}"/>
  <path fill="${solid ? wordHeadColour(set) : "url(#mto-os)"}" d="${wordOs}"/>
</svg>
`;
}

// --- write -----------------------------------------------------------------
const outputs = {};
for (const set of ["color", "dark", "black", "white"]) {
  outputs[`${set}-logo`] = symbolSvg(set);
  outputs[`${set}-word`] = wordSvg(set);
  outputs[`${set}-full`] = fullSvg(set);
}
outputs["favicon-symbol"] = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200" role="img" aria-label="myTutorOS">
  ${faviconMark()}
</svg>
`;

await mkdir(OUT, { recursive: true });
for (const [name, svg] of Object.entries(outputs)) {
  await writeFile(path.join(OUT, `${name}.svg`), svg, "utf8");
}

const RASTER_WIDTH = { logo: 1600, word: 2400, full: 3200, favicon: 1024 };
for (const [name, svg] of Object.entries(outputs)) {
  const kind = name.includes("word") ? "word" : name.includes("favicon") ? "favicon" : "logo";
  const png = await sharp(Buffer.from(svg), { density: 400 })
    .resize({ width: RASTER_WIDTH[kind] })
    .png()
    .toBuffer();
  await writeFile(path.join(OUT, `${name}.png`), png);
  const meta = await sharp(png).metadata();
  console.log(`${name}.png ${meta.width}x${meta.height}`);
}

console.log(`mark built (${PALETTE}, traced geometry)`);