"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { hasChatFence, type ChatSurfaceMessage } from "./fences";

type SurfaceModule = typeof import("./surface");

/**
 * The A2UI renderer is a separate webpack chunk, loaded on the client only when
 * `MYTUTOROS_A2UI` is on. `lib/a2ui.ts` reads the flag on the server and the
 * page passes the resolved boolean down, so a build with the flag off contains
 * no `import()` of this module at runtime: the chat renders the text it always
 * did and the CopilotKit stylesheet is never downloaded.
 *
 * A module-level cache keeps one copy for every message on the page. While it
 * loads (and on the server) the reply renders as plain text, which is exactly
 * the flag-off rendering, so there is no blank frame and no hydration
 * mismatch.
 */
let loadedModule: SurfaceModule | null = null;
let loading: Promise<SurfaceModule> | null = null;

function loadSurface(): Promise<SurfaceModule> {
  if (loadedModule) return Promise.resolve(loadedModule);
  loading ??= import("./surface").then(
    module => {
      loadedModule = module;
      return module;
    },
    error => {
      // A chunk that cannot load keeps the chat text; it must never take the
      // reply down with it. One line, no reply content.
      console.warn("[a2ui] the surface renderer chunk did not load", error);
      loading = null;
      throw error;
    },
  );
  return loading;
}

const SurfaceEnabled = createContext(false);

function useSurfaceModule(enabled: boolean): SurfaceModule | null {
  const [surface, setSurface] = useState<SurfaceModule | null>(loadedModule);

  useEffect(() => {
    if (!enabled || surface) return;
    let live = true;
    void loadSurface()
      .then(next => {
        if (live) setSurface(next);
      })
      .catch(() => {
        // The text stays; the next mount tries again.
      });
    return () => {
      live = false;
    };
  }, [enabled, surface]);

  return enabled ? surface : null;
}

/**
 * Wraps a chat thread in the A2UI surface runtime when the flag is on **and a
 * reply could carry a fence**. A thread whose replies are all prose — the
 * common case — never downloads the renderer, even with the flag on.
 *
 * Prop the thread's displayed replies as `messages`; every message id in it
 * must match the id passed to `ChatMessageText` for that reply. With the flag
 * off this renders `children` alone — no provider, no chunk, no stylesheet.
 */
export function A2UIChatBoundary({
  enabled,
  messages,
  children,
}: {
  enabled: boolean;
  messages: readonly ChatSurfaceMessage[];
  children: ReactNode;
}) {
  const surface = useSurfaceModule(
    enabled && messages.some(message => hasChatFence(message.content)),
  );

  if (!enabled || !surface) return <>{children}</>;

  const Provider = surface.default;
  return (
    <Provider messages={messages}>
      <SurfaceEnabled.Provider value={true}>{children}</SurfaceEnabled.Provider>
    </Provider>
  );
}

/**
 * One reply's text. With the flag off, or before the renderer chunk has
 * loaded, it is the exact string the chat shows today; with A2UI on and the
 * renderer mounted, its fences become surfaces.
 */
export function ChatMessageText({
  a2ui,
  content,
  messageId,
}: {
  a2ui: boolean;
  content: string;
  messageId: string;
}) {
  const insideBoundary = useContext(SurfaceEnabled);
  const surface = useSurfaceModule(a2ui && insideBoundary);

  if (!a2ui || !insideBoundary || !surface) return <>{content}</>;

  const Text = surface.A2UIMessageText;
  return <Text content={content} messageId={messageId} />;
}
