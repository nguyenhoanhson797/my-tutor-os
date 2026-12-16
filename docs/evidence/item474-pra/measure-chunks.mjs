import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const WEB_ROOT = "D:/temp/opencode/mtos-474-pra/monolith/application/web";
const CHUNKS_DIR = path.join(WEB_ROOT, ".next", "static", "chunks");
const OUT = "D:/temp/opencode/mtos-474-pra/docs/evidence/item474-pra/chunk-metrics.json";

const BASELINE = {
  note: "Measured on the pre-PR-A production build (dispatch baseline): General settings static extra vs the shell baseline.",
  extraRawKb: 836.1,
  extraGzipKb: 259.8,
  richCodeBlockLazyChunkRawKb: 621.6,
  richCodeBlockLazyChunkGzipKb: 222.0,
  generalPageExtraRawKb: 214.5,
  generalPageExtraGzipKb: 37.8,
  targetExtraRawKb: 100,
};

function kb(bytes) {
  return Math.round((bytes / 1024) * 10) / 10;
}

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith(".js")) out.push(full);
  }
  return out;
}

const files = walk(CHUNKS_DIR);
const rows = files.map((file) => {
  const raw = fs.readFileSync(file);
  const text = raw.toString("utf8");
  return {
    file: path.relative(CHUNKS_DIR, file).split(path.sep).join("/"),
    rawBytes: raw.length,
    gzipBytes: zlib.gzipSync(raw).length,
    hasRichCodeBlock: text.includes("md-code-block__code"),
    hasPrismLightRegister: text.includes("registerLanguage"),
    isThemeStyleChunk:
      text.includes('pre[class*="language-"]') && text.length < 30000,
    themeMarkerCount: (text.match(/pre\[class\*="language-"\]/g) || []).length,
  };
});

// The preview component chunk: carries the RichCodeBlock wrapper class.
const previewChunks = rows.filter((r) => r.hasRichCodeBlock);
const themeChunks = rows.filter((r) => r.isThemeStyleChunk && !r.hasRichCodeBlock);

const metrics = {
  baseline: BASELINE,
  measuredAt: new Date().toISOString(),
  webRoot: WEB_ROOT,
  chunkFileCount: rows.length,
  previewChunks: previewChunks.map((r) => ({ file: r.file, rawKb: kb(r.rawBytes), gzipKb: kb(r.gzipBytes) })),
  previewTotalRawKb: kb(previewChunks.reduce((sum, r) => sum + r.rawBytes, 0)),
  previewTotalGzipKb: kb(previewChunks.reduce((sum, r) => sum + r.gzipBytes, 0)),
  themeStyleChunks: {
    count: themeChunks.length,
    totalRawKb: kb(themeChunks.reduce((sum, r) => sum + r.rawBytes, 0)),
    totalGzipKb: kb(themeChunks.reduce((sum, r) => sum + r.gzipBytes, 0)),
    largestRawKb: themeChunks.length ? kb(Math.max(...themeChunks.map((r) => r.rawBytes))) : 0,
    files: themeChunks.map((r) => ({ file: r.file, rawKb: kb(r.rawBytes) })),
  },
  allChunks: rows.sort((a, b) => b.rawBytes - a.rawBytes).slice(0, 25).map((r) => ({
    file: r.file, rawKb: kb(r.rawBytes), gzipKb: kb(r.gzipBytes),
  })),
};

fs.writeFileSync(OUT, JSON.stringify(metrics, null, 2));
console.log(`CHUNK_METRICS_OK previewRawKb=${metrics.previewTotalRawKb} themeChunks=${metrics.themeStyleChunks.count} themeTotalRawKb=${metrics.themeStyleChunks.totalRawKb} out=${OUT}`);
