/**
 * Legal page copy: Privacy Policy and Terms of Service, in every UI locale.
 *
 * DRAFT FOR REVIEW. The facts are written from the product code, the deployment
 * documentation (account lifecycle, storage, backups, the AI switch) and the
 * owner's answers of 2026-12-03, so that counsel reviews a truthful draft rather
 * than a generic template. It is not legal advice. `LEGAL_COPY_REVIEWED` stays
 * false and the pages render a visible draft banner until the owner and counsel
 * approve the wording.
 *
 * The owner asked for all seven product locales. The operator's name, the city,
 * the country and the provider names are facts and are never translated; the
 * surrounding sentences are. `legal-shared.ts` holds those facts once so the
 * locales cannot drift. `legal-copy/<locale>.ts` holds the translated documents.
 */

import { normalizeLanguage, type AppLanguage } from "@/i18n/languages";
import { de } from "./legal-copy/de";
import { fr } from "./legal-copy/fr";
import { pl } from "./legal-copy/pl";
import { uk } from "./legal-copy/uk";
import { vi } from "./legal-copy/vi";
import { zh } from "./legal-copy/zh";
import {
  LEGAL_CHALLENGE_PROVIDER,
  LEGAL_CDN_PROVIDER,
  LEGAL_CONTACT_EMAIL,
  LEGAL_EMAIL_PROVIDER,
  LEGAL_ENTITY_CITY,
  LEGAL_ENTITY_COUNTRY,
  LEGAL_ENTITY_NAME,
  LEGAL_HOSTING_PROVIDER,
  LEGAL_HOSTING_REGION,
  LEGAL_STORAGE_PROVIDER,
} from "./legal-shared";
import type { LegalCopy, LegalDocument, LegalDocumentId } from "./legal-types";

export type { LegalDocument, LegalSection } from "./legal-types";

/** Flip to true only after the owner and legal counsel approve this wording. */
export const LEGAL_COPY_REVIEWED = false;

/**
 * The licence notices live on /licenses (features/platform/legal/LicensesPage).
 * The application is Apache-2.0. Two components are AGPL-3.0: PyMuPDF, which
 * the reading, parsing, RAG and research code imports, and MinIO, the object
 * store, built unmodified from its pinned upstream release. The notices page
 * lists both and links their upstream source. Counsel still signs off on
 * whether a further source offer is needed; the options are recorded in
 * docs/legal/source-offer-and-placeholders.md.
 */

export const LEGAL_EFFECTIVE_DATE = "2026-11-28";

const ENTITY = `${LEGAL_ENTITY_NAME}, ${LEGAL_ENTITY_CITY}, ${LEGAL_ENTITY_COUNTRY}`;

/** The same sentence in both English documents, so the minimum age cannot drift. */
const AGE =
  "The service is intended for users aged 16 and over. We do not knowingly collect personal data from anyone younger. If you believe a child has an account, contact us and we will delete it.";

