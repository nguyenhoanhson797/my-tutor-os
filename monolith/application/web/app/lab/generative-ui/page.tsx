import type { Metadata } from "next";

import { GenerativeUILab } from "@/features/generative-ui-lab/GenerativeUILab";

export const metadata: Metadata = {
  title: "Generative UI lab",
  robots: { index: false, follow: false },
};

export default function GenerativeUILabRoute() {
  return <GenerativeUILab />;
}
