"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Input, InputNumber, Select, Skeleton, Switch, Tag } from "@/shared/ui/antd";
import type { CourseLicense } from "@/shared/contracts/platform";
import {
  createGrant,
  errorMessage,
  inviteToCourse,
  listGrants,
  listMyListings,
  listReleases,
  revokeGrant,
  submitListing,
  type GrantView,
  type ListingView,
} from "../api";
import { ReleaseHistory } from "../releases/ReleaseHistory";
import { latestRelease } from "../releases/latest";
import { grantScopeLabel, grantTargetLabel, listingStateLabel } from "../labels";
import { useSyncedState } from "../useSyncedState";
import { useCourseMetadata } from "../useCourseMetadata";
import { useStudio } from "../StudioContext";
import { TextField } from "../editors/fields";
import { LicensePicker } from "./LicensePicker";
import { PublishAction } from "./PublishAction";
import { DeleteCourseDialog } from "../DeleteCourseDialog";
import type { RemovalOutcome } from "../courseRemoval";
import { Button as KitButton } from "@/shared/ui";
import { notify } from "@/shared/state/notifications";
import { useRouter } from "next/navigation";

function Section({
  title,
  children,
  id,
}: {
  title: string;
  children: React.ReactNode;
  id?: string;
}) {
  return (
    <section id={id} className="space-y-3 rounded-card border border-border bg-card p-card">
      <h2 className="text-sm font-strong text-foreground">{title}</h2>
      {children}
    </section>
  );
}

