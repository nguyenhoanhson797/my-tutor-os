"use client";

import { useSettings } from "@/features/settings/store/SettingsStore";
import { useStagedSettings } from "@/features/settings/store/useStagedSettings";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Check,
  CircleAlert,
  Download,
  Github,
  RefreshCw,
  RotateCw,
  ShieldCheck,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { Toggle } from "@/features/settings/components/Toggle";
import {
  SettingRow,
  SettingSection,
  SettingsPageHeader,
} from "@/features/settings/components/shared";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";
import Button from "@/shared/ui/Button";
import {
  checkAppUpdate,
  fetchAppUpdateJob,
  fetchAppUpdateStatus,
  requestAppUpdate,
  updateJobIsActive,
  type AppUpdateStatus,
  type InstallMode,
  type UpdateJob,
  type UpdateJobStatus,
} from "@/lib/app-update";
import { normalizeVersionTag } from "@/lib/version";

const POLL_INTERVAL_MS = 800;
const POLL_TIMEOUT_MS = 120_000;

const INSTALLATION_LABELS: Record<InstallMode, string> = {
  pypi: "PyPI package",
  source: "Source checkout",
  docker: "Docker container",
  unknown: "Unknown installation",
};

function jobTone(status: UpdateJobStatus) {
  if (status === "failed") return "text-destructive";
  if (status === "succeeded") return "text-success";
  return "text-info";
}

