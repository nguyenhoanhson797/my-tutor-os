"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Button,
  Card,
  Input,
  Popconfirm,
  Select,
  Skeleton,
  Tag,
} from "@/shared/ui/antd";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";

import { PlatformApiError } from "@/features/platform/api";

import {
  errorMessage,
  listAssets,
  type StudioAsset,
  type StudioLevel,
  type StudioVisibility,
} from "../api";
import {
  PATH_MAX_ITEMS,
  deletePath,
  editorItemsFromDetail,
  getPath,
  itemsSignature,
  itemsToInput,
  listMyListings,
  livePathListing,
  patchPath,
  submitPathListing,
  withdrawListing,
  type EditorItem,
  type ListingCheck,
  type PathDetail,
  type PathListingView,
} from "./api";
import { levelLabel, visibilityLabel } from "./CreatePathDialog";
import { CoursePickerDialog } from "./CoursePickerDialog";
import { PathItemList } from "./PathItemList";
import { PublishCard } from "./PublishCard";
import type { ReleaseSummary } from "@/features/platform/contracts";

const LEVELS: StudioLevel[] = ["beginner", "intermediate", "advanced"];
const VISIBILITIES: StudioVisibility[] = ["private", "unlisted", "public"];

export interface PathEditorProps {
  pathId: string;
}

