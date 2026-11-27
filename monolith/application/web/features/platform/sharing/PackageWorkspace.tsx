"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { platformFetch } from "@/shared/api/platform";
import { useAssetDrop } from "@/shared/upload/useAssetDrop";
import { usePlatformSession } from "../identity/SessionProvider";
import { isEmailVerified, VERIFICATION_REASON } from "../identity/verification";
import { Button, Card, Field, InlineAlert, PageContainer, PageHeader, buttonClass } from "@/shared/ui";
import { Input } from "@/shared/ui/antd";
import { GrantManager } from "./GrantManager";
import { IdSelect, useReleaseOptions } from "./IdSelect";

interface Job { id: string; state: string; error_code?: string | null; result_ref?: { kind: string; id: string } | null }
interface PackageReport { id: string; operation: string; course_id?: string; private?: boolean; asset_count: number; license: { identifier: string; attribution: string | string[]; allow_edit: boolean; allow_remix: boolean; allow_export: boolean } }

export function PackageWorkspace() {
  const { t } = useTranslation();
  const { session } = usePlatformSession();
  const locked = !isEmailVerified(session);
  const [releaseId, setReleaseId] = useState("");
  const releases = useReleaseOptions();
  const [uploadId, setUploadId] = useState("");
  const [job, setJob] = useState<Job | null>(null);
  const [report, setReport] = useState<PackageReport | null>(null);
  const [scanJob, setScanJob] = useState<Job | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [retryKey, setRetryKey] = useState<{ operation: string; key: string } | null>(null);
  const [token, setToken] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  // An import takes one package; a multi-file drop keeps the first and says so.
  const { dragging, notice, dropProps } = useAssetDrop({
    disabled: busy || locked,
    onFiles: files => void upload(files[0]),
  });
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
  return (
    <PageContainer className="space-y-6">
      <PageHeader
        eyebrow={t("Sharing & portability")}
        title={t("Keep your courses connected.")}
        description={t("Grant access without sharing private learning records. Move licensed content into a private draft.")}
        actions={<Link href="/organizations" className={buttonClass({ variant: "secondary", size: "md" })}>Organization workspace</Link>}
      />
      {error && <InlineAlert tone="danger">{error}</InlineAlert>}
      {message && <InlineAlert tone="info">{message}</InlineAlert>}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-4 p-card-lg">
          <h2 className="text-xl font-heading text-foreground">Export a release</h2>
          <p className="text-sm leading-6 text-muted-foreground">Export a published release you own or have permission to export. Notes, progress, memory and credentials are never included.</p>
          <form className="flex flex-col items-start gap-4" onSubmit={event => { event.preventDefault(); void start("export"); }}>
            <IdSelect kind="release" label="Release ID" className="w-full" value={releaseId} onChange={setReleaseId} picker={releases} />
            <Button htmlType="submit" disabled={busy || releases.status !== "ready" || !releaseId}>Queue export</Button>
          </form>
        </Card>
        <Card className="space-y-4 p-card-lg">
          <h2 className="text-xl font-heading text-foreground">Import a course package</h2>
          <p className="text-sm leading-6 text-muted-foreground">Assets pass through quarantine and scanning. Imports never publish automatically. Source licenses may prevent editing or remixing.</p>
          <div
            {...dropProps}
            className={`flex flex-col items-start gap-4 rounded-card ${
              dragging ? "ring-2 ring-primary" : ""
            }`}
          >
            <input
              ref={fileInput}
              type="file"
              accept=".coursepkg"
              hidden
              aria-label={t("Upload .coursepkg")}
              disabled={busy || locked}
              onChange={event => void upload(event.target.files?.[0])}
            />
            <Button variant="secondary" disabled={busy || locked} onClick={() => fileInput.current?.click()}>
              {t("Choose .coursepkg file")}
            </Button>
            {notice && <p className="text-sm text-destructive">{notice}</p>}
            {locked && <p className="text-sm text-muted-foreground">{VERIFICATION_REASON.upload}</p>}
            <form className="flex w-full flex-col items-start gap-4" onSubmit={event => { event.preventDefault(); void start("import"); }}>
              <Field label="Upload ID" className="w-full">
                <Input required value={uploadId} onChange={event => { setUploadId(event.target.value); setScanJob(null); }} />
              </Field>
              <Button variant="secondary" disabled={busy || !uploadId.trim()} onClick={() => void requestScan()}>Request safety scan</Button>
              {scanJob && (
                <div aria-live="polite" className="flex flex-col items-start gap-3">
                  <p>Safety scan: <strong>{scanJob.state}</strong>{scanJob.error_code ? ` (${scanJob.error_code})` : ""}</p>
                  <Button variant="secondary" disabled={busy} onClick={() => void refreshScan()}>Refresh scan status</Button>
                </div>
              )}
              <Button htmlType="submit" disabled={busy}>Queue private import</Button>
            </form>
          </div>
        </Card>
      </div>
      {job && (
        <Card className="space-y-3 p-card-lg" aria-live="polite">
          <h2 className="text-xl font-heading text-foreground">Package job</h2>
          <p>Status: <strong>{job.state}</strong>{job.error_code ? ` (${job.error_code})` : ""}</p>
          <p className="text-sm text-muted-foreground">Jobs run durably in the background. Refresh to retrieve the final report.</p>
          <div className="flex flex-wrap items-center gap-3">
            <code className="break-all text-sm">{job.id}</code>
            <Button variant="secondary" disabled={busy} onClick={() => void refreshJob()}>Refresh status</Button>
            {["queued", "running"].includes(job.state) && (
              <Button variant="secondary" disabled={busy} onClick={() => void action(async () => setJob(await platformFetch<Job>(`/jobs/${encodeURIComponent(job.id)}/cancel`, { method: "POST" })))}>Cancel job</Button>
            )}
          </div>
          {report && (
            <InlineAlert tone="success">
              <div className="space-y-2">
                <h3 className="font-heading">{report.operation === "import" ? "Private draft ready" : "Export ready"}</h3>
                <p>{report.asset_count} preserved assets · {report.license.identifier}</p>
                <p>{Array.isArray(report.license.attribution) ? report.license.attribution.join(" · ") : report.license.attribution}</p>
                <p>Editing: {report.license.allow_edit ? "permitted" : "restricted"}; remixing: {report.license.allow_remix ? "permitted" : "restricted"}.</p>
                {report.course_id && <Link className={buttonClass({ variant: "secondary", size: "sm" })} href={`/create/courses/${encodeURIComponent(report.course_id)}/course`}>Open imported draft</Link>}
                {report.operation === "export" && <a className={buttonClass({ variant: "secondary", size: "sm" })} href={`/api/v1/packages/results/${encodeURIComponent(report.id)}/download`}>Download .coursepkg</a>}
              </div>
            </InlineAlert>
          )}
        </Card>
      )}
      <Card className="space-y-4 p-card-lg">
        <h2 className="text-xl font-heading text-foreground">Accept an unlisted invitation</h2>
        <form className="flex flex-col items-start gap-4" onSubmit={event => { event.preventDefault(); void action(async () => { await platformFetch("/sharing/redeem", { method: "POST", body: { token } }); setToken(""); setMessage("Invitation accepted. The source owner can revoke this access at any time."); }); }}>
          <Field label="Invitation token" className="w-full">
            <Input required value={token} onChange={event => setToken(event.target.value)} autoComplete="off" />
          </Field>
          <Button htmlType="submit" disabled={busy}>Accept access</Button>
        </form>
      </Card>
      <GrantManager />
    </PageContainer>
  );
}
