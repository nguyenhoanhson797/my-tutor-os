import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LegalPage } from "@/features/platform/legal/LegalPage";
import { PRIVACY_POLICY, TERMS_OF_SERVICE } from "@/features/platform/legal/legal-content";

// The owner accepted the copy on 2026-12-04 and removed the draft banner. That
// decision is not a legal review and did not set an effective date, so neither
// may appear. This test fails if a banner or an "Effective ..." line is brought
// back through a flag.

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

afterEach(() => cleanup());

const DOCUMENTS = [
  { title: "Privacy Policy", document: PRIVACY_POLICY },
  { title: "Terms of Service", document: TERMS_OF_SERVICE },
];

describe("legal pages", () => {
  it.each(DOCUMENTS)(
    "renders $title without a draft banner or an effective date",
    ({ title, document }) => {
      render(<LegalPage document={document} />);

      expect(screen.getByRole("heading", { level: 1, name: title })).toBeInTheDocument();
      expect(screen.queryByText(/Draft — pending legal review/)).not.toBeInTheDocument();
      expect(
        screen.queryByText(/placeholder for the owner and legal counsel/i),
      ).not.toBeInTheDocument();
      expect(screen.queryByText(/Effective/)).not.toBeInTheDocument();
      expect(screen.queryByText(/November 28, 2026/)).not.toBeInTheDocument();
    },
  );
});