export default function AboutSettingsPage() {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState<AppUpdateStatus | null>(null);
  const [job, setJob] = useState<UpdateJob | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const { applying: savingChecks, draftRevision } = useSettings();
  const [liveChecks, setLiveChecks] = useState({ enabled: false });
  const [checks, setChecks] = useStagedSettings("update-checks", liveChecks, setLiveChecks);
  const [requesting, setRequesting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const next = await fetchAppUpdateStatus();
      setStatus(next);
      setLiveChecks({ enabled: next.check_enabled });
      setJob(next.job);
      setError(next.check_error || "");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : (t("Unable to load version information.") as string),
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  // Written out here rather than calling `load`, so every state update runs
  // after the await. `load` still serves the other callers below.
  useEffect(() => {
    void (async () => {
      try {
        const next = await fetchAppUpdateStatus();
        setStatus(next);
        setLiveChecks({ enabled: next.check_enabled });
        setJob(next.job);
        setError(next.check_error || "");
      } catch (cause) {
        setError(
          cause instanceof Error
            ? cause.message
            : (t("Unable to load version information.") as string),
        );
      } finally {
        setLoading(false);
      }
    })();
  }, [t, draftRevision]);

  const activeJob = Boolean(job && updateJobIsActive(job.status));
  useEffect(() => {
    if (!activeJob) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = Date.now() + POLL_TIMEOUT_MS;

    const poll = async () => {
      try {
        const next = await fetchAppUpdateJob();
        if (cancelled) return;
        if (next) {
          setJob(next);
          if (!updateJobIsActive(next.status)) {
            if (next.status === "succeeded") await load();
            return;
          }
        }
      } catch {
        // The backend is expected to disappear while the launcher updates and
        // restarts it. Keep polling until it reconnects or the deadline passes.
      }
      if (cancelled) return;
      if (Date.now() >= deadline) {
        setError(t("MyTutorOS did not reconnect before the update timeout."));
        return;
      }
      timer = setTimeout(poll, POLL_INTERVAL_MS);
    };

    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [activeJob, load, t]);

  const check = useCallback(async () => {
    setChecking(true);
    setError("");
    try {
      const next = await checkAppUpdate();
      setStatus(next);
      setLiveChecks({ enabled: next.check_enabled });
      setJob(next.job);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : (t("Unable to check for updates.") as string),
      );
    } finally {
      setChecking(false);
    }
  }, [t]);

  const changeChecks = (enabled: boolean) => setChecks({ enabled });

  const update = useCallback(async () => {
    setRequesting(true);
    setError("");
    try {
      const next = await requestAppUpdate();
      setJob(next);
      setConfirmOpen(false);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : (t("Unable to start the update.") as string),
      );
    } finally {
      setRequesting(false);
    }
  }, [t]);

  const currentVersion =
    normalizeVersionTag(status?.current_version) ??
    normalizeVersionTag(process.env.NEXT_PUBLIC_APP_VERSION) ??
    "—";
  const latestVersion = normalizeVersionTag(status?.release?.version);
  const checkedAtValue = status?.checked_at;
  const checkedAt = useMemo(() => {
    if (!checkedAtValue) return "";
    const parsed = new Date(checkedAtValue);
    if (Number.isNaN(parsed.getTime())) return "";
    return parsed.toLocaleString(
      i18n.language?.toLowerCase().startsWith("zh") ? "zh-CN" : "en-US",
      { dateStyle: "medium", timeStyle: "short" },
    );
  }, [i18n.language, checkedAtValue]);

  const installMode = status?.installation.mode ?? "unknown";
  const buildCommit = (process.env.NEXT_PUBLIC_BUILD_COMMIT ?? "").trim();
  const buildTime = (process.env.NEXT_PUBLIC_BUILD_TIME ?? "").trim();
  const builtAt = useMemo(() => {
    if (!buildTime) return "";
    const parsed = new Date(buildTime);
    if (Number.isNaN(parsed.getTime())) return "";
    return parsed.toLocaleString(
      i18n.language?.toLowerCase().startsWith("zh") ? "zh-CN" : "en-US",
      { dateStyle: "medium", timeStyle: "short" },
    );
  }, [i18n.language, buildTime]);
  const buildStamp = `${currentVersion} · ${buildCommit || "—"}`;
  const canUpdate = Boolean(
    status?.is_admin &&
    status.check_enabled &&
    status.update_available &&
    status.installation.automatic_update &&
    status.launcher_managed &&
    !activeJob,
  );
  const upToDate = Boolean(status?.release && !status.update_available);

  return (
    <div data-tour="tour-about" className="pb-8">
      <SettingsPageHeader
        title={t("About")}
        description={t(
          "MyTutorOS version, release channel, and the safest update path for this installation.",
        )}
      />

      <section className="mb-10 border-y border-border/60 py-7">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="mb-2 flex items-center gap-2 text-size-micro font-label uppercase tracking-[0.16em] text-muted-foreground">
              <span className="h-1.5 w-1.5 rounded-full bg-success" />
              {t("Running version")}
            </div>
            <div className="font-sans text-size-4xl font-strong leading-none tracking-[-0.035em] text-foreground">
              {currentVersion}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {status?.release?.url && (
              <a
                href={status.release.url}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center gap-1.5 rounded-control px-3 py-1.5 text-size-xs font-label text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                {t("Release notes")}
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            )}
            {status?.is_admin && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                loading={checking}
                disabled={!status.check_enabled || activeJob}
                icon={<RefreshCw className="h-3.5 w-3.5" />}
                onClick={() => void check()}
              >
                {t("Check now")}
              </Button>
            )}
            {canUpdate && (
              <Button
                type="button"
                size="sm"
                icon={<Download className="h-3.5 w-3.5" />}
                onClick={() => setConfirmOpen(true)}
              >
                {t("Update to {{version}}", { version: latestVersion ?? "" })}
              </Button>
            )}
          </div>
        </div>
      </section>

      {error && (
        <div className="mb-7 flex items-start gap-2 border-l-2 border-destructive/70 py-1 pl-3 text-size-xs leading-relaxed text-destructive">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <SettingSection title={t("Software")}>
        <SettingRow
          title={t("Current version")}
          control={<CodeValue value={currentVersion} />}
        />
        <SettingRow
          title={t("Build")}
          description={t("The web build running in this window")}
          control={
            <span data-testid="web-build-stamp" data-build-commit={buildCommit}>
              <CodeValue value={buildStamp} />
            </span>
          }
        />
        <SettingRow
          title={t("Built")}
          control={<CodeValue value={builtAt || "—"} />}
        />
        <SettingRow
          title={t("Installation")}
          description={t(
            status?.installation.reason || "How MyTutorOS is installed here.",
          )}
          control={
            <span className="text-size-xs text-foreground">
              {t(INSTALLATION_LABELS[installMode])}
            </span>
          }
        />
        <SettingRow
          title={t("Release channel")}
          description={t(
            "Only stable, published MyTutorOS releases are considered.",
          )}
          control={
            <span className="text-size-xs text-foreground">
              {t("Stable")}
            </span>
          }
        />
      </SettingSection>

      <SettingSection
        title={t("Updates")}
        description={t(
          "Version checks are cached for 24 hours. MyTutorOS never installs an update without confirmation.",
        )}
      >
        <SettingRow
          title={t("Check for updates")}
          description={t(
            "Turn this off for offline or controlled deployments.",
          )}
          control={
            status?.is_admin ? (
              <Toggle
                checked={checks.enabled}
                disabled={loading || savingChecks || activeJob}
                label={t("Check for updates")}
                onChange={(enabled) => void changeChecks(enabled)}
              />
            ) : (
              <span className="text-size-xs text-muted-foreground">
                {status?.check_enabled ? t("On") : t("Off")}
              </span>
            )
          }
        />
        <SettingRow
          title={t("Latest stable release")}
          description={
            checkedAt
              ? t("Last checked {{time}}", { time: checkedAt })
              : status?.check_enabled
                ? t("Not checked yet")
                : t("Version checks are disabled.")
          }
          control={
            <div className="flex items-center gap-2">
              {upToDate && <Check className="h-3.5 w-3.5 text-success" />}
              <CodeValue value={latestVersion ?? "—"} />
            </div>
          }
        />

        {status?.release?.migration_warning && (
          <div className="flex items-start gap-2 border-t border-border/50 py-3.5 text-size-xs leading-relaxed text-warning">
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            {t(
              "This release mentions migrations or breaking changes. Read the release notes before updating.",
            )}
          </div>
        )}

        {status?.release?.excerpt && (
          <div className="border-t border-border/50 py-4">
            <div className="mb-2 text-size-micro font-label uppercase tracking-[0.14em] text-muted-foreground">
              {status.release.name || t("What changed")}
            </div>
            <p className="max-w-2xl whitespace-pre-line text-size-xs leading-6 text-muted-foreground">
              {status.release.excerpt}
            </p>
          </div>
        )}

        {status && !status.installation.automatic_update && (
          <div className="border-t border-border/50 py-4">
            <div className="mb-2 flex items-center gap-2 text-size-xs font-label text-foreground">
              <ShieldCheck className="h-4 w-4 text-muted-foreground" />
              {t("Managed by your installation")}
            </div>
            <p className="mb-3 text-size-xs leading-relaxed text-muted-foreground">
              {t(status.installation.reason)}
            </p>
            <code className="block overflow-x-auto rounded-control bg-accent/60 px-3 py-2 text-size-micro text-foreground">
              {status.installation.command}
            </code>
          </div>
        )}

        {job && (
          <div
            className="border-t border-border/50 py-4"
            aria-live="polite"
          >
            <div
              className={`flex items-center gap-2 text-size-xs font-label ${jobTone(job.status)}`}
            >
              {updateJobIsActive(job.status) ? (
                <RotateCw className="h-3.5 w-3.5 animate-spin" />
              ) : job.status === "succeeded" ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <CircleAlert className="h-3.5 w-3.5" />
              )}
              {t(`updateJob.${job.status}`)}
            </div>
            {job.error && (
              <p className="mt-2 text-size-xs text-destructive">
                {job.error}
              </p>
            )}
          </div>
        )}
      </SettingSection>

      <SettingSection title={t("Project")}>
        <ResourceRow
          title={t("GitHub")}
          description={t("Source code, issues, and contributions")}
          href="https://github.com/HKUDS/DeepTutor"
          icon={<Github className="h-4 w-4" />}
        />
        <ResourceRow
          title={t("Documentation")}
          description={t("Installation, configuration, and guides")}
          href="https://docs.deeptutor.info"
          icon={<ArrowUpRight className="h-4 w-4" />}
        />
      </SettingSection>

      <ConfirmDialog
        open={confirmOpen}
        title={t("Update and restart MyTutorOS?")}
        confirmLabel={t("Update and restart")}
        busy={requesting}
        busyLabel={t("Preparing update…")}
        onConfirm={() => void update()}
        onCancel={() => setConfirmOpen(false)}
      >
        {t(
          "MyTutorOS will briefly stop, install {{version}}, and reopen with the same settings. Active conversations must finish first.",
          { version: latestVersion ?? "" },
        )}
      </ConfirmDialog>
    </div>
  );
}

function CodeValue({ value }: { value: string }) {
  return (
    <code className="rounded-control bg-accent/60 px-2 py-1 text-size-micro tabular-nums text-foreground">
      {value}
    </code>
  );
}

function ResourceRow({
  title,
  description,
  href,
  icon,
}: {
  title: string;
  description: string;
  href: string;
  icon: React.ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="group flex items-center justify-between gap-5 border-t border-border/50 py-3.5 first:border-t-0"
    >
      <div>
        <div className="text-size-compact font-label text-foreground">
          {title}
        </div>
        <p className="mt-1 text-size-xs text-muted-foreground">
          {description}
        </p>
      </div>
      <span className="text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-foreground">
        {icon}
      </span>
    </a>
  );
}
