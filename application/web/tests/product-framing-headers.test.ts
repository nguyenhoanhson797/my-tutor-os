import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";

// The product web app must refuse to be framed (clickjacking). next.config.js
// sends the headers in product-only mode; Caddy adds its own CSP at the edge.

const webRoot = process.cwd();
const requireFromWeb = createRequire(path.join(webRoot, "package.json"));

async function productHeaders(): Promise<Map<string, string>> {
  const configPath = requireFromWeb.resolve("./next.config.js");
  delete requireFromWeb.cache[configPath];
  const previous = process.env.MYTUTOROS_PRODUCT_ONLY;
  process.env.MYTUTOROS_PRODUCT_ONLY = "1";
  try {
    const config = requireFromWeb(configPath) as { headers: () => Promise<Array<{ source: string; headers: Array<{ key: string; value: string }> }>> };
    const rules = await config.headers();
    const rule = rules.find((item) => item.source === "/:path*");
    return new Map((rule?.headers ?? []).map((header) => [header.key, header.value]));
  } finally {
    if (previous === undefined) delete process.env.MYTUTOROS_PRODUCT_ONLY;
    else process.env.MYTUTOROS_PRODUCT_ONLY = previous;
  }
}

test("product pages refuse framing with CSP frame-ancestors and X-Frame-Options", async () => {
  const headers = await productHeaders();
  assert.equal(headers.get("Content-Security-Policy"), "frame-ancestors 'none'");
  assert.equal(headers.get("X-Frame-Options"), "DENY");
});
