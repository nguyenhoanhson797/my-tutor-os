import { Skeleton } from "@/shared/ui";
import { serverT } from "@/i18n/server";

export type PageSkeletonVariant =
  | "page"
  | "grid"
  | "list"
  | "editor"
  | "settings"
  | "table"
  | "auth";

/**
 * A route-level placeholder, rendered by the nearest `loading.tsx` while a
 * segment streams. It mirrors the shape of the page it stands in for so the
 * shell does not jump when the real content arrives.
 */
export function PageSkeleton({ variant = "page" }: { variant?: PageSkeletonVariant }) {
  return (
    <div aria-busy="true" className="w-full">
      <span role="status" className="sr-only">
        {serverT("Loading…")}
      </span>
      {variant === "auth" ? <AuthSkeleton /> : null}
      {variant === "grid" ? <GridSkeleton /> : null}
      {variant === "list" ? <ListSkeleton /> : null}
      {variant === "editor" ? <EditorSkeleton /> : null}
      {variant === "settings" ? <SettingsSkeleton /> : null}
      {variant === "table" ? <TableSkeleton /> : null}
      {variant === "page" ? <DefaultSkeleton /> : null}
    </div>
  );
}

function Header({ wide = false }: { wide?: boolean }) {
  return (
    <div aria-hidden="true">
      <Skeleton className="h-3 w-24 rounded-control" />
      <Skeleton className={`mt-3 h-control rounded-control ${wide ? "w-3/4 max-w-2xl" : "w-1/2 max-w-96"}`} />
      <Skeleton className="mt-2 h-4 w-2/5 max-w-80 rounded-control" />
    </div>
  );
}

function CardBlock() {
  return (
    <div aria-hidden="true" className="rounded-card border border-border bg-card p-card shadow-card">
      <Skeleton className="h-4 w-3/4 rounded-control" />
      <Skeleton className="mt-3 h-3 w-full rounded-control" />
      <Skeleton className="mt-2 h-3 w-5/6 rounded-control" />
      <Skeleton className="mt-5 h-control w-28 rounded-control" />
    </div>
  );
}

function DefaultSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[var(--layout-content-max)] p-4 md:p-page">
      <Header />
      <div className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 4 }, (_, index) => (
          <CardBlock key={index} />
        ))}
      </div>
    </div>
  );
}

function GridSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[var(--layout-content-max)] p-4 md:p-page">
      <Header wide />
      <div className="mt-8 grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 8 }, (_, index) => (
          <div key={index} aria-hidden="true" className="space-y-3">
            <Skeleton className="aspect-[16/10] w-full rounded-card" />
            <Skeleton className="h-4 w-5/6 rounded-control" />
            <Skeleton className="h-3 w-2/3 rounded-control" />
          </div>
        ))}
      </div>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[var(--layout-content-max)] p-4 md:p-page">
      <Header />
      <div className="mt-8 divide-y divide-border rounded-card border border-border bg-card">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} aria-hidden="true" className="flex items-center gap-4 p-card">
            <Skeleton className="h-control-lg w-10 shrink-0 rounded-control" />
            <div className="min-w-0 flex-1">
              <Skeleton className="h-4 w-1/2 rounded-control" />
              <Skeleton className="mt-2 h-3 w-3/4 rounded-control" />
            </div>
            <Skeleton className="h-control w-20 shrink-0 rounded-control" />
          </div>
        ))}
      </div>
    </div>
  );
}

function EditorSkeleton() {
  return (
    <div className="flex min-h-0 flex-1" aria-hidden="true">
      <div className="hidden w-64 shrink-0 space-y-2 border-r border-border bg-card p-3 lg:block">
        {Array.from({ length: 8 }, (_, index) => (
          <Skeleton key={index} className="h-9 w-full rounded-nav" />
        ))}
      </div>
      <div className="min-w-0 flex-1 p-4 md:p-6">
        <Skeleton className="h-4 w-40 rounded-control" />
        <Skeleton className="mt-4 h-control-lg w-3/4 max-w-xl rounded-control" />
        <Skeleton className="mt-6 h-56 w-full rounded-card" />
        <Skeleton className="mt-4 h-32 w-full rounded-card" />
      </div>
      <div className="hidden w-80 shrink-0 space-y-3 border-l border-border bg-card p-4 xl:block">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} className="h-12 w-full rounded-control" />
        ))}
      </div>
    </div>
  );
}

function SettingsSkeleton() {
  return (
    <div className="flex min-h-0 flex-1" aria-hidden="true">
      <div className="hidden w-settings-nav-expanded shrink-0 border-r border-border/60 p-3 md:block">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="mb-2 h-control w-full rounded-control" />
        ))}
      </div>
      <div className="min-w-0 flex-1 p-6 md:p-9">
        <Header wide />
        <div className="mt-8 space-y-3">
          {Array.from({ length: 5 }, (_, index) => (
            <div key={index} className="border-t border-border/50 py-4">
              <Skeleton className="h-4 w-40 rounded-control" />
              <Skeleton className="mt-2 h-3 w-2/3 rounded-control" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function TableSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[var(--layout-content-max)] p-4 md:p-page">
      <Header />
      <div className="mt-8 overflow-hidden rounded-card border border-border bg-card">
        <div aria-hidden="true" className="flex gap-4 border-b border-border bg-muted/40 p-3">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-4 flex-1 rounded-control" />
          ))}
        </div>
        {Array.from({ length: 8 }, (_, index) => (
          <div key={index} aria-hidden="true" className="flex gap-4 border-b border-border/50 p-3 last:border-b-0">
            {Array.from({ length: 4 }, (_, cell) => (
              <Skeleton key={cell} className="h-4 flex-1 rounded-control" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function AuthSkeleton() {
  return (
    <div className="flex min-h-dvh items-center justify-center p-6">
      <div aria-hidden="true" className="w-full max-w-md rounded-card border border-border bg-card p-panel shadow-card">
        <Skeleton className="mx-auto h-control-lg w-40 rounded-control" />
        <Skeleton className="mt-6 h-control w-2/3 rounded-control" />
        <Skeleton className="mt-3 h-4 w-full rounded-control" />
        <Skeleton className="mt-6 h-control-lg w-full rounded-control" />
        <Skeleton className="mt-3 h-control-lg w-full rounded-control" />
        <Skeleton className="mt-5 h-control-lg w-full rounded-control" />
      </div>
    </div>
  );
}

