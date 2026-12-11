"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { configuredMarketplaceSigningKey } from "@/shared/api/marketplace/config";
import type { MarketplaceClient } from "@/shared/api/marketplace/client";
import type { Category, Entitlement, Level, Listing } from "@/shared/api/marketplace/contract";
import { Badge, Button, Field, InlineAlert, buttonClass } from "@/shared/ui";
import { Input, Select } from "@/shared/ui/antd";
import {
  attachReleasePackage,
  installEntitlement,
  publishCourse,
  type LocalCourseOption,
  type LocalPackageOps,
  type LocalReleaseOption,
} from "./publish-install";

const CATEGORIES: Category[] = [
  "programming",
  "data-ai",
  "design",
  "business",
  "languages",
  "mathematics",
  "science",
  "humanities",
  "other",
];

const LEVELS: Level[] = ["beginner", "intermediate", "advanced"];

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Request failed.";
}

/**
 * Publish, discover and install from the marketplace account card: the smallest surface that
 * proves the round trip. The local half arrives as `loadLocal` from the settings page (see
 * publish-install.ts); everything marketplace goes through the signed-in client, so a signed-out
 * or unconfigured build never reaches this panel at all.
 */
export default function MarketplacePublishInstall({
  client,
  loadLocal,
}: {
  client: MarketplaceClient;
  loadLocal: () => Promise<LocalPackageOps>;
}) {
  const { t } = useTranslation();
  const [local, setLocal] = useState<LocalPackageOps | null>(null);
  const [courses, setCourses] = useState<LocalCourseOption[]>([]);
  const [releases, setReleases] = useState<LocalReleaseOption[]>([]);
  const [courseId, setCourseId] = useState("");
  const [releaseId, setReleaseId] = useState("");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [category, setCategory] = useState<Category>("other");
  const [language, setLanguage] = useState("en");
  const [level, setLevel] = useState<Level>("beginner");
  const [duration, setDuration] = useState("60");
  const [allowExport, setAllowExport] = useState(true);
  const [pendingUpload, setPendingUpload] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Listing[] | null>(null);
  const [library, setLibrary] = useState<Entitlement[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [installedCourseId, setInstalledCourseId] = useState<string | null>(null);

  // Loaded once, on mount: the loader's identity is the caller's business, not a reason to
  // reload the course list after every render.
  const loadLocalRef = useRef(loadLocal);
  useEffect(() => {
    loadLocalRef.current = loadLocal;
  });
  useEffect(() => {
    let active = true;
    loadLocalRef
      .current()
      .then(async ops => {
        const loaded = await ops.listCourses();
        if (!active) return;
        setLocal(ops);
        setCourses(loaded);
      })
      .catch(() => {
        if (active) setError(t("Your local course operations could not be loaded."));
      });
    return () => {
      active = false;
    };
  }, [t]);

  useEffect(() => {
    if (!local || !courseId) return;
    let active = true;
    local
      .listReleases(courseId)
      .then(loaded => {
        if (!active) return;
        setReleases(loaded);
        setReleaseId(loaded[0]?.id ?? "");
      })
      .catch(() => {
        if (active) setError(t("Your local course operations could not be loaded."));
      });
    return () => {
      active = false;
    };
  }, [local, courseId, t]);

  const chooseCourse = (next: string) => {
    setCourseId(next);
    const course = courses.find(item => item.id === next);
    if (!course) return;
    setTitle(course.title);
    setSummary(course.description.slice(0, 280));
    if (course.language) setLanguage(course.language);
    if (course.level) setLevel(course.level);
  };

  async function run(label: string, work: () => Promise<void>) {
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      await work();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(null);
    }
  }

  const publish = () =>
    run("publish", async () => {
      if (!local || !courseId || !releaseId) throw new Error(t("Choose a course and a release first."));
      const minutes = Number.parseInt(duration, 10);
      if (!Number.isFinite(minutes) || minutes < 1) throw new Error(t("Enter a duration of at least one minute."));
      const { listing } = await publishCourse(
        client,
        local,
        {
          courseId,
          submission: {
            release_id: releaseId,
            title: title.trim(),
            summary: summary.trim(),
            category,
            language: language.trim() || "en",
            level,
            duration_minutes: minutes,
            allow_export: allowExport,
          },
        },
        submitted => setPendingUpload(submitted.release_id),
      );
      setPendingUpload(null);
      setNotice(t("Published {{title}} — {{status}}. The package was uploaded.", { title: listing.title, status: listing.status }));
    });

  const retryUpload = () =>
    run("upload", async () => {
      if (!local || !pendingUpload) return;
      await attachReleasePackage(client, local, pendingUpload);
      setPendingUpload(null);
      setNotice(t("Published {{title}} — {{status}}. The package was uploaded.", { title, status: "pending" }));
    });

  const search = () =>
    run("search", async () => {
      const page = await client.searchCatalogListings({ q: query.trim() || undefined, limit: 20 });
      setResults(page.items);
    });

  const loadLibrary = () =>
    run("library", async () => {
      const page = await client.listEntitlements({ limit: 50 });
      setLibrary(page.items);
    });

  const install = (entitlement: Entitlement) =>
    run("install", async () => {
      if (!local) return;
      const result = await installEntitlement(client, local, entitlement.id, configuredMarketplaceSigningKey());
      setInstalledCourseId(result.courseId);
      setNotice(t("Installed. Open the imported draft."));
    });

  return (
    <div className="space-y-6 border-t border-border pt-5">
      <h3 className="font-heading text-size-base font-label text-foreground">{t("Publish and install from the marketplace")}</h3>
      {error && <InlineAlert tone="danger">{error}</InlineAlert>}
      {notice && (
        <InlineAlert tone="success">
          {notice}{" "}
          {installedCourseId && (
            <a className={buttonClass({ variant: "secondary", size: "sm" })} href={`/create/courses/${encodeURIComponent(installedCourseId)}/course`}>
              {t("Open the imported draft")}
            </a>
          )}
        </InlineAlert>
      )}

      <div className="space-y-3">
        <h4 className="text-size-sm font-label text-foreground">{t("Find a course")}</h4>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={event => {
            event.preventDefault();
            void search();
          }}
        >
          <Field label={t("Search")} className="min-w-56 flex-1">
            <Input aria-label={t("Search titles, topics or creators")} value={query} onChange={event => setQuery(event.target.value)} />
          </Field>
          <Button htmlType="submit" variant="secondary" loading={busy === "search"}>
            {t("Search")}
          </Button>
        </form>
        {results && (
          <ul className="space-y-1" aria-live="polite">
            {results.map(listing => (
              <li key={listing.id} className="text-size-compact text-muted-foreground">
                <span className="font-label text-foreground">{listing.title}</span> · {listing.creator.display_name}
              </li>
            ))}
            {results.length === 0 && <li className="text-size-compact text-muted-foreground">{t("No listings match that search.")}</li>}
          </ul>
        )}
      </div>

      <div className="space-y-3">
        <h4 className="text-size-sm font-label text-foreground">{t("Publish a local course")}</h4>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("Course")}>
            <Select
              value={courseId || undefined}
              onChange={chooseCourse}
              options={courses.map(course => ({ value: course.id, label: course.title }))}
              placeholder={t("Choose a course")}
              disabled={!local || busy !== null}
              className="w-full"
            />
          </Field>
          <Field label={t("Release")}>
            <Select
              value={releaseId || undefined}
              onChange={setReleaseId}
              options={releases.map(release => ({ value: release.id, label: release.label }))}
              placeholder={t("Choose a release")}
              disabled={!local || !courseId || busy !== null}
              className="w-full"
            />
          </Field>
          <Field label={t("Title")}>
            <Input value={title} onChange={event => setTitle(event.target.value)} disabled={!local || busy !== null} />
          </Field>
          <Field label={t("Category")}>
            <Select
              value={category}
              onChange={(next: Category) => setCategory(next)}
              options={CATEGORIES.map(value => ({ value, label: value }))}
              disabled={!local || busy !== null}
              className="w-full"
            />
          </Field>
          <Field label={t("Language")}>
            <Input value={language} onChange={event => setLanguage(event.target.value)} disabled={!local || busy !== null} />
          </Field>
          <Field label={t("Level")}>
            <Select
              value={level}
              onChange={(next: Level) => setLevel(next)}
              options={LEVELS.map(value => ({ value, label: value }))}
              disabled={!local || busy !== null}
              className="w-full"
            />
          </Field>
          <Field label={t("Duration (minutes)")}>
            <Input value={duration} inputMode="numeric" onChange={event => setDuration(event.target.value)} disabled={!local || busy !== null} />
          </Field>
        </div>
        <Field label={t("Summary")}>
          <Input value={summary} onChange={event => setSummary(event.target.value)} disabled={!local || busy !== null} />
        </Field>
        <label className="flex items-center gap-2 text-size-compact text-muted-foreground">
          <input type="checkbox" checked={allowExport} onChange={event => setAllowExport(event.target.checked)} disabled={!local || busy !== null} />
          {t("Allow export and installation")}
        </label>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => void publish()} loading={busy === "publish"} disabled={!local || !courseId || !releaseId}>
            {t("Publish to the marketplace")}
          </Button>
          {pendingUpload && (
            <Button variant="secondary" onClick={() => void retryUpload()} loading={busy === "upload"}>
              {t("Retry the package upload")}
            </Button>
          )}
        </div>
      </div>

      <div className="space-y-3">
        <h4 className="text-size-sm font-label text-foreground">{t("My marketplace library")}</h4>
        <Button variant="secondary" onClick={() => void loadLibrary()} loading={busy === "library"}>
          {t("Load my library")}
        </Button>
        {library && (
          <ul className="space-y-2" aria-live="polite">
            {library.map(entitlement => (
              <li key={entitlement.id} className="flex flex-wrap items-center gap-2 text-size-compact text-muted-foreground">
                <span className="font-label text-foreground">{entitlement.listing.title}</span>
                {entitlement.status !== "active" && <Badge tone="neutral">{entitlement.status}</Badge>}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void install(entitlement)}
                  loading={busy === "install"}
                  disabled={!local || entitlement.status !== "active"}
                >
                  {t("Install")}
                </Button>
              </li>
            ))}
            {library.length === 0 && <li className="text-size-compact text-muted-foreground">{t("No courses in your marketplace library yet.")}</li>}
          </ul>
        )}
      </div>
    </div>
  );
}
