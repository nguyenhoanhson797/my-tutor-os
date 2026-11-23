"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";

import { BrandLogo, Callout, Heading } from "@/shared/ui";
import {
  LEGAL_COPY_REVIEWED,
  LEGAL_EFFECTIVE_DATE,
  type LegalDocument,
} from "./legal-content";

/**
 * Legal surfaces are readable before sign-in, so they carry their own page
 * chrome: the brand, the document, and the legal footer. No product shell, no
 * scroll container of their own beyond the document flow.
 */
export function LegalPage({ document }: { document: LegalDocument }) {
  const { t } = useTranslation();
  return (
    <div className="h-dvh overflow-y-auto bg-canvas">
      <article className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-5 py-10 sm:px-8">
        <header className="flex flex-col gap-3">
          <Link href="/signin" aria-label={t("MyTutorOS")} className="inline-flex w-fit">
            <BrandLogo variant="full" height={36} />
          </Link>
          <Heading level={1} size="xl">
            {document.title}
          </Heading>
          <p className="text-sm text-muted-foreground">
            {LEGAL_COPY_REVIEWED ? t("Effective {{date}}", { date: LEGAL_EFFECTIVE_DATE }) : null}
          </p>
          {LEGAL_COPY_REVIEWED ? null : (
            <Callout tone="warning" title={t("Draft — pending legal review")}>
              {t(
                "This text is a placeholder for the owner and legal counsel. It is not legal advice and must be reviewed before the service is offered to the public.",
              )}
            </Callout>
          )}
        </header>

        <p className="text-base leading-relaxed text-foreground">{document.intro}</p>

        <div className="flex flex-col gap-6">
          {document.sections.map(section => (
            <section key={section.id} id={section.id} className="flex flex-col gap-2">
              <Heading level={2} size="base">
                {section.title}
              </Heading>
              {section.paragraphs.map(paragraph => (
                <p key={paragraph} className="text-base leading-relaxed text-foreground">
                  {paragraph}
                </p>
              ))}
              {section.bullets ? (
                <ul className="list-disc space-y-1.5 pl-5 text-base leading-relaxed text-foreground">
                  {section.bullets.map(bullet => (
                    <li key={bullet}>{bullet}</li>
                  ))}
                </ul>
              ) : null}
            </section>
          ))}
        </div>

        <LegalFooter className="mt-4" />
      </article>
    </div>
  );
}

/**
 * The one legal footer: used by the legal pages, the sign-in and sign-up cards,
 * the invitation page and the verification page. It links the documents and the
 * open-source notices page; whether a licence needs a source offer is a counsel
 * decision recorded in docs/legal/source-offer-and-placeholders.md.
 */
export function LegalFooter({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <footer
      className={["flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground", className]
        .filter(Boolean)
        .join(" ")}
    >
      <Link href="/privacy" className="underline underline-offset-2 hover:no-underline">
        {t("Privacy Policy")}
      </Link>
      <Link href="/terms" className="underline underline-offset-2 hover:no-underline">
        {t("Terms of Service")}
      </Link>
      <Link href="/licenses" className="underline underline-offset-2 hover:no-underline">
        {t("Open-source notices")}
      </Link>
    </footer>
  );
}
