import type { Metadata } from "next";

import { LicensesPage } from "@/features/platform/legal/LicensesPage";

export const metadata: Metadata = {
  title: "Third-party licences | MyTutorOS",
  description: "The open-source components this service runs and their licences.",
};

export default function LicensesRoute() {
  return <LicensesPage />;
}
