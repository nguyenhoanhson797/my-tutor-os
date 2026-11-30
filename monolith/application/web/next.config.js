/** @type {import('next').NextConfig} */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

// Deployments created before the DeepTutor -> MyTutorOS rename still export
// DEEPTUTOR_* variables. Mirror them under the new names (an explicit
// MYTUTOROS_* value wins) before proxy.ts and the config below read them.
for (const [name, value] of Object.entries(process.env)) {
  if (name.startsWith("DEEPTUTOR_")) {
    const renamed = `MYTUTOROS_${name.slice("DEEPTUTOR_".length)}`;
    if (process.env[renamed] === undefined) process.env[renamed] = value;
  }
}

function readJsonFile(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return {};
  }
}

function firstNonEmpty(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      return String(value).trim();
    }
  }
  return "";
}

// The A2UI lab (app/lab/generative-ui) compiles CopilotKit's standard catalog.
// That graph carries the lucide icons it shares with the product routes, so
// webpack splits those icons into a chunk every route using them downloads:
// +4KB on the lesson route's 303KB budget for a page that 404s in production.
// Only a production build that opts in with MYTUTOROS_UI_LAB compiles the lab
// UI; every other production build resolves the component to a stub. Dev
// always compiles it, so the lab stays reviewable. Same flag, same regex as
// features/generative-ui-lab/lab-access.ts.
function labCompiled(env = process.env) {
  if (env.NODE_ENV !== "production") return true;
  return /^(1|true|yes|on)$/i.test((env.MYTUTOROS_UI_LAB ?? "").trim());
}

function normalizeBoolean(value) {
  if (value === "__NEXT_PUBLIC_AUTH_ENABLED_PLACEHOLDER__") {
    return value;
  }
  return ["1", "true", "yes", "on"].includes(String(value).trim().toLowerCase())
    ? "true"
    : "false";
}

/** This machine's non-loopback IPv4 addresses — the hosts `next dev` prints
 *  as "Network:", i.e. the ones a phone on the same WiFi actually types. */
function localNetworkHosts() {
  const hosts = [];
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === "IPv4" && !address.internal) {
        hosts.push(address.address);
      }
    }
  }
  return hosts;
}

// Cloud MVP switch. Mirrors proxy-policy.ts parseFlag, which this CJS config
// cannot import. Serves product pages only when set.
const PRODUCT_ONLY = ["1", "true", "yes", "on"].includes(
  String(process.env.MYTUTOROS_PRODUCT_ONLY ?? "").trim().toLowerCase(),
);

const SETTINGS_DIR = path.resolve(__dirname, "..", "data", "user", "settings");
const SYSTEM_SETTINGS = readJsonFile(path.join(SETTINGS_DIR, "system.json"));
const AUTH_SETTINGS = readJsonFile(path.join(SETTINGS_DIR, "auth.json"));
const BACKEND_PORT = firstNonEmpty(
  process.env.BACKEND_PORT,
  SYSTEM_SETTINGS.backend_port,
  "8001",
);

// Use data/user/settings as the frontend source of truth. Environment values
// remain explicit deployment overrides for Docker/CI.
const NEXT_PUBLIC_API_BASE = firstNonEmpty(
  process.env.NEXT_PUBLIC_API_BASE_EXTERNAL,
  SYSTEM_SETTINGS.next_public_api_base_external,
  process.env.NEXT_PUBLIC_API_BASE,
  SYSTEM_SETTINGS.next_public_api_base,
  `http://localhost:${BACKEND_PORT}`,
);

const NEXT_PUBLIC_AUTH_ENABLED = normalizeBoolean(
  firstNonEmpty(
    process.env.NEXT_PUBLIC_AUTH_ENABLED,
    process.env.AUTH_ENABLED,
    AUTH_SETTINGS.enabled,
    "false",
  ),
);

// Own-account agent backends surface. Build-time and off by default: the
// section renders nothing unless a deployment opts in, and the backend route
// answers 404 while its own flag is off.
const NEXT_PUBLIC_AGENT_BACKENDS_SETTINGS = normalizeBoolean(
  process.env.NEXT_PUBLIC_AGENT_BACKENDS_SETTINGS,
);

process.env.NEXT_PUBLIC_API_BASE = NEXT_PUBLIC_API_BASE;
process.env.NEXT_PUBLIC_AUTH_ENABLED = NEXT_PUBLIC_AUTH_ENABLED;

// Resolve the build-time application version from the single source of
// truth at ``mytutoros/__version__.py``. The Python file is parsed with a
// small regex so the JS build does not need to execute Python.
const APP_VERSION = (() => {
  try {
    const text = fs.readFileSync(
      path.resolve(__dirname, "..", "mytutoros", "__version__.py"),
      "utf8",
    );
    const match = text.match(/__version__\s*=\s*["']([^"']+)["']/);
    if (match) return match[1];
  } catch {}
  return "";
})();

