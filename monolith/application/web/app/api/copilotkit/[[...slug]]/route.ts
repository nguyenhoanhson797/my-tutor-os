import { cookies } from "next/headers";

import {
  BuiltInAgent,
  CopilotRuntime,
  createCopilotRuntimeHandler,
} from "@copilotkit/runtime/v2";

import { parseAuthEnabled } from "@/lib/api";
import { COOKIE_NAME, classifyToken } from "@/lib/proxy-policy";

// The CopilotKit runtime streams agent output and reads GOOGLE_API_KEY at
// request time, so this route must stay on the Node.js runtime and never be
// statically evaluated.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const AUTH_ENABLED = parseAuthEnabled(
  process.env.MYTUTOROS_AUTH_ENABLED ?? process.env.NEXT_PUBLIC_AUTH_ENABLED,
);

// The desktop build may reach only our own services, and CopilotKit's runtime
// sends anonymous usage telemetry to https://telemetry.copilotkit.ai/ingest
// (plus sampled Segment events) by default. Its client is constructed when the
// package is imported, but every capture re-checks this flag, so setting it
// here stops every event leaving this process whatever launched the app. The
// deployment env sets it as well; see monolith/application/web/.env.example.
process.env.COPILOTKIT_TELEMETRY_DISABLED = "true";

let handler: ((request: Request) => Promise<Response>) | null = null;

// Built lazily so importing the route without a key never constructs a paid
// provider client (and cannot turn the intended 404 into a module error).
function getHandler(): (request: Request) => Promise<Response> {
  if (!handler) {
    const copilotRuntime = new CopilotRuntime({
      agents: {
        default: new BuiltInAgent({ model: "google/gemini-3.8-flash" }),
      },
    });
    handler = createCopilotRuntimeHandler({
      runtime: copilotRuntime,
      basePath: "/api/copilotkit",
    });
  }
  return handler;
}

function notFound(): Response {
  return new Response(null, { status: 404 });
}

/**
 * This route is an optional lab, not a product endpoint: without a key it
 * must look absent rather than report that a paid proxy is configured. When
 * the app runs in multi-user mode, it also requires the same session cookie
 * the middleware gate checks. Single-user installs have no accounts, so the
 * cookie check only applies where the rest of the app enforces it.
 */
async function gatedHandler(request: Request): Promise<Response> {
  if (!process.env.GOOGLE_API_KEY) return notFound();

  if (AUTH_ENABLED) {
    const cookieStore = await cookies();
    const token = cookieStore.get(COOKIE_NAME)?.value;
    if (classifyToken(token, Date.now()) !== "valid") return notFound();
  }

  return getHandler()(request);
}

export const GET = gatedHandler;
export const POST = gatedHandler;
