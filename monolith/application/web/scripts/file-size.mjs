import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();
const ROOTS = ['app', 'features', 'shared', 'hooks', 'context', 'lib'];
const EXTS = new Set(['.ts', '.tsx']);
const LIMIT = 700;
const BASELINE_PATH = path.join(ROOT, 'scripts', 'file-size-baseline.json');

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (EXTS.has(path.extname(entry.name))) out.push(p);
  }
  return out;
}

function relative(file) {
  return path.relative(ROOT, file).replaceAll('\\', '/');
}

const baseline = fs.existsSync(BASELINE_PATH)
  ? JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'))
  : {};

const files = ROOTS.flatMap((root) => walk(path.join(ROOT, root)));
const oversized = [];
for (const file of files) {
  if (file.includes(`${path.sep}generated${path.sep}`)) continue;
  const lines = fs.readFileSync(file, 'utf8').replace(/\r?\n$/, '').split(/\r?\n/).length;
  if (lines <= LIMIT) continue;
  const key = relative(file);
  oversized.push({ key, lines, allowed: baseline[key] });
}

const violations = oversized.filter(
  (entry) => entry.allowed === undefined || entry.lines > entry.allowed,
);
const stale = oversized.filter((entry) => entry.lines < entry.allowed);

if (stale.length) {
  console.log('File-size baseline entries that can shrink:');
  for (const entry of stale) {
    console.log(`  ${entry.key}  ${entry.lines}/${entry.allowed}`);
  }
}

if (violations.length) {
  console.error(`\nFiles over ${LIMIT} lines without a baseline entry, or growing:`);
  for (const entry of violations) {
    const allowed =
      entry.allowed === undefined ? 'not baselined' : `baseline ${entry.allowed}`;
    console.error(`  ${entry.key}  ${entry.lines} lines (${allowed})`);
  }
  console.error(
    '\nSplit the file, or lower the baseline in scripts/file-size-baseline.json.',
  );
  process.exit(1);
}

console.log(
  `File-size check passed (${files.length} files, ${oversized.length} baselined >${LIMIT}).`,
);