export function SettingsTab() {
  const { t } = useTranslation();
  const { draft } = useStudio();
  const { save, error } = useCourseMetadata();
  const content = draft.content;
  const [visibility, setVisibility] = useSyncedState(content?.visibility ?? "private");

  if (!content) return <Skeleton active paragraph={{ rows: 8 }} />;
  const policy = content.assessment_policy ?? { max_attempts: 3, feedback: "immediate" as const };
  const license: CourseLicense =
    content.license ?? {
      id: "all-rights-reserved",
      attribution: [],
      allow_edit: true,
      allow_remix: false,
      allow_export: false,
    };

  // Merged into the stored license, so a change made before the last save finished is not undone.
  const saveLicense = (change: Partial<CourseLicense>) =>
    save(fresh => ({ license: { ...(fresh.license ?? license), ...change } }));

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {error ? <Alert type="error" showIcon message={error} /> : null}
      <Section title={t("Visibility")}>
        <Select
          aria-label={t("Visibility")}
          className="w-full sm:w-72"
          value={visibility}
          onChange={next => {
            setVisibility(next);
            void save({ visibility: next });
          }}
          options={[
            { value: "private", label: t("Private") },
            { value: "unlisted", label: t("Unlisted") },
            { value: "public", label: t("Public") },
          ]}
        />
        {visibility === "public" ? (
          <Alert
            type="info"
            showIcon
            message={t("A public course needs a listing before learners can find it.")}
            description={
              <a href="#listing" className="underline underline-offset-2">
                {t("Submit a listing")}
              </a>
            }
          />
        ) : null}
      </Section>

      <Section title={t("Assessment policy")}>
        <label className="block text-sm">
          <span className="mb-1 block font-label">{t("Maximum attempts")}</span>
          <InputNumber
            aria-label={t("Maximum attempts")}
            min={1}
            max={100}
            value={policy.max_attempts}
            onChange={value => {
              if (typeof value === "number") {
                void save({
                  assessment_policy: { ...policy, max_attempts: value },
                });
              }
            }}
            className="w-40"
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-label">{t("Feedback timing")}</span>
          <Select
            aria-label={t("Feedback timing")}
            className="w-full sm:w-72"
            value={policy.feedback}
            onChange={feedback =>
              void save({ assessment_policy: { ...policy, feedback } })
            }
            options={[
              { value: "immediate", label: t("After each answer") },
              { value: "after_completion", label: t("After the lesson") },
            ]}
          />
        </label>
      </Section>

      <Section title={t("License")}>
        <LicensePicker value={license.id} onChange={id => saveLicense({ id })} />
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm">
            <Switch
              aria-label={t("Allow editing")}
              checked={license.allow_edit}
              onChange={allow_edit => void saveLicense({ allow_edit })}
            />
            {t("Allow editing")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Switch
              aria-label={t("Allow remixing")}
              checked={license.allow_remix}
              onChange={allow_remix => void saveLicense({ allow_remix })}
            />
            {t("Allow remixing")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Switch
              aria-label={t("Allow export")}
              checked={license.allow_export}
              onChange={allow_export => void saveLicense({ allow_export })}
            />
            {t("Allow export")}
          </label>
        </div>
      </Section>

      <SharingSection />
      <ListingSection />
      <Section title={t("Release history")}>
        <ReleaseHistory />
      </Section>
      <Section title={t("Publish")}>
        <PublishAction />
      </Section>
      <RemoveCourseSection />
    </div>
  );
}

function SharingSection() {
  const { t } = useTranslation();
  const { courseId } = useStudio();
  const [grants, setGrants] = useState<GrantView[]>([]);
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const page = await listGrants(courseId);
      setGrants(page.items);
    } catch (caught) {
      setError(errorMessage(caught, t("Sharing settings could not be loaded.")));
    }
  }, [courseId, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- grants request owns this state
    void load();
  }, [load]);

  async function invite() {
    if (!email.trim() || busy) return;
    setBusy(true);
    try {
      await inviteToCourse(courseId, email.trim());
      setEmail("");
      setError("");
    } catch (caught) {
      setError(errorMessage(caught, t("The invitation could not be sent.")));
    } finally {
      setBusy(false);
    }
  }

  async function link() {
    setBusy(true);
    try {
      const grant = await createGrant(courseId, "unlisted");
      setToken(grant.token ?? "");
      await load();
    } catch (caught) {
      setError(errorMessage(caught, t("The share link could not be created.")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title={t("Sharing and invites")}>
      {error ? <Alert type="error" showIcon message={error} /> : null}
      <ul className="space-y-1">
        {grants.map(grant => (
          <li
            key={grant.id}
            className="flex flex-wrap items-center gap-2 rounded-control border border-border px-3 py-2 text-sm"
          >
            <Tag>{grantScopeLabel(grant.scope, t)}</Tag>
            <span className="text-muted-foreground">{grantTargetLabel(grant, t)}</span>
            {grant.revoked_at ? <Tag color="red">{t("Revoked")}</Tag> : null}
            <Button
              size="small"
              type="text"
              danger
              disabled={Boolean(grant.revoked_at)}
              onClick={() => void revokeGrant(grant.id).then(load)}
            >
              {t("Revoke")}
            </Button>
          </li>
        ))}
        {grants.length === 0 ? (
          <li className="text-sm text-muted-foreground">{t("Not shared with anyone yet.")}</li>
        ) : null}
      </ul>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-56 flex-1 text-sm">
          <span className="mb-1 block font-label">{t("Invite by email")}</span>
          <Input
            aria-label={t("Invite by email")}
            type="email"
            value={email}
            onChange={event => setEmail(event.target.value)}
          />
        </label>
        <Button loading={busy} disabled={!email.trim()} onClick={() => void invite()}>
          {t("Send invite")}
        </Button>
        <Button loading={busy} onClick={() => void link()}>
          {t("Create unlisted link")}
        </Button>
      </div>
      {token ? (
        <p className="break-all text-xs text-muted-foreground">
          {t("Share token")}: <code>{token}</code>
        </p>
      ) : null}
    </Section>
  );
}

function ListingSection() {
  const { t } = useTranslation();
  const { courseId } = useStudio();
  const [releaseId, setReleaseId] = useState<string | null>(null);
  const [listing, setListing] = useState<ListingView | null>(null);
  const [category, setCategory] = useState("technology");
  const [language, setLanguage] = useState("en");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const releases = await listReleases(courseId);
      const latest = latestRelease(releases.items);
      setReleaseId(latest?.id ?? null);
      const mine = await listMyListings();
      setListing(latest ? mine.items.find(item => item.release_id === latest.id) ?? null : null);
      setError("");
    } catch (caught) {
      setError(errorMessage(caught, t("Listing state could not be loaded.")));
    } finally {
      setLoading(false);
    }
  }, [courseId, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- grants request owns this state
    void load();
  }, [load]);

  async function submit() {
    if (!releaseId || busy) return;
    setBusy(true);
    try {
      await submitListing({ release_id: releaseId, category, language });
      await load();
    } catch (caught) {
      setError(errorMessage(caught, t("The listing could not be submitted.")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title={t("Marketplace listing")} id="listing">
      {error ? <Alert type="error" showIcon message={error} /> : null}
      {loading ? (
        <Skeleton active paragraph={{ rows: 1 }} />
      ) : !releaseId ? (
        <p className="text-sm text-muted-foreground">
          {t("Publish a release before submitting a listing.")}
        </p>
      ) : (
        <div className="space-y-3">
          {listing ? (
            <Tag color="blue">
              {t("Listing state: {{state}}", { state: listingStateLabel(listing.state, t) })}
            </Tag>
          ) : (
            <Tag>{t("Not listed")}</Tag>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField
              label={t("Category")}
              value={category}
              onChange={setCategory}
            />
            <TextField label={t("Listing language")} value={language} onChange={setLanguage} />
          </div>
          <Button type="primary" loading={busy} onClick={() => void submit()}>
            {listing ? t("Resubmit listing") : t("Submit listing")}
          </Button>
        </div>
      )}
    </Section>
  );
}

/**
 * Archive or delete this course from its settings. The dialog decides which one: a course learners
 * have started is archived, an unpublished one nobody else has enrolled in is deleted. Either way the
 * studio no longer has a course to show, so the owner goes back to My Courses.
 */
function RemoveCourseSection() {
  const { t } = useTranslation();
  const { courseId, draft } = useStudio();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const title = draft.content?.title ?? "";

  const finish = useCallback(
    (outcome: RemovalOutcome) => {
      setConfirming(false);
      if (outcome.kind === "gone") {
        notify(t("This course was already removed."), { tone: "info" });
      } else {
        notify(outcome.result.archived ? t("Course archived") : t("Course deleted"), {
          tone: "success",
        });
      }
      router.push("/learn/courses");
    },
    [router, t],
  );

  return (
    <Section title={t("Danger zone")}>
      <p className="text-sm text-muted-foreground">
        {t(
          "Courses learners have started are archived, not deleted. An unpublished course that nobody else has enrolled in is deleted permanently.",
        )}
      </p>
      <div>
        <KitButton variant="danger-soft" onClick={() => setConfirming(true)}>
          {t("Delete course")}
        </KitButton>
      </div>
      {confirming ? (
        <DeleteCourseDialog
          courseId={courseId}
          courseTitle={title}
          onClose={() => setConfirming(false)}
          onDone={finish}
        />
      ) : null}
    </Section>
  );
}
