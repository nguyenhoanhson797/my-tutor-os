import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();
const FEATURES = path.join(ROOT, 'features');
const BASELINE_PATH = path.join(ROOT, 'scripts', 'feature-boundaries-baseline.json');
const EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);
const SPEC = [
  /(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
  /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (EXTS.has(path.extname(entry.name))) out.push(p);
  }
  return out;
}

function featureOf(file) {
  const rel = path.relative(FEATURES, file).replaceAll('\\', '/');
  const [name] = rel.split('/');
  return name;
}

function targetFeature(spec, file) {
  if (spec.startsWith('@/features/')) {
    return spec.slice('@/features/'.length).split('/')[0];
  }
  if (spec.startsWith('.')) {
    const resolved = path.resolve(path.dirname(file), spec);
    const rel = path.relative(FEATURES, resolved).replaceAll('\\', '/');
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
      const [name] = rel.split('/');
      return name;
    }
  }
  return null;
}

const edges = new Set();
for (const file of walk(FEATURES)) {
  const src = featureOf(file);
  const source = fs.readFileSync(file, 'utf8');
  for (const re of SPEC) {
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(source))) {
      const target = targetFeature(match[1], file);
      if (target && target !== src) {
        edges.add(`${path.relative(ROOT, file).replaceAll('\\', '/')} -> ${target}`);
      }
    }
  }
}

const baseline = new Set(
  fs.existsSync(BASELINE_PATH)
    ? JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'))
    : [],
);
const newEdges = [...edges].filter((edge) => !baseline.has(edge)).sort();
const stale = [...baseline].filter((edge) => !edges.has(edge)).sort();

if (stale.length) {
  console.log('Feature-boundary baseline entries that can be removed:');
  for (const edge of stale) console.log(`  ${edge}`);
}

if (newEdges.length) {
  console.error('\nNew feature-to-feature imports:');
  for (const edge of newEdges) console.error(`  ${edge}`);
  console.error(
    '\nMove the shared code to shared/, or add the edge to scripts/feature-boundaries-baseline.json with a reason.',
  );
  process.exit(1);
}

console.log(
  `Feature-boundary check passed (${edges.size} known edges, ${newEdges.length} new).`,
);
