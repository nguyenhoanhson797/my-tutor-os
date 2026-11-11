import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

// findBy* waits default to 1000 ms. Sidebar and other lazy-loaded (dynamic import)
// components take 1-3 s to mount on a loaded machine, and a streamed chat reply
// can take longer than 5 s when the full suite runs in parallel. 10 s covers
// that without hiding a hang.
configure({ asyncUtilTimeout: 10_000 });

// jsdom has no layout/ResizeObserver implementation. Geometry-specific tests
// replace this with a controlled observer; unrelated component tests need only
// the browser API shape so mounting the shared scroll hook remains possible.
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// Ant Design X's Bubble list probes IntersectionObserver to decide when to
// auto-scroll. jsdom has no implementation; a no-op observer is enough for
// every non-geometry assertion.
if (typeof globalThis.IntersectionObserver === "undefined") {
  globalThis.IntersectionObserver = class {
    readonly root = null;
    readonly rootMargin = "";
    readonly thresholds: readonly number[] = [];
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  } as unknown as typeof IntersectionObserver;
}

Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
  configurable: true,
  value: true,
  writable: true,
});

class MemoryStorage implements Storage {
  private values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    this.values.set(key, String(value));
  }
}

// Node 25 exposes an incomplete experimental localStorage object unless a
// backing file is configured. Install deterministic in-memory storage so the
// rendered harness behaves the same on supported CI Node 22 and local Node.
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: new MemoryStorage(),
});
Object.defineProperty(globalThis, "sessionStorage", {
  configurable: true,
  value: new MemoryStorage(),
});

Object.defineProperty(window, "matchMedia", {
  configurable: true,
  value: vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(() => false),
  })),
});

// jsdom intentionally leaves canvas rendering unimplemented and logs an error
// every time a component probes for a 2D context. Tests that need drawing
// provide their own mock; the shared default keeps unrelated render tests quiet.
Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
  configurable: true,
  value: vi.fn(() => null),
});

const originalConsoleError = console.error;
const actWarning =
  /(?:not wrapped in act|testing environment is not configured to support act)/i;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    const message = args.map(String).join(" ");
    if (actWarning.test(message)) {
      throw new Error(`Unexpected React act warning: ${message}`);
    }
    originalConsoleError(...args);
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});
