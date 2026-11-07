"use client";

import { useState } from "react";
import { platformFetch } from "../api";
import type { PageResult } from "../contracts";
import styles from "./sharing.module.css";

interface Grant { id: string; scope: string; target_id: string | null; actions: string[]; revoked_at: string | null }

export function GrantManager() {
  const [courseId, setCourseId] = useState("");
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
  return <section className={styles.card}><h2>Course access</h2><p className={styles.muted}>Only course owners and authorized organization managers can change grants. Read access does not permit edits or expose learner records.</p>{error && <p role="alert" className={styles.error}>{error}</p>}<form className={styles.form} onSubmit={event => { event.preventDefault(); void run(load); }}><label>Course ID<input required value={courseId} onChange={event => { setCourseId(event.target.value); setGrants([]); setToken(""); }} /></label><button className={styles.secondary} disabled={busy}>Load grants</button></form>
    <form className={styles.form} onSubmit={event => { event.preventDefault(); void run(async () => { const result = await platformFetch<Grant & { token: string | null }>(path, { method: "POST", body: { scope, target_id: scope === "unlisted" ? null : target.trim(), actions: ["course.read", "release.read", ...(exportAllowed ? ["release.export"] : [])] } }); setToken(result.token ?? ""); await load(); }); }}><label>Grant scope<select value={scope} onChange={event => setScope(event.target.value)}><option value="user">Invited account</option><option value="organization">Organization</option><option value="group">Group</option><option value="unlisted">Unlisted invitation token</option></select></label>{scope !== "unlisted" && <label>{scope === "user" ? "Account" : scope === "group" ? "Group" : "Organization"} ID<input required value={target} onChange={event => setTarget(event.target.value)} /></label>}<label className={styles.check}><input type="checkbox" checked={exportAllowed} onChange={event => setExportAllowed(event.target.checked)} />Allow export, subject to the course license</label><button disabled={busy || !courseId.trim()}>Create read grant</button></form>
    {token && <p className={styles.notice} role="status">Share this invitation token only with intended learners. It is displayed once: <code>{token}</code></p>}
    {grants.length ? <ul className={styles.list}>{grants.map(grant => <li className={styles.row} key={grant.id}><div><strong>{grant.scope}</strong><p><code>{grant.target_id ?? "Invitation token"}</code></p><p className={styles.muted}>{grant.actions.join(", ")}{grant.revoked_at ? " · revoked" : ""}</p></div><button className={styles.secondary} disabled={busy || !!grant.revoked_at} onClick={() => void run(async () => { await platformFetch(`/grants/${encodeURIComponent(grant.id)}`, { method: "DELETE" }); await load(); })}>Revoke</button></li>)}</ul> : <p className={styles.muted}>Load a course to see its current grants.</p>}
  </section>;
}
