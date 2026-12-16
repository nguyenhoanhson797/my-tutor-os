"use client";

import { lazy, Suspense, type ReactNode } from "react";

const AntdRuntimeProvider = lazy(() =>
  import("./AntdRuntimeProvider").then(module => ({
    default: module.AntdRuntimeProvider,
  })),
);

/**
 * Lazy gate for the real antd runtime.
 *
 * Everyday routes render antd-free compatibility controls and never import this
 * module. The admin group mounts it; the runtime chunk is fetched only when that
 * heavy surface actually renders, and children wait until the provider is ready.
 */
export function AntdProvider({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <AntdRuntimeProvider>{children}</AntdRuntimeProvider>
    </Suspense>
  );
}