export function PathEditor({ pathId }: PathEditorProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const [detail, setDetail] = useState<PathDetail | null>(null);
  const [revision, setRevision] = useState(0);
  const [items, setItems] = useState<EditorItem[]>([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [topic, setTopic] = useState("");
  const [level, setLevel] = useState<StudioLevel>("beginner");
  const [visibility, setVisibility] = useState<StudioVisibility>("private");
  const [coverAssetId, setCoverAssetId] = useState<string | null>(null);
  const [assets, setAssets] = useState<StudioAsset[]>([]);
  const [listings, setListings] = useState<PathListingView[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState("");
  const [checks, setChecks] = useState<ListingCheck[]>([]);
  const [withdrawing, setWithdrawing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  const apply = useCallback((fresh: PathDetail) => {
    setDetail(fresh);
    setRevision(fresh.revision);
    setItems(editorItemsFromDetail(fresh));
    setTitle(fresh.title);
    setDescription(fresh.description ?? "");
    setTopic(fresh.topic ?? "");
    setLevel(fresh.level);
    setVisibility(fresh.visibility);
    setCoverAssetId(fresh.cover_asset_id ?? null);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    setConflict(false);
    setSaved(false);
    setSaveError("");
    setDeleteError("");
    try {
      const fresh = await getPath(pathId);
      apply(fresh);
      if (fresh.viewer_can_edit) {
        // Only a manager needs the listing state; public readers never do.
        const mine = await listMyListings().catch(() => ({ items: [], next_cursor: null }));
        setListings(mine.items);
      }
    } catch (caught) {
      setLoadError(errorMessage(caught, t("This path could not be loaded.")));
    } finally {
      setLoading(false);
    }
  }, [apply, pathId, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the fetch is the external system this state mirrors
    void load();
  }, [load]);

  useEffect(() => {
    if (!detail?.viewer_can_edit) return;
    let cancelled = false;
    listAssets()
      .then(page => {
        if (cancelled) return;
        setAssets(
          page.items.filter(
            asset => asset.status === "approved" && asset.mime_type.startsWith("image/"),
          ),
        );
      })
      .catch(() => {
        // The cover picker stays empty; covers are optional.
      });
    return () => {
      cancelled = true;
    };
  }, [detail?.viewer_can_edit]);

  const editable = detail?.viewer_can_edit === true;
  const listing = detail ? livePathListing(listings, detail.id) : null;

  const dirty = useMemo(() => {
    if (!detail) return false;
    return (
      itemsSignature(items) !== itemsSignature(editorItemsFromDetail(detail)) ||
      title !== detail.title ||
      description !== (detail.description ?? "") ||
      topic !== (detail.topic ?? "") ||
      level !== detail.level ||
      visibility !== detail.visibility ||
      coverAssetId !== (detail.cover_asset_id ?? null)
    );
  }, [coverAssetId, detail, description, items, level, title, topic, visibility]);

  async function save() {
    if (!detail || saving) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setSaveError(t("Give the path a title before saving."));
      return;
    }
    setSaving(true);
    setSaveError("");
    setSaved(false);
    setConflict(false);
    try {
      const updated = await patchPath(pathId, revision, {
        title: trimmedTitle,
        description,
        cover_asset_id: coverAssetId,
        topic,
        level,
        visibility,
        // Items are replaced as one ordered list; the revision guard keeps it
        // from clobbering a concurrent edit.
        items: itemsToInput(items),
      });
      apply(updated);
      setSaved(true);
    } catch (caught) {
      if (
        caught instanceof PlatformApiError &&
        (caught.status === 412 || caught.code === "revision_conflict")
      ) {
        setConflict(true);
      } else {
        setSaveError(errorMessage(caught, t("The path could not be saved.")));
      }
    } finally {
      setSaving(false);
    }
  }

  async function reload() {
    setReloading(true);
    setSaveError("");
    try {
      const fresh = await getPath(pathId);
      apply(fresh);
      setConflict(false);
      setSaved(false);
    } catch (caught) {
      setSaveError(errorMessage(caught, t("This path could not be loaded.")));
    } finally {
      setReloading(false);
    }
  }

  function addRelease(release: ReleaseSummary, course: { title: string }) {
    setItems(current => [
      ...current,
      { release_id: release.id, note: null, title: course.title, course: null },
    ]);
    setSaved(false);
  }

  async function submitListing(category: string, language: string) {
    if (!detail || publishing) return;
    setPublishing(true);
    setPublishError("");
    setChecks([]);
    try {
      await submitPathListing({ path_id: detail.id, category, language });
      const mine = await listMyListings().catch(() => ({ items: [], next_cursor: null }));
      setListings(mine.items);
    } catch (caught) {
      if (caught instanceof PlatformApiError && caught.code === "listing_checks_failed") {
        const raw = caught.details?.checks;
        setChecks(Array.isArray(raw) ? (raw as ListingCheck[]) : []);
      } else {
        setPublishError(errorMessage(caught, t("The listing could not be submitted.")));
      }
    } finally {
      setPublishing(false);
    }
  }

  async function withdraw() {
    if (!listing || withdrawing) return;
    setWithdrawing(true);
    setPublishError("");
    setChecks([]);
    try {
      await withdrawListing(listing.id);
      const mine = await listMyListings().catch(() => ({ items: [], next_cursor: null }));
      setListings(mine.items);
    } catch (caught) {
      setPublishError(errorMessage(caught, t("The listing could not be taken down.")));
    } finally {
      setWithdrawing(false);
    }
  }

  async function remove() {
    if (!detail || deleting) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await deletePath(detail.id);
      router.push("/create/paths");
    } catch (caught) {
      if (caught instanceof PlatformApiError && caught.status === 409) {
        setDeleteError(
          t("A path with a marketplace listing cannot be deleted. Take down the listing first."),
        );
      } else {
        setDeleteError(errorMessage(caught, t("The path could not be deleted.")));
      }
    } finally {
      setDeleting(false);
    }
  }

  if (loading) {
    return (
      <section className="mx-auto w-full max-w-4xl space-y-4 px-4 py-6 sm:px-6">
        <Skeleton active paragraph={{ rows: 6 }} />
      </section>
    );
  }

  if (loadError && !detail) {
    return (
      <section className="mx-auto w-full max-w-4xl space-y-4 px-4 py-6 sm:px-6">
        <Alert
          type="error"
          showIcon
          message={loadError}
          action={
            <Button size="small" onClick={() => void load()}>
              {t("Retry")}
            </Button>
          }
        />
      </section>
    );
  }

  if (!detail) return null;

  const hiddenUnavailable = detail.items.filter(item => item.hidden).length;

  return (
    <section className="mx-auto w-full max-w-4xl space-y-6 px-4 py-6 sm:px-6">
      <header className="space-y-2">
        <Link
          href="/create/paths"
          className="inline-flex items-center gap-1 text-sm text-[var(--muted-foreground)] hover:text-[var(--primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--primary)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {t("Back to paths")}
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold text-[var(--foreground)] sm:text-3xl">
            {title || detail.title}
          </h1>
          <Tag>{visibilityLabel(detail.visibility, t)}</Tag>
          <Tag>{levelLabel(detail.level, t)}</Tag>
          {listing ? <Tag color="blue">{t("Listed")}</Tag> : null}
        </div>
        {!editable ? (
          <Alert type="info" showIcon message={t("You do not manage this path.")} />
        ) : null}
      </header>

      {hiddenUnavailable > 0 ? (
        <Alert
          type="warning"
          showIcon
          message={t(
            "Some courses in this path are no longer available to you. Saving the path removes them.",
          )}
        />
      ) : null}

      {conflict ? (
        <Alert
          type="warning"
          showIcon
          message={t(
            "This path changed on the server. Reloading replaces your changes with the current version.",
          )}
          action={
            <Button size="small" loading={reloading} onClick={() => void reload()}>
              {t("Reload")}
            </Button>
          }
        />
      ) : null}

      {deleteError ? (
        <Alert
          type="error"
          showIcon
          message={deleteError}
          action={
            listing ? (
              <Button size="small" loading={withdrawing} onClick={() => void withdraw()}>
                {t("Take listing down")}
              </Button>
            ) : undefined
          }
        />
      ) : null}

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-[var(--foreground)]">
            {t("Courses in this path")}
          </h2>
          {editable ? (
            <Button
              icon={<Plus className="h-4 w-4" aria-hidden="true" />}
              disabled={items.length >= PATH_MAX_ITEMS}
              onClick={() => setPickerOpen(true)}
            >
              {t("Add course")}
            </Button>
          ) : null}
        </div>
        {items.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--muted-foreground)]">
            {t("This path has no courses yet. Add the first one.")}
          </p>
        ) : null}
        {items.length >= PATH_MAX_ITEMS ? (
          <p className="mt-2 text-sm text-[var(--muted-foreground)]">
            {t("A path holds at most 30 courses.")}
          </p>
        ) : null}
        <div className="mt-3">
          <PathItemList items={items} editable={editable} onChange={setItems} />
        </div>
      </Card>

      {editable ? (
        <Card>
          <h2 className="text-base font-semibold text-[var(--foreground)]">{t("Path details")}</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="path-title" className="text-sm font-medium">
                {t("Title")}
              </label>
              <Input
                id="path-title"
                value={title}
                maxLength={200}
                onChange={event => setTitle(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="path-topic" className="text-sm font-medium">
                {t("Topic")}
              </label>
              <Input
                id="path-topic"
                value={topic}
                maxLength={80}
                onChange={event => setTopic(event.target.value)}
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="path-description" className="text-sm font-medium">
                {t("Description")}
              </label>
              <Input.TextArea
                id="path-description"
                value={description}
                maxLength={20000}
                rows={3}
                onChange={event => setDescription(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="path-level" className="text-sm font-medium">
                {t("Level")}
              </label>
              <Select
                id="path-level"
                className="w-full"
                value={level}
                onChange={value => setLevel(value)}
                options={LEVELS.map(option => ({ value: option, label: levelLabel(option, t) }))}
              />
            </div>
            <div>
              <label htmlFor="path-visibility" className="text-sm font-medium">
                {t("Visibility")}
              </label>
              <Select
                id="path-visibility"
                className="w-full"
                value={visibility}
                onChange={value => setVisibility(value)}
                options={VISIBILITIES.map(option => ({
                  value: option,
                  label: visibilityLabel(option, t),
                }))}
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="path-cover" className="text-sm font-medium">
                {t("Cover image")}
              </label>
              <Select
                id="path-cover"
                className="w-full"
                value={coverAssetId ?? ""}
                onChange={value => setCoverAssetId(value || null)}
                options={[
                  { value: "", label: t("No cover") },
                  ...assets.map(asset => ({
                    value: asset.id,
                    label: asset.url?.split("/").pop() || asset.id,
                  })),
                ]}
              />
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[var(--border)] pt-4">
            <Button
              type="primary"
              loading={saving}
              disabled={conflict}
              onClick={() => void save()}
            >
              {t("Save changes")}
            </Button>
            {saved && !dirty ? (
              <span role="status" className="text-sm font-medium text-[var(--accent-teal)]">
                {t("Saved")}
              </span>
            ) : null}
            {dirty && !conflict ? (
              <span className="text-sm text-[var(--muted-foreground)]">
                {t("You have unsaved changes.")}
              </span>
            ) : null}
          </div>
          {saveError ? (
            <Alert type="error" showIcon message={saveError} className="mt-3" />
          ) : null}
        </Card>
      ) : null}

      {editable ? (
        <PublishCard
          listing={listing}
          publishing={publishing}
          withdrawing={withdrawing}
          publishError={publishError}
          checks={checks}
          onSubmit={(category, language) => void submitListing(category, language)}
          onWithdraw={() => void withdraw()}
        />
      ) : null}

      {editable ? (
        <Card>
          <h2 className="text-base font-semibold text-[var(--foreground)]">{t("Danger zone")}</h2>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            {t("Deleting a path removes its order and notes for everyone. Courses are not touched.")}
          </p>
          <div className="mt-3">
            <Popconfirm
              title={t("Delete this path?")}
              okText={t("Delete")}
              cancelText={t("Cancel")}
              onConfirm={() => void remove()}
            >
              <Button danger icon={<Trash2 className="h-4 w-4" aria-hidden="true" />} loading={deleting}>
                {t("Delete path")}
              </Button>
            </Popconfirm>
          </div>
        </Card>
      ) : null}

      <CoursePickerDialog
        open={pickerOpen}
        items={items}
        onClose={() => setPickerOpen(false)}
        onAdd={addRelease}
      />
    </section>
  );
}
