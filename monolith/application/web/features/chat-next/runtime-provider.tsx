"use client";

import type { ComponentType, ReactNode } from "react";
import * as assistantUi from "@assistant-ui/react";

/**
 * `@assistant-ui/react` 0.15.38 exports `AssistantRuntimeProvider` from its
 * runtime bundle (and its README documents importing it from the package root),
 * but the published type definitions omit it, so the documented import does not
 * typecheck. Read it from the same module through one cast; delete this file
 * when the type is published.
 */
type ProviderProps = {
  runtime: unknown;
  children: ReactNode;
};

export const AssistantRuntimeProvider = (
  assistantUi as unknown as { AssistantRuntimeProvider: ComponentType<ProviderProps> }
).AssistantRuntimeProvider;
