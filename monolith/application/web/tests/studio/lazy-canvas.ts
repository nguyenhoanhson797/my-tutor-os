import { screen, waitFor } from "@testing-library/react";
import { vi } from "vitest";

/**
 * The builder arrives as a chunk (item 474 PR-B). These helpers keep the wait
 * in one place so a spec reads the same DOM it always asserted on, just after
 * the module that owns it resolved.
 */

/** Wait for the builder's canvas landmark. */
export async function canvasSettled(): Promise<void> {
  await waitFor(() => {
    if (!document.querySelector('[aria-label="Block canvas"]')) {
      throw new Error("the builder chunk has not resolved yet");
    }
  });
}

/**
 * Install a `matchMedia` that answers. The shared setup stubs it with a spy and
 * `restoreAllMocks` removes it between tests, while the layout provider reads
 * it on mount, so specs install one per test.
 */
export function stubViewport(matches: (query: string) => boolean = () => false): void {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches: matches(query),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })),
  });
}

/**
 * Warm the builder's deferred chunks before a spec's first test. On a cold
 * vitest worker the first transform of the builder graph (@blocknote/react,
 * ProseMirror, Tiptap) is slow enough to race a test's 10 s async-util deadline,
 * and a fake-timer test cannot wait for real I/O. Call from `beforeAll` with a
 * generous timeout.
 */
export async function warmBuilderChunks(): Promise<void> {
  await import("@/features/studio/builder/BuilderWorkspace");
  await import("@/features/studio/layout/BuilderBarControls");
  await import("@/features/studio/builder/LessonSwitcher");
}
