"use client";

import Link from "next/link";

import { BrandLogo, Callout, Heading } from "@/shared/ui";

import { LegalFooter } from "./LegalPage";

/**
 * Licence notices for the software this deployment runs. This is the page the
 * footer's "Open-source notices" link opens.
 *
 * PLACEHOLDER: the list is compiled from the pinned images and the repository
 * licences, not from a legal review. Counsel must confirm it, and it must be
 * kept in step with the deployed images. English-only, like the legal
 * documents.
 */
const COMPONENTS = [
  {
    name: "MyTutorOS application",
    licence: "Apache-2.0",
    note: "This repository. The licence text is in monolith/application/LICENSE; notices are in THIRD_PARTY_NOTICES.md.",
    href: null,
  },
  {
    name: "HKUDS/DeepTutor",
    licence: "Apache-2.0",
    note: "The upstream project this product is built on.",
    href: "https://github.com/HKUDS/DeepTutor",
  },
  {
    name: "MinIO",
    licence: "AGPL-3.0",
    note: "Object storage. Runs unmodified from the pinned upstream release.",
    href: "https://github.com/minio/minio",
  },
  {
    name: "PostgreSQL 16",
    licence: "PostgreSQL Licence",
    note: "Database.",
    href: "https://www.postgresql.org/about/licence/",
  },
  {
    name: "Redis 7.4",
    licence: "RSALv2 / SSPLv1",
    note: "Rate limits and short-lived state, as published by Redis Ltd.",
    href: "https://redis.io/legal/licenses/",
  },
  {
    name: "Caddy",
    licence: "Apache-2.0",
    note: "HTTPS reverse proxy.",
    href: "https://github.com/caddyserver/caddy",
  },
  {
    name: "ClamAV",
    licence: "GPL-2.0",
    note: "Upload scanning.",
    href: "https://github.com/Cisco-Talos/clamav",
  },
  {
    name: "Next.js and React",
    licence: "MIT",
    note: "Web application runtime.",
    href: "https://github.com/vercel/next.js",
  },
];

export function LicensesPage() {
  return (
    <div className="h-dvh overflow-y-auto bg-canvas">
      <article className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-5 py-10 sm:px-8">
        <header className="flex flex-col gap-3">
          <Link href="/signin" aria-label="MyTutorOS" className="inline-flex w-fit">
            <BrandLogo variant="full" height={36} />
          </Link>
          <Heading level={1} size="xl">
            Third-party licences
          </Heading>
          <p className="text-sm text-muted-foreground">
            The open-source software this service runs, and the licence each component is
            published under.
          </p>
          <Callout tone="warning" title="Draft - pending legal review">
            This list is a placeholder compiled from the deployed images and the repository
            licences. It is not a legal notice and must be checked by counsel before launch.
          </Callout>
        </header>

        <ul className="flex flex-col gap-4">
          {COMPONENTS.map(component => (
            <li key={component.name} className="flex flex-col gap-1">
              <p className="text-base font-strong text-foreground">
                {component.name}
                <span className="ml-2 font-normal text-muted-foreground">{component.licence}</span>
              </p>
              <p className="text-sm text-muted-foreground">{component.note}</p>
              {component.href ? (
                <a
                  href={component.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-fit text-sm text-brand-text underline underline-offset-2"
                >
                  {component.href}
                </a>
              ) : null}
            </li>
          ))}
        </ul>

        <p className="text-base leading-relaxed text-foreground">
          Application dependencies keep their own licences; the manifests and lockfiles pin them.
          [PLACEHOLDER: counsel to confirm this list against the deployed images and add notices
          for any component whose licence requires one.]
        </p>

        <LegalFooter className="mt-4" />
      </article>
    </div>
  );
}
