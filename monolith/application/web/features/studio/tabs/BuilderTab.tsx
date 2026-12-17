"use client";

import dynamic from "next/dynamic";
import type { StudioTab } from "../tabs";

/**
 * The Builder tab. Every builder-only module (BlockNote, dnd-kit, the Block
 * Library, the inspector, the outline, the canvas drag context) is named in
 * `builder/BuilderWorkspace` and nowhere else in the studio's static graph, so
 * Next can split it out of Course, Settings and Preview (item 474 PR-B).
 *
 * These two files form one module, which is why this one exists: it is both the
 * chunk boundary the router loads and the entry the builder tests import.
 * `?agent=1`, `?lesson` and `?block` are read inside the workspace, so nothing
 * needs to be handed down.
 */
const BuilderWorkspace = dynamic(
  () => import("../builder/BuilderWorkspace").then(module => module.BuilderTab),
  { ssr: false },
);

export type BuilderTabProps = { tab?: StudioTab };

export function BuilderTab(_props: BuilderTabProps = {}) {
  return <BuilderWorkspace />;
}
