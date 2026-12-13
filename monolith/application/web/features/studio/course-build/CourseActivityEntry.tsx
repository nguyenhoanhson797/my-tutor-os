"use client";

import { useEffect, useState } from "react";

import { platformFetch } from "@/shared/api/platform";
import { ChromelessActivityButton } from "@/shared/agent-activity/ChromelessActivityButton";
import type { OpenActivityRequest } from "@/shared/agent-activity/AgentActivityProvider";

interface LatestBuild {
  build: { id: string } | null;
}

/**
 * The studio bar's chromeless activity entry (item 273). The course studio
 * is chromeless — its own bar replaces the product top bar — so the
 * top-bar activity button is never drawn there, and the build pill only
 * appears on the builder tab once a build exists.
 *
 * Routing mirrors the pill (PR 384) where a task context exists: with a
 * latest build task this opens the same drawer request the pill uses
 * (`scope: "task"`, mode/preset `build`) through the same latest-build
 * lookup (`GET /agent/courses/{id}/build`). Where the course has never
 * been built there is no task to pre-filter, so it falls back to the top
 * bar's session-scoped open (`scope: "session"`, id `""`).
 *
 * The lookup runs on mount, like the pill's first read; the pill itself
 * (unchanged) keeps following a retry task live on the builder tab.
 */
export function CourseActivityEntry({ courseId }: { courseId: string }) {
  const [taskId, setTaskId] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    platformFetch<LatestBuild>(`/agent/courses/${encodeURIComponent(courseId)}/build`)
      .then(result => {
        if (live) setTaskId(result?.build?.id ?? null);
      })
      .catch(() => {
        if (live) setTaskId(null);
      });
    return () => {
      live = false;
    };
  }, [courseId]);

  const request: OpenActivityRequest = taskId
    ? { scope: "task", id: taskId, mode: "build", preset: "build" }
    : { scope: "session", id: "" };

  return <ChromelessActivityButton request={request} />;
}
