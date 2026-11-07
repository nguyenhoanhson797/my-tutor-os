"use client";

import Link from "next/link";
import { useState } from "react";
import { platformFetch } from "../api";
import { usePlatformSession } from "../identity/SessionProvider";
import { isEmailVerified, VERIFICATION_REASON } from "../identity/verification";
import { GrantManager } from "./GrantManager";
import styles from "./sharing.module.css";

interface Job { id: string; state: string; error_code?: string | null; result_ref?: { kind: string; id: string } | null }
interface PackageReport { id: string; operation: string; course_id?: string; private?: boolean; asset_count: number; license: { identifier: string; attribution: string | string[]; allow_edit: boolean; allow_remix: boolean; allow_export: boolean } }

export function PackageWorkspace() {
  const { session } = usePlatformSession();
  const locked = !isEmailVerified(session);
  const [releaseId, setReleaseId] = useState("");
  const [uploadId, setUploadId] = useState("");
  const [job, setJob] = useState<Job | null>(null);
  const [report, setReport] = useState<PackageReport | null>(null);
  const [scanJob, setScanJob] = useState<Job | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [retryKey, setRetryKey] = useState<{ operation: string; key: string } | null>(null);
  const [token, setToken] = useState("");
  async function action(work: () => Promise<void>) {
    setBusy(true); setError(""); setMessage("");
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Request failed."); } finally { setBusy(false); }
  }
  async function start(operation: "export" | "import") {
    await action(async () => {
      const identity = `${operation}:${operation === "export" ? releaseId : uploadId}`;
      const key = retryKey?.operation === identity ? retryKey.key : crypto.randomUUID();
      setRetryKey({ operation: identity, key });
      const next = operation === "export"
        ? await platformFetch<Job>(`/releases/${encodeURIComponent(releaseId.trim())}/exports`, { method: "POST", idempotencyKey: key })
        : await platformFetch<Job>("/packages/imports", { method: "POST", idempotencyKey: key, body: { upload_id: uploadId.trim() } });
      setJob(next); setReport(null);
    });
  }
  async function refreshJob() {
    if (!job) return;
    await action(async () => {
      const next = await platformFetch<Job>(`/jobs/${encodeURIComponent(job.id)}`);
      setJob(next);
      if (next.state === "succeeded" && next.result_ref) setReport(await platformFetch<PackageReport>(`/packages/results/${encodeURIComponent(next.result_ref.id)}`));
    });
  }
  async function upload(file: File | undefined) {
    if (!file) return;
    if (!file.name.endsWith(".coursepkg") || file.size > 25 * 1024 * 1024) { setError("Choose a .coursepkg file under 25 MB."); return; }
    await action(async () => {
      const result = await platformFetch<{ id: string; status: string }>("/assets", { method: "POST", body: new Blob([file], { type: "application/zip" }), headers: { "X-Filename": file.name } });
      setUploadId(result.id);
      setScanJob(null);
      setMessage(`Uploaded into quarantine (${result.status}). Import becomes available only after the configured safety scanner approves the upload.`);
    });
  }
  async function requestScan() {
    await action(async () => {
      const next = await platformFetch<Job>(`/assets/${encodeURIComponent(uploadId.trim())}/scan`, { method: "POST", idempotencyKey: `scan:${uploadId.trim()}` });
      setScanJob(next);
      setMessage("Safety scan queued. Import remains unavailable until approval.");
    });
  }
  async function refreshScan() {
    if (!scanJob) return;
    await action(async () => {
      const next = await platformFetch<Job>(`/jobs/${encodeURIComponent(scanJob.id)}`);
      setScanJob(next);
      if (next.state === "succeeded") {
        await platformFetch(`/assets/${encodeURIComponent(uploadId.trim())}`);
        setMessage("Upload passed its configured safety scan. You can queue a private import.");
      }
    });
  }
  return <div className={styles.page}>
    <header className={styles.header}><div><p className={styles.eyebrow}>Sharing & portability</p><h1>Keep your courses connected.</h1><p className={styles.muted}>Grant access without sharing private learning records. Move licensed content into a private draft.</p></div><Link className={styles.link} href="/organizations">Organization workspace</Link></header>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {message && <p className={styles.notice} role="status">{message}</p>}
    <div className={styles.grid}>
      <section className={styles.card}><h2>Export a release</h2><p className={styles.muted}>Export a published release you own or have permission to export. Notes, progress, memory and credentials are never included.</p><form className={styles.form} onSubmit={event => { event.preventDefault(); void start("export"); }}><label>Release ID<input required value={releaseId} onChange={event => setReleaseId(event.target.value)} placeholder="Published release UUID" /></label><button disabled={busy}>Queue export</button></form></section>
      <section className={styles.card}><h2>Import a course package</h2><p className={styles.muted}>Assets pass through quarantine and scanning. Imports never publish automatically. Source licenses may prevent editing or remixing.</p><div className={styles.form}><label>Upload .coursepkg<input type="file" accept=".coursepkg" disabled={busy || locked} onChange={event => void upload(event.target.files?.[0])} /></label>{locked && <p className={styles.muted}>{VERIFICATION_REASON.upload}</p>}<form className={styles.form} onSubmit={event => { event.preventDefault(); void start("import"); }}><label>Upload ID<input required value={uploadId} onChange={event => { setUploadId(event.target.value); setScanJob(null); }} /></label><button type="button" className={styles.secondary} disabled={busy || !uploadId.trim()} onClick={() => void requestScan()}>Request safety scan</button>{scanJob && <div aria-live="polite"><p>Safety scan: <strong>{scanJob.state}</strong>{scanJob.error_code ? ` (${scanJob.error_code})` : ""}</p><button type="button" className={styles.secondary} disabled={busy} onClick={() => void refreshScan()}>Refresh scan status</button></div>}<button disabled={busy}>Queue private import</button></form></div></section>
    </div>
    {job && <section className={styles.card} aria-live="polite"><h2>Package job</h2><p>Status: <strong>{job.state}</strong>{job.error_code ? ` (${job.error_code})` : ""}</p><p className={styles.muted}>Jobs run durably in the background. Refresh to retrieve the final report.</p><div className={styles.row}><code>{job.id}</code><button className={styles.secondary} disabled={busy} onClick={() => void refreshJob()}>Refresh status</button>{["queued", "running"].includes(job.state) && <button className={styles.secondary} disabled={busy} onClick={() => void action(async () => setJob(await platformFetch<Job>(`/jobs/${encodeURIComponent(job.id)}/cancel`, { method: "POST" })))}>Cancel job</button>}</div>
      {report && <div className={styles.notice}><h3>{report.operation === "import" ? "Private draft ready" : "Export ready"}</h3><p>{report.asset_count} preserved assets · {report.license.identifier}</p><p>{Array.isArray(report.license.attribution) ? report.license.attribution.join(" · ") : report.license.attribution}</p><p>Editing: {report.license.allow_edit ? "permitted" : "restricted"}; remixing: {report.license.allow_remix ? "permitted" : "restricted"}.</p>{report.course_id && <Link className={styles.link} href={`/create/courses/${encodeURIComponent(report.course_id)}/course`}>Open imported draft</Link>}{report.operation === "export" && <a className={styles.link} href={`/api/v1/packages/results/${encodeURIComponent(report.id)}/download`}>Download .coursepkg</a>}</div>}
    </section>}
    <section className={styles.card}><h2>Accept an unlisted invitation</h2><form className={styles.form} onSubmit={event => { event.preventDefault(); void action(async () => { await platformFetch("/sharing/redeem", { method: "POST", body: { token } }); setToken(""); setMessage("Invitation accepted. The source owner can revoke this access at any time."); }); }}><label>Invitation token<input required value={token} onChange={event => setToken(event.target.value)} autoComplete="off" /></label><button disabled={busy}>Accept access</button></form></section>
    <GrantManager />
  </div>;
}
