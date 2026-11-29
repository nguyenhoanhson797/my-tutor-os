"use client";

import { useTranslation } from "react-i18next";

import { BrandLogo, Skeleton } from "@/shared/ui";

/**
 * The shell's first paint, before the session and the compiled context answer.
 *
 * The desktop window must never open on a centred spinner: the frame a learner
 * is about to use — top bar, section rail, page header, content blocks — is
 * drawn from the first streamed HTML. The bars are placeholders, not
 * destinations: rendering real links here would invent navigation the server
 * has not compiled yet.
 */
export function ShellSkeleton() {
  const { t } = useTranslation();

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas">
      <div role="status" aria-live="polite" className="sr-only">
        {t("Loading your workspace…")}
      </div>

      <header
        aria-hidden="true"
        className="flex h-[var(--layout-topbar-height)] shrink-0 items-center gap-2 border-b border-border bg-card px-3 sm:gap-3 sm:px-page"
      >
        <span className="mr-1 flex shrink-0 items-center sm:mr-3">
          <span className="hidden md:block">
            <BrandLogo variant="full" height={34} decorative />
          </span>
          <span className="md:hidden">
            <BrandLogo variant="symbol" height={30} decorative />
          </span>
        </span>
        <span className="ml-auto flex min-w-0 items-center gap-1.5 sm:gap-2">
          <Skeleton className="hidden h-control w-44 rounded-control md:block" />
          <Skeleton className="h-control w-control rounded-full" />
        </span>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <nav
          aria-hidden="true"
          className="hidden shrink-0 flex-col gap-1 border-r border-border bg-card px-2 py-4 lg:flex"
        >
          {Array.from({ length: 5 }, (_, index) => (
            <Skeleton key={index} className="h-control w-control rounded-nav" />
          ))}
        </nav>

        <div className="flex h-[var(--layout-subnav-height-mobile)] shrink-0 items-center gap-2 border-b border-border bg-card px-3 lg:hidden">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-8 w-20 rounded-nav" />
          ))}
        </div>

        <main id="platform-main" tabIndex={-1} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[var(--layout-content-max)] p-4 md:p-page">
            <Skeleton className="h-3 w-24 rounded-control" />
            <Skeleton className="mt-3 h-control w-2/3 max-w-96 rounded-control" />
            <Skeleton className="mt-2 h-4 w-1/2 max-w-72 rounded-control" />
            <div className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }, (_, index) => (
                <div key={index} className="rounded-card border border-border bg-card p-card shadow-card">
                  <Skeleton className="h-4 w-3/4 rounded-control" />
                  <Skeleton className="mt-3 h-3 w-full rounded-control" />
                  <Skeleton className="mt-2 h-3 w-5/6 rounded-control" />
                  <Skeleton className="mt-5 h-control w-28 rounded-control" />
                </div>
              ))}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

