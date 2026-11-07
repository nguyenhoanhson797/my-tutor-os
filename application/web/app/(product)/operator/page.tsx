import type { Metadata } from "next";

import { serverT } from "@/i18n/server";
import { OperatorConsole } from "@/features/operator/OperatorConsole";

export const metadata: Metadata = {
  title: `${serverT("Moderation")} | MyTutorOS`,
  description: serverT("Review reports, take down or restore listings, and decide appeals."),
  robots: { index: false, follow: false },
};

export default function OperatorPage() {
  return <OperatorConsole />;
}
