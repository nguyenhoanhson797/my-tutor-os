/**
 * A `next/dynamic` stand-in for vitest suites that render components split into
 * lazy chunks, where "the face that is not open never loads its code" is the
 * property under test.
 *
 * Next's real `next/dynamic` starts a chunk's import when its module is
 * evaluated (the SSR placeholder's inner dynamic is created eagerly). In the app
 * that is right, because the chunk is the face on screen; in a shared test file
 * that mounts both faces over the suite, it would load every face before an
 * assertion could say "not loaded yet".
 *
 * `defer: true` starts the import at first render instead, which is what the
 * browser does for a chunk whose component mounts; the default resolves the
 * chunk at once, as the app does for the opened face.
 *
 * Chunks are shared by module, the way a bundler shares one loaded chunk: a
 * second mount of a face does not import it again. `resetDeferredChunks()` gives
 * the next mount a cold start.
 */
import { createElement, useEffect, useState, type ComponentType, type ReactNode } from "react";

type Loaded = ComponentType<Record<string, unknown>>;

export interface DynamicForTestsOptions {
  loading?: (props: Record<string, unknown>) => ReactNode;
  defer?: boolean;
}

const loaded = new Map<string, Promise<Loaded>>();

/** Forgets every chunk loaded so far, so the next render starts cold. */
export function resetDeferredChunks() {
  loaded.clear();
}

function chunk(loader: () => Promise<unknown>) {
  const key = String(loader);
  let entry = loaded.get(key);
  if (!entry) {
    entry = loader().then(module => {
      const shape = module as { default?: Loaded };
      return shape.default ?? (module as Loaded);
    });
    loaded.set(key, entry);
  }
  return entry;
}

export function dynamicForTests(
  loader: () => Promise<unknown>,
  options: DynamicForTestsOptions = {},
) {
  if (!options.defer) void chunk(loader);

  return function Deferred(props: Record<string, unknown>) {
    const [Rendered, setRendered] = useState<Loaded | null>(null);
    useEffect(() => {
      if (Rendered) return;
      let active = true;
      void chunk(loader).then(component => {
        if (active) setRendered(() => component);
      });
      return () => {
        active = false;
      };
    }, [Rendered]);
    if (Rendered) return createElement(Rendered, props);
    return options.loading ? createElement("span", null, options.loading(props)) : null;
  };
}
