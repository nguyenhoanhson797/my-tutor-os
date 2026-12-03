/** Shape of the Privacy Policy and Terms documents, shared by every locale. */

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

export type LegalDocumentId = LegalDocument["id"];
export type LegalCopy = Record<LegalDocumentId, LegalDocument>;
