/**
 * Legal page copy: Privacy Policy and Terms of Service.
 *
 * PLACEHOLDER TEXT. Everything in this module is a first draft written for the
 * launch review, not legal advice and not reviewed by a lawyer. The owner and
 * legal counsel must replace it before the first external user is invited; the
 * pages render a visible draft banner until `LEGAL_COPY_REVIEWED` is true.
 *
 * The text is English-only on purpose: legal documents are usually published in
 * one governing language. UI chrome around the text still goes through `t()`.
 */

/** Flip to true only after the owner and legal counsel approve this wording. */
export const LEGAL_COPY_REVIEWED = false;

/**
 * The licence notices live on /licenses (features/platform/legal/LicensesPage).
 * The footer links there instead of claiming a source offer: the application is
 * Apache-2.0 and the AGPL component (MinIO) runs unmodified, so counsel must
 * decide whether any component needs a network source offer before launch.
 */

export const LEGAL_EFFECTIVE_DATE = "2026-11-23";

export interface LegalSection {
  /** Anchor id; also the stable key for deep links from consent copy. */
  id: string;
  title: string;
  paragraphs: string[];
  bullets?: string[];
}

export interface LegalDocument {
  id: "privacy" | "terms";
  title: string;
  intro: string;
  sections: LegalSection[];
}

/**
 * PLACEHOLDER: a monitored inbox the owner will answer. The old value used a
 * `.example` address, which is reserved and cannot receive mail, so it read as
 * a real contact while being undeliverable.
 */
const CONTACT = "[PLACEHOLDER: monitored privacy and legal contact email]";

export const PRIVACY_POLICY: LegalDocument = {
  id: "privacy",
  title: "Privacy Policy",
  intro:
    "This policy explains what MyTutorOS collects when you create an account, learn, author a course or accept an invitation, why we collect it, and what you can ask us to do with it.",
  sections: [
    {
      id: "who-we-are",
      title: "Who we are",
      paragraphs: [
        "[PLACEHOLDER: legal entity name, registered address and, where required, a data protection officer] is the controller of the personal data described here. You can reach us at " +
          CONTACT +
          ".",
      ],
    },
    {
      id: "what-we-collect",
      title: "What we collect",
      paragraphs: [
        "We collect only what the service needs to work:",
      ],
      bullets: [
        "Account data: display name, email address, a salted password hash, and whether your email is verified.",
        "Learning data: the courses you enrol in, lesson and quiz progress, and the notes or responses you choose to save.",
        "Content you upload or author: courses, lessons, files and images, and the sharing settings you apply to them.",
        "Invitations: the email address you invite and the workspace the invitation belongs to.",
        "Technical data: session cookies, request logs, and security events such as failed sign-ins or rate-limit hits.",
      ],
    },
    {
      id: "ai-features",
      title: "AI features are switched off at launch",
      paragraphs: [
        "The AI tutor and agent are disabled in the launch deployment. While they are off, your course content, notes and messages are not sent to any model provider. If we enable them later, we will say which provider processes what, on what legal basis, and how to opt out before the feature is switched on.",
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
        "Course owners and workspace members see the content you share with them; your personal learning records stay private to you. We use service providers for hosting, object storage, transactional email and error monitoring. [PLACEHOLDER: name the providers and their locations.] We do not sell personal data.",
        "Where a provider processes data outside your region, the transfer relies on [PLACEHOLDER: transfer mechanism, for example an adequacy decision or standard contractual clauses].",
      ],
    },
    {
      id: "retention",
      title: "How long we keep it",
      paragraphs: [
        "Account and learning data are kept while your account exists. When you delete your account, personal records are deleted or anonymised, and encrypted backups expire within 30 days. Security logs are kept for [PLACEHOLDER: retention period] and then deleted.",
      ],
    },
    {
      id: "rights",
      title: "Your choices and rights",
      paragraphs: [
        "You can export your learning records and request deletion from Account and data. Depending on where you live, you may also have the right to access, correct, restrict or object to processing, and to complain to a supervisory authority. Write to " +
          CONTACT +
          " and we will respond within the period the law allows.",
      ],
    },
    {
      id: "cookies",
      title: "Cookies",
      paragraphs: [
        "We set a session cookie so you stay signed in, and a security cookie for the sign-up challenge. We do not use advertising or cross-site tracking cookies at launch.",
      ],
    },
    {
      id: "children",
      title: "Children and age",
      paragraphs: [
        "The service is intended for adults. [PLACEHOLDER: confirm the minimum age (16 or 18) and whether younger learners may use the service with guardian consent; the audience has not been confirmed.] We do not knowingly collect personal data from anyone below that age. If you believe a child has an account, contact us and we will remove it.",
      ],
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

export const TERMS_OF_SERVICE: LegalDocument = {
  id: "terms",
  title: "Terms of Service",
  intro:
    "These terms are the agreement between you and MyTutorOS for using the hosted service. By creating an account you accept them.",
  sections: [
    {
      id: "agreement",
      title: "The agreement",
      paragraphs: [
        "The service is operated by [PLACEHOLDER: legal entity name]. If you use the service for an organisation, you confirm you may accept these terms for it.",
      ],
    },
    {
      id: "accounts",
      title: "Accounts",
      paragraphs: [
        "You must give accurate account details, keep your password secret, and be old enough to consent to data processing where you live. [PLACEHOLDER: confirm the minimum age, for example 16 in the EU or 18 elsewhere.] You are responsible for activity under your account.",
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
        "You keep ownership of the courses, lessons and files you create. You grant us the licence we need to host, back up and display that content to the people you share it with. You are responsible for having the rights to what you upload.",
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
      id: "availability",
      title: "Availability and changes",
      paragraphs: [
        "The service is offered as it is during the launch period. We may change, pause or withdraw features, and we aim to give notice of changes that materially affect your use.",
      ],
    },
    {
      id: "liability",
      title: "Disclaimers and liability",
      paragraphs: [
        "To the extent the law allows, the service is provided without warranties, and our total liability is limited to [PLACEHOLDER: amount or twelve months of fees]. Nothing here limits liability that cannot be limited by law.",
      ],
    },
    {
      id: "notices",
      title: "Open-source notices",
      paragraphs: [
        "The service runs open-source software: this application is Apache-2.0 and the object store, MinIO, is AGPL-3.0 and runs unmodified. The components and their licences are listed on the open-source notices page (/licenses). [PLACEHOLDER: counsel to confirm the notices and whether any component needs a further source offer under its licence.] Nothing in these terms restricts rights you have under those licences.",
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
        "These terms are governed by the law of [PLACEHOLDER: jurisdiction], and disputes go to the courts of [PLACEHOLDER: venue].",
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
      paragraphs: ["Questions about these terms: " + CONTACT + "."],
    },
  ],
};

export const LEGAL_DOCUMENTS: Record<LegalDocument["id"], LegalDocument> = {
  privacy: PRIVACY_POLICY,
  terms: TERMS_OF_SERVICE,
};
