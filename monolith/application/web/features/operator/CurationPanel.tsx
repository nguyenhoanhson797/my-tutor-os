"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, X } from "lucide-react";

import { Alert, Button, Input, Modal, Skeleton } from "@/shared/ui/antd";
import { Badge, EmptyState, Field, IconButton, InlineAlert } from "@/shared/ui";

import {
  createCollection,
  deleteCollection,
  listCollections,
  listFeatured,
  publishCollection,
  readCollection,
  replaceCollectionItems,
  replaceFeatured,
  unpublishCollection,
  updateCollection,
} from "./curation-api";
import type {
  CurationCandidate,
  OperatorCollection,
  OperatorCollectionDetail,
  OperatorFeaturedEntry,
} from "./curation-types";

type SaveStatus = { tone: "success" | "error"; text: string } | null;

type CollectionDraft = {
  /** Null creates a collection; a value edits that one. */
  id: string | null;
  slug: string;
  title: string;
  description: string;
  coverUrl: string;
  /** The item ids the draft holds, in display order. */
  itemIds: string[];
};

const EMPTY_DRAFT: CollectionDraft = {
  id: null,
  slug: "",
  title: "",
  description: "",
  coverUrl: "",
  itemIds: [],
};

function messageFor(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

/**
 * The Curation tab: the operator's featured order and collections. Every route
 * it calls already exists (`catalog/curation.py`); this surface only drives
 * them. Approved listings are the only things either editor can pick, because
 * the backend refuses anything else — so the picker shows approved listings.
 */
export function CurationPanel({ approved }: { approved: CurationCandidate[] }) {
  const { t } = useTranslation();
  const [featured, setFeatured] = useState<OperatorFeaturedEntry[]>([]);
  const [collections, setCollections] = useState<OperatorCollection[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [status, setStatus] = useState<SaveStatus>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<CollectionDraft | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let active = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the requests below are the external system this state mirrors
    setLoading(true);
    setLoadError("");
    void Promise.all([listFeatured(), listCollections()])
      .then(([featuredResult, collectionResult]) => {
        if (!active) return;
        setFeatured(featuredResult.items);
        setCollections(collectionResult.items);
        setLoaded(true);
      })
      .catch(cause => {
        if (active) setLoadError(messageFor(cause, t("Curation could not be loaded.")));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [nonce, t]);

  const refresh = useCallback(() => setNonce(value => value + 1), []);

  const saveFeatured = useCallback(
    async (next: OperatorFeaturedEntry[]) => {
      setBusy(true);
      setStatus(null);
      try {
        const result = await replaceFeatured(next.map(entry => entry.listing.id));
        setFeatured(result.items);
        setStatus({ tone: "success", text: t("Featured order saved.") });
      } catch (cause) {
        setStatus({ tone: "error", text: messageFor(cause, t("Featured order could not be saved.")) });
      } finally {
        setBusy(false);
      }
    },
    [t],
  );

  function move(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= featured.length) return;
    const next = featured.slice();
    const [entry] = next.splice(index, 1);
    next.splice(target, 0, entry);
    setFeatured(next);
    void saveFeatured(next);
  }

  function removeFeatured(id: string) {
    const next = featured.filter(entry => entry.listing.id !== id);
    setFeatured(next);
    void saveFeatured(next);
  }

  // The picker offers approved listings that are not already featured. The
  // feature list is a set, so a second copy would change nothing (and the
  // backend refuses duplicates).
  const featuredIds = new Set(featured.map(entry => entry.listing.id));
  const featuredCandidates = approved.filter(item => !featuredIds.has(item.id));
  const collectionCandidates = approved;

  function addFeatured(id: string) {
    const item = approved.find(listing => listing.id === id);
    if (!item) return;
    const next: OperatorFeaturedEntry[] = [
      ...featured,
      { position: featured.length, listing: item },
    ];
    setFeatured(next);
    void saveFeatured(next);
  }

  async function openCreate() {
    setStatus(null);
    setDraft({ ...EMPTY_DRAFT });
  }

  async function openEdit(collection: OperatorCollection) {
    setStatus(null);
    setBusy(true);
    try {
      const detail: OperatorCollectionDetail = await readCollection(collection.slug);
      setDraft({
        id: collection.id,
        slug: detail.collection.slug,
        title: detail.collection.title,
        description: detail.collection.description,
        coverUrl: detail.collection.cover_url ?? "",
        itemIds: detail.items.map(item => item.id),
      });
    } catch (cause) {
      setStatus({ tone: "error", text: messageFor(cause, t("Collection could not be loaded.")) });
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft() {
    if (!draft) return;
    const title = draft.title.trim();
    const slug = draft.slug.trim();
    if (!title || (draft.id === null && !slug)) return;
    setBusy(true);
    setStatus(null);
    try {
      const cover = draft.coverUrl.trim();
      let collectionId = draft.id;
      if (collectionId === null) {
        const created = await createCollection({
          slug,
          title,
          description: draft.description.trim(),
          cover_url: cover || null,
        });
        collectionId = created.id;
        setStatus({ tone: "success", text: t("Collection created.") });
      } else {
        await updateCollection(collectionId, {
          title,
          description: draft.description.trim(),
          cover_url: cover || null,
        });
        setStatus({ tone: "success", text: t("Collection updated.") });
      }
      await replaceCollectionItems(collectionId, draft.itemIds);
      setDraft(null);
      refresh();
    } catch (cause) {
      setStatus({ tone: "error", text: messageFor(cause, t("Collection could not be saved.")) });
    } finally {
      setBusy(false);
    }
  }

  async function setPublished(collection: OperatorCollection, published: boolean) {
    setBusy(true);
    setStatus(null);
    try {
      if (published) await publishCollection(collection.id);
      else await unpublishCollection(collection.id);
      setStatus({
        tone: "success",
        text: published ? t("Collection published.") : t("Collection unpublished."),
      });
      refresh();
    } catch (cause) {
      setStatus({ tone: "error", text: messageFor(cause, t("Collection could not be changed.")) });
    } finally {
      setBusy(false);
    }
  }

  async function removeCollection(collection: OperatorCollection) {
    setBusy(true);
    setStatus(null);
    try {
      await deleteCollection(collection.id);
      setStatus({ tone: "success", text: t("Collection deleted.") });
      refresh();
    } catch (cause) {
      setStatus({ tone: "error", text: messageFor(cause, t("Collection could not be deleted.")) });
    } finally {
      setBusy(false);
    }
  }

  // Only the first read shows the skeleton: a save refreshes in place, so the
  // rows the operator just changed stay on screen instead of blanking.
  if (loading && !loaded) {
    return <Skeleton active paragraph={{ rows: 6 }} aria-label={t("Loading curation…")} />;
  }

  return (
    <div className="space-y-8">
      {loadError ? <Alert type="error" showIcon title={t("Curation could not be loaded.")} description={loadError} /> : null}
      {status ? (
        <Alert
          type={status.tone === "success" ? "success" : "error"}
          showIcon
          title={status.text}
        />
      ) : null}

      <section aria-labelledby="curation-featured-heading" className="space-y-3">
        <div>
          <h2 id="curation-featured-heading" className="text-lg font-strong text-foreground">
            {t("Featured listings")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("The order here is the order the Discover hero shows. Only approved listings can be featured.")}
          </p>
        </div>

        {featured.length ? (
          <ol className="space-y-2">
            {featured.map((entry, index) => (
              <li
                key={entry.listing.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-card p-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="text-sm font-label text-muted-foreground">{index + 1}</span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-strong text-foreground">{entry.listing.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {entry.listing.creator?.display_name ?? t("Unknown creator")}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <IconButton
                    label={t("Move up")}
                    icon={<ArrowUp size={16} aria-hidden="true" />}
                    disabled={busy || index === 0}
                    onClick={() => move(index, -1)}
                  />
                  <IconButton
                    label={t("Move down")}
                    icon={<ArrowDown size={16} aria-hidden="true" />}
                    disabled={busy || index === featured.length - 1}
                    onClick={() => move(index, 1)}
                  />
                  <Button danger onClick={() => removeFeatured(entry.listing.id)} disabled={busy}>
                    {t("Remove")}
                  </Button>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <EmptyState
            compact
            title={t("No featured listings yet.")}
            description={t("Add approved listings below to build the Discover hero.")}
          />
        )}

        <FeaturedPicker candidates={featuredCandidates} disabled={busy} onAdd={addFeatured} />
      </section>

      <section aria-labelledby="curation-collections-heading" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="curation-collections-heading" className="text-lg font-strong text-foreground">
              {t("Collections")}
            </h2>
            <p className="text-sm text-muted-foreground">
              {t("A published collection has its own public page and is linked from Discover and Search.")}
            </p>
          </div>
          <Button type="primary" onClick={() => void openCreate()} disabled={busy}>
            {t("New collection")}
          </Button>
        </div>

        {collections.length ? (
          <ul className="space-y-2">
            {collections.map(collection => (
              <li
                key={collection.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-card p-3"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-strong text-foreground">{collection.title}</p>
                    <Badge tone={collection.published ? "success" : "neutral"}>
                      {collection.published ? t("Published") : t("Draft")}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t("Slug: {{slug}} · {{count}} items", {
                      slug: collection.slug,
                      count: collection.item_count,
                    })}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button onClick={() => void openEdit(collection)} disabled={busy}>
                    {t("Edit")}
                  </Button>
                  {collection.published ? (
                    <Button onClick={() => void setPublished(collection, false)} disabled={busy}>
                      {t("Unpublish")}
                    </Button>
                  ) : (
                    <Button onClick={() => void setPublished(collection, true)} disabled={busy}>
                      {t("Publish")}
                    </Button>
                  )}
                  <Button danger onClick={() => void removeCollection(collection)} disabled={busy}>
                    {t("Delete")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            compact
            title={t("No collections yet.")}
            description={t("Create a collection and publish it to give it a public page.")}
          />
        )}
      </section>

      <Modal
        open={draft !== null}
        title={draft?.id ? t("Edit collection") : t("New collection")}
        onCancel={() => setDraft(null)}
        destroyOnHidden
        footer={[
          <Button key="cancel" onClick={() => setDraft(null)}>
            {t("Cancel")}
          </Button>,
          <Button
            key="save"
            type="primary"
            loading={busy}
            disabled={!draft?.title.trim() || (draft?.id === null && !draft?.slug.trim())}
            onClick={() => void saveDraft() }
          >
            {t("Save")}
          </Button>,
        ]}
      >
        {draft ? (
          <div className="space-y-3">
            <Field label={t("Title")}>
              <Input
                value={draft.title}
                maxLength={200}
                onChange={event => setDraft({ ...draft, title: event.target.value })}
              />
            </Field>
            <Field
              label={t("Slug")}
              hint={
                draft.id === null
                  ? t("Lowercase letters and dashes; the public address uses this.")
                  : t("The slug cannot change after creation.")
              }
            >
              <Input
                value={draft.slug}
                maxLength={80}
                disabled={draft.id !== null}
                onChange={event => setDraft({ ...draft, slug: event.target.value })}
              />
            </Field>
            <Field label={t("Description")}>
              <Input.TextArea
                value={draft.description}
                maxLength={5000}
                rows={3}
                onChange={event => setDraft({ ...draft, description: event.target.value })}
              />
            </Field>
            <Field label={t("Cover image URL")} optionalLabel={t("optional")}>
              <Input
                value={draft.coverUrl}
                maxLength={500}
                onChange={event => setDraft({ ...draft, coverUrl: event.target.value })}
              />
            </Field>
            <CollectionItemPicker
              candidates={collectionCandidates}
              selectedIds={draft.itemIds}
              disabled={busy}
              onChange={itemIds => setDraft({ ...draft, itemIds })}
            />
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

function FeaturedPicker({
  candidates,
  disabled,
  onAdd,
}: {
  candidates: CurationCandidate[];
  disabled: boolean;
  onAdd: (id: string) => void;
}) {
  const { t } = useTranslation();
  if (!candidates.length) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("Every approved listing is already featured.")}
      </p>
    );
  }
  return (
    <div className="rounded-card border border-border bg-card p-3">
      <p className="text-sm font-label text-foreground">{t("Add a listing")}</p>
      <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
        {candidates.map(item => (
          <li key={item.id} className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-sm text-foreground">{item.title}</span>
            <Button size="small" disabled={disabled} onClick={() => onAdd(item.id)}>
              {t("Add")}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CollectionItemPicker({
  candidates,
  selectedIds,
  disabled,
  onChange,
}: {
  candidates: CurationCandidate[];
  selectedIds: string[];
  disabled: boolean;
  onChange: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  const byId = new Map(candidates.map(item => [item.id, item] as const));

  function move(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= selectedIds.length) return;
    const next = selectedIds.slice();
    const [id] = next.splice(index, 1);
    next.splice(target, 0, id);
    onChange(next);
  }

  return (
    <div className="space-y-2">
      <p className="text-sm font-label text-foreground">{t("Collection items")}</p>
      {selectedIds.length ? (
        <ol className="space-y-1">
          {selectedIds.map((id, index) => (
            <li key={id} className="flex items-center justify-between gap-2 rounded-control bg-muted px-2 py-1">
              <span className="min-w-0 truncate text-sm text-foreground">
                {byId.get(id)?.title ?? id}
              </span>
              <span className="flex items-center gap-1">
                <IconButton
                  label={t("Move up")}
                  icon={<ArrowUp size={14} aria-hidden="true" />}
                  size="sm"
                  disabled={disabled || index === 0}
                  onClick={() => move(index, -1)}
                />
                <IconButton
                  label={t("Move down")}
                  icon={<ArrowDown size={14} aria-hidden="true" />}
                  size="sm"
                  disabled={disabled || index === selectedIds.length - 1}
                  onClick={() => move(index, 1)}
                />
                <IconButton
                  label={t("Remove")}
                  icon={<X size={14} aria-hidden="true" />}
                  size="sm"
                  disabled={disabled}
                  onClick={() => onChange(selectedIds.filter(selected => selected !== id))}
                />
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted-foreground">{t("Nothing selected yet.")}</p>
      )}
      {candidates.length ? (
        <ul className="max-h-48 space-y-1 overflow-y-auto">
          {candidates
            .filter(item => !selectedIds.includes(item.id))
            .map(item => (
              <li key={item.id} className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-sm text-muted-foreground">{item.title}</span>
                <Button
                  size="small"
                  disabled={disabled}
                  onClick={() => onChange([...selectedIds, item.id])}
                >
                  {t("Add")}
                </Button>
              </li>
            ))}
        </ul>
      ) : (
        <InlineAlert tone="info">{t("No approved listings are available yet.")}</InlineAlert>
      )}
    </div>
  );
}