const PRIVACY: LegalDocument = {
  id: "privacy",
  title: "Privacy Policy",
  intro:
    "This policy says what MyTutorOS stores when you use it, where that data lives, how long we keep it, and how you get it back or delete it. It covers accounts, courses, learning records, uploaded files and the tutor. It does not cover sites we link to.",
  sections: [
    {
      id: "who-we-are",
      title: "Who we are",
      paragraphs: [
        `MyTutorOS is the service. The legal entity that operates it and is responsible for your personal data is ${ENTITY}. Write to ${LEGAL_CONTACT_EMAIL} about anything in this policy.`,
      ],
    },
    {
      id: "what-we-store",
      title: "What we store",
      paragraphs: [
        "We store what the service needs to work. You can see your own records and remove them from Account and data.",
      ],
      bullets: [
        "Account: display name, email address, a salted password hash, whether your email is verified, and the session cookie that keeps you signed in.",
        "Sign-in links: if you use Google, the Google account identifier and the email address you linked. Recovery and verification tokens are stored hashed and expire.",
        "Learning: the courses you enrol in, lesson and quiz progress, attempts, notes you save, and planner or plan records you create.",
        "Authoring: the courses, lessons, questions and images you create, their versions, and the sharing settings you apply.",
        "Uploads: files and images you attach, stored in private object storage. Uploads are scanned for malware before they are served.",
        "Tutor: conversations, messages and tool results when the AI tutor is enabled, and the memory notes it keeps about you so later answers have context.",
        "Provider keys: if you connect your own model provider, the key is encrypted and shown only as its last four characters.",
        "Invitations: the email address you invite, the course and workspace it belongs to, and whether it was accepted.",
        "Operations: rate-limit counters, request and security logs, and content-free audit records such as who removed a course and when.",
      ],
    },
    {
      id: "where-it-lives",
      title: "Where it lives",
      paragraphs: [
        `Account, course and learning records live in our PostgreSQL database, self-hosted on our own server, and uploaded files and generated images live in ${LEGAL_STORAGE_PROVIDER}, our self-hosted S3-compatible object storage. Both run on the same host as the service. Redis holds short-lived identifiers and rate-limit counters, not your content. The service runs on ${LEGAL_HOSTING_PROVIDER}, in the Singapore region (${LEGAL_HOSTING_REGION}).`,
        `Transactional email is sent through ${LEGAL_EMAIL_PROVIDER} (smtp-relay.brevo.com) as ${LEGAL_CONTACT_EMAIL}. ${LEGAL_CDN_PROVIDER} provides DNS and email routing, and ${LEGAL_CHALLENGE_PROVIDER} provides the sign-up challenge. Where a provider processes data outside your country, we rely on that provider's standard contractual clauses. We do not rely on an adequacy decision for any provider.`,
      ],
    },
    {
      id: "ai",
      title: "The AI tutor",
      paragraphs: [
        "The AI tutor and agent are switched off in the launch deployment. While they are off, your course content, notes and messages are not sent to any model provider.",
        "If we enable the tutor, it will send the content needed for your request to the model provider you or the operator configured, and the response back to you. This policy will name that provider before the switch-on. If you save your own provider key, we use it only for your requests to that provider; it is encrypted at rest and cannot be read back in full.",
        "You can review, correct, export and delete what the tutor remembers at Account, What your agent knows.",
      ],
    },
    {
      id: "why",
      title: "Why we process it",
      paragraphs: [
        "We process personal data to create and secure your account, deliver the courses and invitations you ask for, keep the service reliable, investigate abuse, and meet legal obligations. Where the GDPR or UK GDPR applies, our bases are performance of a contract, our legitimate interest in running a safe service, and consent where we ask for it.",
      ],
    },
    {
      id: "sharing",
      title: "Who else sees it",
      paragraphs: [
        "People you share a course with see that course, not your personal learning records. Workspace members see workspace content. Our service providers process data on our instructions: hosting, email and the sign-up challenge. We do not sell personal data.",
        "The sign-up challenge uses Cloudflare Turnstile when it is enabled; Google receives the sign-in request when you choose Continue with Google.",
      ],
    },
    {
      id: "retention",
      title: "How long we keep it",
      paragraphs: [
        "Account, course and learning records are kept while your account exists. You can delete the account yourself at any time.",
        "When you delete your account we suppress it first so it cannot be used again, then delete the records listed in this policy: enrolments, progress, attempts, notes, learning commands, planner, plan, memory and mastery records, agent tasks and package results. We revoke sessions and identity tokens and purge your private files.",
        "Your account row becomes a non-identifying disabled record so organisation records keep their references. Other learners' progress is not deleted. Drafts you wrote are emptied; if you had published a course, its published version keeps its checksums and goes to a human review, and teaching files it still needs are quarantined.",
        "The deletion ledger stores only your account identifier, the deletion time and completion markers, and is kept for at least 60 days. Encrypted backups are kept for 30 days, so deleted records disappear as the backups expire. Uploads that are never attached expire within 24 hours. Request and security logs are kept for up to 30 days and are content-free.",
      ],
    },
    {
      id: "choices",
      title: "Your choices and rights",
      paragraphs: [
        "At Account and data you can download a copy of your personal learning records (confirm with your current password), review what the tutor remembers, and delete your account (confirm with your password and by typing DELETE).",
        `Depending on where you live, you may also have the right to access, correct, restrict or object to processing, and to complain to a supervisory authority. Write to ${LEGAL_CONTACT_EMAIL} and we will respond within the period the law allows.`,
      ],
    },
    {
      id: "cookies",
      title: "Cookies",
      paragraphs: [
        "We set one session cookie so you stay signed in. It is HttpOnly and not readable by page scripts. If the sign-up challenge is enabled, Cloudflare Turnstile may set its own cookie to tell a person from a bot. We do not use advertising or cross-site tracking cookies.",
      ],
    },
    {
      id: "children",
      title: "Children and age",
      paragraphs: [AGE],
    },
    {
      id: "changes",
      title: "Changes to this policy",
      paragraphs: [
        "If we change how we handle personal data, we update this page and, for material changes, tell you in the product or by email before the change takes effect.",
      ],
    },
  ],
};

