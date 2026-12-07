"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";

import { Checkbox } from "@/shared/ui";

export const OPTIONAL_CONSENTS = ["ai_tutor", "product_email", "marketplace"] as const;
export type OptionalConsent = (typeof OPTIONAL_CONSENTS)[number];

export interface ConsentState {
  ageConfirmed: boolean;
  serviceAccepted: boolean;
  optional: ReadonlySet<OptionalConsent>;
}

export const EMPTY_CONSENT: ConsentState = {
  ageConfirmed: false,
  serviceAccepted: false,
  optional: new Set(),
};

/**
 * Per-purpose consent at sign-up. Each purpose has its own unticked box; nothing is pre-ticked.
 * Service delivery and the age confirmation are required. The three optional purposes are
 * unticked by default and can be left off without blocking sign-up.
 *
 * The labels are the English proposal from notices-and-consent.md section 2.2. Counsel approves
 * the wording before launch; the human translator pass comes later.
 */
export function SignupConsent({
  className,
  disabled = false,
  value,
  onChange,
}: {
  className?: string;
  disabled?: boolean;
  value: ConsentState;
  onChange: (next: ConsentState) => void;
}) {
  const { t } = useTranslation();

  function toggleOptional(purpose: OptionalConsent, checked: boolean) {
    const next = new Set(value.optional);
    if (checked) next.add(purpose);
    else next.delete(purpose);
    onChange({ ...value, optional: next });
  }

  return (
    <div className={className}>
      <Checkbox
        name="service_consent"
        required
        disabled={disabled}
        checked={value.serviceAccepted}
        onChange={checked => onChange({ ...value, serviceAccepted: checked })}
      >
        <span>
          {t("I agree to the")}{" "}
          <Link href="/terms" target="_blank" rel="noreferrer" onClick={event => event.stopPropagation()}>
            {t("Terms of Service")}
          </Link>{" "}
          {t("and")}{" "}
          <Link href="/privacy" target="_blank" rel="noreferrer" onClick={event => event.stopPropagation()}>
            {t("Privacy Policy")}
          </Link>
          {". "}
          {t("I understand what my account data is used for.")}
        </span>
      </Checkbox>
      <Checkbox
        name="age_confirmed"
        required
        disabled={disabled}
        checked={value.ageConfirmed}
        onChange={checked => onChange({ ...value, ageConfirmed: checked })}
      >
        <span>{t("I am 16 years old or older.")}</span>
      </Checkbox>
      <Checkbox
        name="ai_tutor_consent"
        disabled={disabled}
        checked={value.optional.has("ai_tutor")}
        onChange={checked => toggleOptional("ai_tutor", checked)}
      >
        <span>
          {t(
            "Optional: the AI tutor may send my messages and notes to the model provider to answer me. Some of what I write can be sensitive personal data, such as health, beliefs or private life.",
          )}
        </span>
      </Checkbox>
      <Checkbox
        name="product_email_consent"
        disabled={disabled}
        checked={value.optional.has("product_email")}
        onChange={checked => toggleOptional("product_email", checked)}
      >
        <span>{t("Optional: send me product emails from MyTutorOS.")}</span>
      </Checkbox>
      <Checkbox
        name="marketplace_consent"
        disabled={disabled}
        checked={value.optional.has("marketplace")}
        onChange={checked => toggleOptional("marketplace", checked)}
      >
        <span>{t("Optional: allow my published courses to appear in the marketplace.")}</span>
      </Checkbox>
    </div>
  );
}
