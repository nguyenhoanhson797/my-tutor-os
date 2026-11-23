import type { Metadata } from "next";

import { LegalPage } from "@/features/platform/legal/LegalPage";
import { TERMS_OF_SERVICE } from "@/features/platform/legal/legal-content";

export const metadata: Metadata = {
  title: `${TERMS_OF_SERVICE.title} | MyTutorOS`,
  description: "The agreement for using the MyTutorOS hosted service.",
};

export default function TermsRoute() {
  return <LegalPage document={TERMS_OF_SERVICE} />;
}
