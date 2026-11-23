import type { Metadata } from "next";

import { LegalPage } from "@/features/platform/legal/LegalPage";
import { PRIVACY_POLICY } from "@/features/platform/legal/legal-content";

export const metadata: Metadata = {
  title: `${PRIVACY_POLICY.title} | MyTutorOS`,
  description: "How MyTutorOS handles personal data.",
};

export default function PrivacyPolicyRoute() {
  return <LegalPage document={PRIVACY_POLICY} />;
}
