"use client";

import { useState } from "react";
import { platformFetch } from "@/shared/api/platform";
import type { PageResult } from "@/shared/contracts/platform";
import { Button, Card, Field, InlineAlert } from "@/shared/ui";
import { Input, Select } from "@/shared/ui/antd";
import { IdSelect, useCourseOptions } from "./IdSelect";
import styles from "./sharing.module.css";

interface Grant { id: string; scope: string; target_id: string | null; actions: string[]; revoked_at: string | null }

const SCOPE_OPTIONS = [
  { value: "user", label: "Invited account" },
  { value: "organization", label: "Organization" },
  { value: "group", label: "Group" },
  { value: "unlisted", label: "Unlisted invitation token" },
];

export function GrantManager() {
  const [courseId, setCourseId] = useState("");
  const courses = useCourseOptions();
  const [scope, setScope] = useState("user");
  const [target, setTarget] = useState("");
  const [exportAllowed, setExportAllowed] = useState(false);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [token, setToken] = useState("");
  const path = `/courses/${encodeURIComponent(courseId.trim())}/grants`;
  async function run(work: () => Promise<void>) {
    setBusy(true); setError("");
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Sharing request failed."); } finally { setBusy(false); }
  }
  async function load() { const result = await platformFetch<PageResult<Grant>>(path); setGrants(result.items); }
  return (
    <Card className="space-y-5 p-card-lg">
      <h2 className="text-xl font-heading text-foreground">Course access</h2>
      <p className="text-sm leading-6 text-muted-foreground">Only course owners and authorized organization managers can change grants. Read access does not permit edits or expose learner records.</p>
      {error && <InlineAlert tone="danger">{error}</InlineAlert>}
      <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); void run(load); }}>
        <IdSelect kind="course" label="Course ID" className="min-w-64 flex-1" value={courseId} onChange={value => { setCourseId(value); setGrants([]); setToken(""); }} picker={courses} />
        <Button variant="secondary" htmlType="submit" disabled={busy || courses.status !== "ready" || !courseId}>Load grants</Button>
      </form>
      <form className="flex flex-col items-start gap-4" onSubmit={event => { event.preventDefault(); void run(async () => { const result = await platformFetch<Grant & { token: string | null }>(path, { method: "POST", body: { scope, target_id: scope === "unlisted" ? null : target.trim(), actions: ["course.read", "release.read", ...(exportAllowed ? ["release.export"] : [])] } }); setToken(result.token ?? ""); await load(); }); }}>
        <Field label="Grant scope" className="w-full">
          <Select value={scope} onChange={(value: string) => setScope(value)} options={SCOPE_OPTIONS} className="w-full" />
        </Field>
        {scope !== "unlisted" && (
          <Field label={`${scope === "user" ? "Account" : scope === "group" ? "Group" : "Organization"} ID`} className="w-full">
            <Input required value={target} onChange={event => setTarget(event.target.value)} />
          </Field>
        )}
        <label className={styles.check}>
          <input type="checkbox" checked={exportAllowed} onChange={event => setExportAllowed(event.target.checked)} />
          Allow export, subject to the course license
        </label>
        <Button htmlType="submit" className="self-start" disabled={busy || !courseId.trim()}>Create read grant</Button>
      </form>
      {token && <InlineAlert tone="info">Share this invitation token only with intended learners. It is displayed once: <code>{token}</code></InlineAlert>}
      {grants.length ? (
        <ul className="grid gap-3">
          {grants.map(grant => (
            <li key={grant.id} className="flex items-center justify-between gap-4 border-t border-border-subtle pt-4">
              <div className="min-w-0 break-words">
                <strong>{grant.scope}</strong>
                <p><code>{grant.target_id ?? "Invitation token"}</code></p>
                <p className="text-sm text-muted-foreground">{grant.actions.join(", ")}{grant.revoked_at ? " · revoked" : ""}</p>
              </div>
              <Button variant="secondary" size="sm" disabled={busy || !!grant.revoked_at} onClick={() => void run(async () => { await platformFetch(`/grants/${encodeURIComponent(grant.id)}`, { method: "DELETE" }); await load(); })}>Revoke</Button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">Load a course to see its current grants.</p>}
    </Card>
  );
}