const TERMS: LegalDocument = {
  id: "terms",
  title: "Terms of Service",
  intro:
    "These terms are the agreement between you and MyTutorOS for using the hosted service. By creating an account you accept them. If you use the service for an organisation, you confirm you may accept them for it.",
  sections: [
    {
      id: "agreement",
      title: "The agreement",
      paragraphs: [
        `The service is operated by ${ENTITY}. These terms cover the hosted service at this domain, not any copy you run yourself.`,
      ],
    },
    {
      id: "accounts",
      title: "Accounts",
      paragraphs: [
        "Give accurate account details and keep your password secret.",
        AGE,
        "You are responsible for activity under your account. Tell us if you think someone else has access.",
      ],
    },
    {
      id: "acceptable-use",
      title: "Acceptable use",
      paragraphs: [
        "Do not upload unlawful content, infringe other people's rights, attempt to break tenant isolation, probe other accounts, overload the service, or use it to send spam. We may suspend an account that puts the service or other people at risk.",
      ],
    },
    {
      id: "your-content",
      title: "Your content",
      paragraphs: [
        "You keep ownership of the courses, lessons and files you create. You grant us the licence we need to host, back up, scan and display that content to the people you share it with. You are responsible for having the rights to what you upload.",
        "If you delete your account, the handling of courses you published is described in the Privacy Policy: drafts are emptied, published versions keep checksums and go to human review, and other learners' progress is not deleted.",
      ],
    },
    {
      id: "sharing",
      title: "Sharing and invitations",
      paragraphs: [
        "Sharing a course gives the people you invite access to that course, not to your personal learning records. Invitations are single use and expire. Workspace owners control who belongs to their workspace.",
      ],
    },
    {
      id: "ai",
      title: "AI features",
      paragraphs: [
        "The AI tutor and agent are switched off in the launch deployment. When they are enabled, answers are generated by a model provider and can be wrong. Do not rely on them for legal, medical, financial or safety-critical advice. If you connect your own provider key, your use of that provider is also governed by its terms.",
      ],
    },
    {
      id: "availability",
      title: "Availability and changes",
      paragraphs: [
        "The service is offered as it is during the launch period. We may change, pause or withdraw features, and we aim to give notice of changes that materially affect your use. We do not promise uninterrupted availability.",
      ],
    },
    {
      id: "liability",
      title: "Disclaimers and liability",
      paragraphs: [
        "To the extent the law allows, the service is provided without warranties, and our total liability is limited to the total amount you paid us in the twelve months before the claim. Nothing here limits liability that cannot be limited by law, and nothing removes rights you have as a consumer.",
      ],
    },
    {
      id: "notices",
      title: "Open-source notices",
      paragraphs: [
        "The service runs open-source software. This application is Apache-2.0. Some components keep their own licences, including two under AGPL-3.0: PyMuPDF, which the service uses to read and render PDFs, and MinIO, the object store, which is built unmodified from its pinned upstream release. Every component and its licence is listed on the open-source notices page (/licenses), which links the upstream source for each one. Nothing in these terms restricts rights you have under those licences.",
      ],
    },
    {
      id: "termination",
      title: "Ending the agreement",
      paragraphs: [
        "You can stop using the service and delete your account at any time. We may suspend or end access for a serious breach of these terms, with notice where it is practical.",
      ],
    },
    {
      id: "law",
      title: "Governing law",
      paragraphs: [
        "These terms are governed by the law of Viet Nam, and disputes go to the courts of Ho Chi Minh City, Viet Nam.",
      ],
    },
    {
      id: "changes",
      title: "Changes to these terms",
      paragraphs: [
        "We may update these terms as the service develops. We post the new version on this page and, for material changes, tell you in the product or by email before they take effect. Continuing to use the service after a change means you accept the updated terms.",
      ],
    },
    {
      id: "contact",
      title: "Contact",
      paragraphs: [`Questions about these terms: ${LEGAL_CONTACT_EMAIL}.`],
    },
  ],
};

const COPY_BY_LANGUAGE: Record<AppLanguage, LegalCopy> = {
  en: { privacy: PRIVACY, terms: TERMS },
  de,
  fr,
  pl,
  uk,
  vi,
  zh,
};

/** The English documents, used for static metadata and as the source text. */
export const PRIVACY_POLICY = PRIVACY;
export const TERMS_OF_SERVICE = TERMS;
export const LEGAL_DOCUMENTS: LegalCopy = COPY_BY_LANGUAGE.en;

/** The documents for the language the reader chose. */
export function legalCopyFor(language: unknown): LegalCopy {
  return COPY_BY_LANGUAGE[normalizeLanguage(language)];
}

export function legalDocumentFor(language: unknown, id: LegalDocumentId): LegalDocument {
  return legalCopyFor(language)[id];
}
