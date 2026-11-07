import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const webRoot = process.cwd();
const read = (...parts: string[]) =>
  readFileSync(path.join(webRoot, ...parts), "utf8");

test("npm build routes through the generated-file wrapper", () => {
  const scripts = JSON.parse(read("package.json")).scripts as Record<
    string,
    string
  >;
  assert.equal(scripts.build, "node ./scripts/build.mjs");
});

test("the build wrapper restores tsconfig and writes next-env's dev-cache line explicitly", () => {
  const source = read("scripts", "build.mjs");
  assert.match(
    source,
    /path\.join\(webRoot, "tsconfig\.json"\)/,
    "wrapper must snapshot tsconfig.json",
  );
  assert.match(
    source,
    /restoreAll\(snapshots\)/,
    "wrapper must restore snapshots",
  );
  assert.match(
    source,
    /import "\.\/\.next\/types\/routes\.d\.ts";/,
    "wrapper must name the route types typegen writes in next-env.d.ts",
  );
  assert.match(
    source,
    /import "\.\/\.next\/types\/root-params\.d\.ts";/,
    "wrapper must name the root-params types typegen writes in next-env.d.ts",
  );
  assert.match(
    source,
    /function missingGeneratedRouteTypes\(\)[\s\S]*existsSync/,
    "wrapper must fail when next-env.d.ts imports a missing file",
  );
  assert.match(
    source,
    /missingTypes\.length > 0/,
    "wrapper must exit non-zero on missing route types",
  );
  assert.match(
    source,
    /finally\s*{[\s\S]*writeFileSync\(nextEnvPath, NEXT_ENV_CONTENTS, "utf8"\)/,
    "next-env.d.ts must be written in the finally block on every path",
  );
  assert.match(
    source,
    /stdio: "inherit"/,
    "wrapper must preserve Next build diagnostics",
  );
  assert.match(
    source,
    /\[nextBin, "build", "--webpack", \.\.\.process\.argv\.slice\(2\)\]/,
    "source production builds must use Webpack so Next emits standalone/server.js",
  );
  assert.match(
    source,
    /restore\(buildTsconfigPath, configureTypeIncludes\(tsconfig\[1\], distDir\)\)/,
    "the build must isolate generated route types to its active dist directory",
  );
  assert.match(
    source,
    /MYTUTOROS_NEXT_TSCONFIG:\s*path\.basename\(buildTsconfigPath\)/,
    "Next must consume the process-local build config rather than shared tsconfig.json",
  );
  assert.match(
    source,
    /finally\s*{\s*if \(buildTsconfigPath\) rmSync/,
    "generated inputs must be restored even when the build fails",
  );
});

test("a build refuses a dist directory a live dev server is still using", () => {
  const fixture = mkdtempSync(path.join(tmpdir(), "mytutoros-devlock-"));
  const writeLock = (lock: Record<string, unknown>) => {
    mkdirSync(path.join(fixture, ".next", "dev"), { recursive: true });
    writeFileSync(path.join(fixture, ".next", "dev", "lock"), JSON.stringify(lock));
  };
  try {
    const moduleUrl = pathToFileURL(
      path.join(webRoot, "scripts", "build.mjs"),
    ).href;
    const probe = (distDir: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `import { runningDevServer } from ${JSON.stringify(moduleUrl)};
process.stdout.write(JSON.stringify(runningDevServer(process.argv[1], process.argv[2])));`,
          fixture,
          distDir,
        ],
        { cwd: webRoot, encoding: "utf8" },
      );

    // A lock left behind by a dev server that already exited must not block a
    // build: only a pid that is still alive means the cache is in use.
    writeLock({ pid: 999_999, port: 3200 });
    const stale = probe(".next");
    assert.equal(stale.status, 0, stale.stderr);
    assert.equal(stale.stdout, "null");

    writeLock({ pid: process.pid, port: 3200 });
    const live = probe(".next");
    assert.equal(live.status, 0, live.stderr);
    assert.deepEqual(JSON.parse(live.stdout), { pid: process.pid, port: 3200 });

    // An explicit dist directory shares nothing with the dev server.
    const other = probe(".next-prod");
    assert.equal(other.status, 0, other.stderr);
    assert.equal(other.stdout, "null");
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test("a standalone build carries client chunks and public assets with a custom dist directory", () => {
  const fixture = mkdtempSync(path.join(tmpdir(), "mytutoros-standalone-"));
  const distDir = ".next-standalone-repro";
  const distRoot = path.join(fixture, distDir);
  const standalone = path.join(distRoot, "standalone");
  try {
    mkdirSync(path.join(distRoot, "static", "chunks"), { recursive: true });
    mkdirSync(path.join(fixture, "public", "images"), { recursive: true });
    mkdirSync(standalone, { recursive: true });
    writeFileSync(path.join(standalone, "server.js"), "// server");
    writeFileSync(path.join(distRoot, "static", "chunks", "app.js"), "// client");
    writeFileSync(path.join(fixture, "public", "images", "logo.svg"), "<svg />");

    const moduleUrl = pathToFileURL(
      path.join(webRoot, "scripts", "build.mjs"),
    ).href;
    const result = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { packageStandaloneAssets } from ${JSON.stringify(moduleUrl)};
packageStandaloneAssets(process.argv[1], process.argv[2]);`,
        fixture,
        distDir,
      ],
      { cwd: webRoot, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      readFileSync(
        path.join(standalone, distDir, "static", "chunks", "app.js"),
        "utf8",
      ),
      "// client",
    );
    assert.equal(
      readFileSync(
        path.join(standalone, "public", "images", "logo.svg"),
        "utf8",
      ),
      "<svg />",
    );
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test("the standalone bundle is rooted where the Python launcher expects it", () => {
  const source = read("next.config.js");
  assert.match(source, /output:\s*"standalone"/);
  assert.match(source, /outputFileTracingRoot:\s*__dirname/);
  assert.match(source, /tsconfigPath:\s*process\.env\.MYTUTOROS_NEXT_TSCONFIG/);
});