// The commit this web build was made from. A packaged desktop runtime has no
// .git folder, so the release pipeline may pass MYTUTOROS_BUILD_COMMIT (or the
// common CI names) and the About page still proves which build the window runs.
// A checkout falls back to git; anything else is an honest "no commit".
const BUILD_COMMIT = (() => {
  const supplied = firstNonEmpty(
    process.env.MYTUTOROS_BUILD_COMMIT,
    process.env.GIT_COMMIT,
    process.env.SOURCE_VERSION,
  );
  if (supplied) return supplied.slice(0, 12);
  try {
    return execFileSync("git", ["rev-parse", "--short=12", "HEAD"], {
      cwd: __dirname,
      encoding: "utf8",
      timeout: 2000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
})();

// One timestamp per build, so the About page can say when this bundle was made.
const BUILD_TIME = new Date().toISOString();

const nextConfig = {
  // Keep the production build used by `mytutoros start` separate from the
  // `.next` development cache used by the explicit `mytutoros start --dev`.
  // Without separate directories either command can invalidate the other
  // process while it is running.
  distDir: process.env.MYTUTOROS_NEXT_DIST_DIR || ".next",

  // Build/typecheck wrappers can point Next at a process-local config so a
  // production build never rewrites the tsconfig watched by a live dev server.
  typescript: {
    tsconfigPath: process.env.MYTUTOROS_NEXT_TSCONFIG || "tsconfig.json",
  },

  // Expose the build-time version to the browser so the sidebar badge
  // can compare it against GitHub's latest release.
  env: {
    NEXT_PUBLIC_APP_VERSION: APP_VERSION,
    NEXT_PUBLIC_BUILD_COMMIT: BUILD_COMMIT,
    NEXT_PUBLIC_BUILD_TIME: BUILD_TIME,
    NEXT_PUBLIC_API_BASE,
    NEXT_PUBLIC_AUTH_ENABLED,
    NEXT_PUBLIC_AGENT_BACKENDS_SETTINGS,
    // Browser-visible product switch; the MyTutorOS theme is the default when set.
    // NEXT_PUBLIC_* values are inlined at build time, so the production build and
    // the server must use the same MYTUTOROS_PRODUCT_ONLY value.
    NEXT_PUBLIC_PRODUCT_ONLY: PRODUCT_ONLY ? "1" : "",
  },

  // Standalone output: self-contained server.js + minimal node_modules
  // This eliminates the need to copy the full node_modules into Docker production images
  output: "standalone",

  // Keep the standalone bundle rooted at this frontend directory. Without an
  // explicit root, Next.js can mirror the absolute checkout path inside
  // `.next-mytutoros/standalone`, while the MyTutorOS launcher expects
  // `.next-mytutoros/standalone/server.js` directly.
  outputFileTracingRoot: __dirname,

  // web/proxy.ts clones request bodies before rewriting them. Keep enough room
  // for individual large-body endpoints that still use Proxy. Knowledge-base
  // create/upload batches use dedicated streaming route handlers instead, so
  // their total size is not coupled to this in-memory clone limit.
  experimental: {
    proxyClientMaxBodySize: 210 * 1024 * 1024,
    // Agentic reads and full-draft edits routinely exceed Next's 30-second
    // rewrite default; the browser remains responsible for cancelling them.
    proxyTimeout: 30 * 60 * 1000,
  },

  // Move dev indicator to bottom-right corner
  devIndicators: {
    position: "bottom-right",
  },

  // Product pages must not be framed (clickjacking). The Caddy edge sends
  // the same frame-ancestors policy.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
    ];
  },

  // Compatibility lives here; every rendered link uses product routes.
  async redirects() {
    return [
      // The root is the learner home. app/page.tsx renders the same redirect;
      // this config-level rule avoids a page-render redirect (React 19.2's dev
      // performance track measures aborted redirect renders with a negative
      // end time — the "cannot have a negative time stamp" overlay,
      // vercel/next.js#86060).
      { source: "/", destination: "/learn/today", permanent: false },
      { source: "/learn", destination: "/learn/today", permanent: false },
      { source: "/login", destination: "/signin", permanent: false },
      { source: "/register", destination: "/signup", permanent: false },
      // The Companion surface is retired: the agent home is the learner landing.
      // The query string (e.g. a legacy ?prompt=) is forwarded by Next.
      { source: "/companion", destination: "/learn/today", permanent: false },
      { source: "/companion/:path*", destination: "/learn/today", permanent: false },
      // Second-surface duplicates consolidated onto the product routes.
      { source: "/tutor", destination: "/learn/today", permanent: false },
      { source: "/tutor/:path*", destination: "/learn/today", permanent: false },
      { source: "/explore", destination: "/discover", permanent: false },
      { source: "/explore/creators/:creatorId", destination: "/creators/:creatorId", permanent: false },
      // The plan's IA: Learn slots live under /learn, Create under /create.
      // The pre-plan URL stems (/studio, /learning-path, /planner, /progress)
      // redirect so bookmarks and stale links keep working.
      { source: "/studio", destination: "/create", permanent: false },
      { source: "/studio/:courseId", destination: "/create/courses/:courseId/course", permanent: false },
      { source: "/studio/:courseId/:tab", destination: "/create/courses/:courseId/:tab", permanent: false },
      { source: "/studio/paths", destination: "/create/paths", permanent: false },
      { source: "/studio/paths/:pathId", destination: "/create/paths/:pathId", permanent: false },
      { source: "/learning-path", destination: "/learn/paths", permanent: false },
      { source: "/planner", destination: "/learn/planner", permanent: false },
      { source: "/progress", destination: "/learn/progress", permanent: false },
      { source: "/learn/enrollments", destination: "/learn/courses", permanent: false },
      { source: "/learn/enrollments/:enrollmentId", destination: "/learn/courses/:enrollmentId", permanent: false },
      {
        source: "/learn/enrollments/:enrollmentId/lessons/:lessonId",
        destination: "/learn/courses/:enrollmentId/lessons/:lessonId",
        permanent: false,
      },
      // Legacy MyTutorOS surfaces (workspace chat, reading room, notebooks,
      // kanban, whisper, partners…) were pruned; their old URLs funnel to the
      // nearest product equivalent.
      { source: "/chat/:path*", destination: "/learn/today", permanent: false },
      { source: "/chat", destination: "/learn/today", permanent: false },
      { source: "/notebook/:path*", destination: "/learn/today", permanent: false },
      { source: "/notebooks/:path*", destination: "/learn/today", permanent: false },
      { source: "/kanban/:path*", destination: "/learn/today", permanent: false },
      { source: "/calendar/:path*", destination: "/learn/planner", permanent: false },
      { source: "/learning/:path*", destination: "/learn/today", permanent: false },
      { source: "/mastery/:path*", destination: "/learn/today", permanent: false },
      { source: "/whisper/:path*", destination: "/learn/today", permanent: false },
      { source: "/partners/:path*", destination: "/learn/today", permanent: false },
      { source: "/co-writer/:path*", destination: "/learn/today", permanent: false },
      { source: "/agents/:path*", destination: "/learn/today", permanent: false },
      { source: "/agents", destination: "/learn/today", permanent: false },
      { source: "/knowledge-bases/:path*", destination: "/learn/today", permanent: false },
      { source: "/knowledge-bases", destination: "/learn/today", permanent: false },
      { source: "/memory/:path*", destination: "/learn/today", permanent: false },
      { source: "/memory", destination: "/learn/today", permanent: false },
      // `/privacy` is the privacy policy page, not a memory alias: the legal
      // page must exist for the consent copy and the AGPL footer to link to.
      { source: "/space/:path*", destination: "/learn/today", permanent: false },
      { source: "/session-handoff/:path*", destination: "/learn/today", permanent: false },
    ];
  },

  // Next.js 16 blocks cross-origin access to /_next/* dev resources (HMR
  // WebSocket, fonts, dev-only scripts) unless the request host is on this
  // allow-list. Without it, browsing http://127.0.0.1:<port>/ against a dev
  // server bound to localhost silently breaks client hydration — the SSR HTML
  // renders, but no React event handlers or effects ever attach.
  // The same applies to a phone or tablet on the LAN: `next dev` advertises a
  // "Network: http://<lan-ip>:<port>" address, and that host has to be on the
  // list too or the device gets the identical hydrated-nothing shell — a
  // top bar with an empty page under it. Detected rather than hard-coded so it
  // follows whatever network this machine is on. Dev-only: `allowedDevOrigins`
  // has no effect on `next build`/`next start`, and anyone who can reach the
  // dev server on these addresses is already inside the LAN.
  allowedDevOrigins: ["127.0.0.1", ...localNetworkHosts()],

  // Webpack configuration (used for production builds - next build)
  webpack: (config) => {
    const path = require("path");
    config.module.rules.push({
      test: /locales[/\\]en[/\\](app|settings)\.json$/,
      type: "javascript/auto",
      use: path.resolve(__dirname, "scripts/compact-locale-loader.cjs"),
    });
    // CopilotKit v2 ships a Tailwind v4 stylesheet; the app's Tailwind v3
    // PostCSS plugin rejects its `@layer base` blocks. Move those layers into
    // CopilotKit-owned names before PostCSS sees them.
    config.module.rules.push({
      test: /@copilotkit[/\\].*\.css$/,
      enforce: "pre",
      use: path.resolve(__dirname, "scripts/copilotkit-css-layers.cjs"),
    });
    // Keep the lab out of the product bundle unless this build asked for it.
    // The loader replaces GenerativeUILab.tsx with an empty component: an alias
    // would lose to the `@/*` path mapping, and the lab's CopilotKit graph adds
    // 3KB of shared lucide icons to routes that never render it.
    if (!labCompiled()) {
      config.module.rules.push({
        test: /features[/\\]generative-ui-lab[/\\]GenerativeUILab\.tsx$/,
        enforce: "pre",
        use: path.resolve(__dirname, "scripts/generative-ui-lab-off.cjs"),
      });
    }
    return config;
  },
};

module.exports = nextConfig;
