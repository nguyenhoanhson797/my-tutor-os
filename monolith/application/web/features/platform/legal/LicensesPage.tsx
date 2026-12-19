"use client";

import Link from "next/link";

import { BrandLogo, Heading } from "@/shared/ui";

import { LegalFooter } from "./LegalPage";

const SOURCE_OFFER_URL = "https://github.com/nguyenhoanhson797/my-tutor-os";

/**
 * Licence notices for the software this deployment runs. This is the page the
 * footer's "Open-source notices" link opens.
 *
 * The list is generated from the lockfiles and the deployed image pins; the
 * authoritative table, with versions and the method used to produce it, is
 * monolith/application/THIRD_PARTY_NOTICES.md. Keep the two in step. Counsel
 * still checks it against a release before launch; the owner removed the draft
 * banner on 2026-12-19, which is not a legal review.
 *
 * The owner decided on 2026-12-19 that the public repository at
 * SOURCE_OFFER_URL (public since 2026-12-09) is the source offer; the page
 * links it in the application row and in the "Corresponding source" section.
 */
const COMPONENTS = [
  {
    name: "MyTutorOS application",
    licence: "Apache-2.0",
    note: "This product. The licence text is in monolith/application/LICENSE; notices are in THIRD_PARTY_NOTICES.md.",
    href: SOURCE_OFFER_URL,
  },
  {
    name: "HKUDS/DeepTutor",
    licence: "Apache-2.0",
    note: "The upstream project this product is built on, Copyright 2025 Data Intelligence Lab, The University of Hong Kong.",
    href: "https://github.com/HKUDS/DeepTutor",
  },
  {
    name: "PyMuPDF",
    licence: "AGPL-3.0",
    note: "Version 2.1. Reads and renders PDFs. Dual licensed as AGPL-3.0 or a commercial licence from Artifex; used here under the AGPL. The PyMuPDF Layout and PyMuPDF4LLM 2.1 packages in the lockfiles ship no code and only require PyMuPDF.",
    href: "https://github.com/pymupdf/PyMuPDF",
  },
  {
    name: "MinIO",
    licence: "AGPL-3.0",
    note: "Object storage. Runs unmodified from the pinned upstream release.",
    href: "https://github.com/minio/minio",
  },
  {
    name: "psycopg",
    licence: "LGPL-3.0-only",
    note: "PostgreSQL driver.",
    href: "https://github.com/psycopg/psycopg",
  },
  {
    name: "python-telegram-bot",
    licence: "LGPL-3.0-only",
    note: "Telegram partner integration.",
    href: "https://github.com/python-telegram-bot/python-telegram-bot",
  },
  {
    name: "pyte",
    licence: "LGPL-3.0",
    note: "Terminal emulation used to read a command-line model picker.",
    href: "https://github.com/selectel/pyte",
  },
  {
    name: "bidict",
    licence: "MPL-2.0",
    note: "Python dependency.",
    href: "https://github.com/jab/bidict",
  },
  {
    name: "certifi",
    licence: "MPL-2.0",
    note: "Certificate bundle for outbound TLS.",
    href: "https://github.com/certifi/python-certifi",
  },
  {
    name: "orjson",
    licence: "MPL-2.0 (Apache-2.0 or MIT also permitted)",
    note: "JSON serialisation.",
    href: "https://github.com/ijl/orjson",
  },
  {
    name: "tqdm",
    licence: "MPL-2.0 and MIT",
    note: "Progress reporting.",
    href: "https://github.com/tqdm/tqdm",
  },
  {
    name: "BlockNote",
    licence: "MPL-2.0",
    note: "Block editor behind the studio rich-text editor.",
    href: "https://github.com/TypeCellOS/BlockNote",
  },
  {
    name: "sharp",
    licence: "Apache-2.0",
    note: "Image resizing.",
    href: "https://github.com/lovell/sharp",
  },
  {
    name: "libvips",
    licence: "LGPL-3.0-or-later",
    note: "Native image library bundled inside the sharp binaries.",
    href: "https://github.com/libvips/libvips",
  },
  {
    name: "caniuse-lite",
    licence: "CC-BY-4.0",
    note: "Browser support data, used at build time.",
    href: "https://github.com/browserslist/caniuse-lite",
  },
  {
    name: "lightningcss",
    licence: "MPL-2.0",
    note: "Test tooling; not part of the served bundle.",
    href: "https://github.com/parcel-bundler/lightningcss",
  },
  {
    name: "DOMPurify",
    licence: "MPL-2.0 or Apache-2.0",
    note: "Transitive dependency of mermaid; not imported directly.",
    href: "https://github.com/cure53/DOMPurify",
  },
  {
    name: "axe-core",
    licence: "MPL-2.0",
    note: "Accessibility tests only.",
    href: "https://github.com/dequelabs/axe-core",
  },
  {
    name: "PostgreSQL 16.6",
    licence: "PostgreSQL Licence",
    note: "Database.",
    href: "https://www.postgresql.org/about/licence/",
  },
  {
    name: "Redis 7.4.2",
    licence: "RSALv2 / SSPLv1",
    note: "Rate limits and short-lived state, as published by Redis Ltd.",
    href: "https://redis.io/legal/licenses/",
  },
  {
    name: "Caddy 2.10.2",
    licence: "Apache-2.0",
    note: "HTTPS reverse proxy.",
    href: "https://github.com/caddyserver/caddy",
  },
  {
    name: "ClamAV 1.4",
    licence: "GPL-2.0",
    note: "Upload scanning. Runs as its own service, unmodified.",
    href: "https://github.com/Cisco-Talos/clamav",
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
            The open-source software this service runs, the licence each component is published
            under, and where to find its source.
          </p>
        </header>

        <table className="w-full text-sm">
          <caption className="sr-only">
            Component, licence and upstream source for the software this service runs
          </caption>
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground uppercase tracking-wider">
              <th scope="col" className="py-3 pr-4 font-label">
                Component
              </th>
              <th scope="col" className="py-3 pr-4 font-label">
                Licence
              </th>
              <th scope="col" className="py-3 font-label">
                Upstream
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {COMPONENTS.map(component => (
              <tr key={component.name} className="align-top">
                <th scope="row" className="py-3 pr-4 text-left font-normal">
                  <span className="block font-strong text-foreground">{component.name}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {component.note}
                  </span>
                </th>
                <td className="py-3 pr-4 text-muted-foreground">{component.licence}</td>
                <td className="py-3">
                  <a
                    href={component.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="break-words text-xs text-brand-text underline underline-offset-2"
                  >
                    {component.href.replace(/^https:\/\//, "")}
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <section className="flex flex-col gap-2">
          <Heading level={2} size="base">
            Corresponding source
          </Heading>
          <p className="text-base leading-relaxed text-foreground">
            The source for this application is available at{" "}
            <a
              href={SOURCE_OFFER_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="break-words text-brand-text underline underline-offset-2"
            >
              github.com/nguyenhoanhson797/my-tutor-os
            </a>{" "}
            at no charge. Each component&apos;s own source is linked in the table above under its
            licence. The public repository is the source offer.
          </p>
        </section>

        <p className="text-base leading-relaxed text-foreground">
          Every other dependency is permissive (MIT, BSD, ISC, Apache-2.0 or PSF) and keeps its own
          licence file in the installed package. The authoritative table, with the version of each
          component and how it was produced, is monolith/application/THIRD_PARTY_NOTICES.md in the
          source repository.
        </p>

        <LegalFooter className="mt-4" />
      </article>
    </div>
  );
}
