"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";

import { Checkbox } from "@/shared/ui/antd";

/**
 * The sign-up consent. The owner asked for an explicit checkbox, not only the
 * "by creating an account" line: the browser blocks submission until it is
 * ticked, so the agreement is an affirmative act.
 *
 * The links open in a new tab so a half-filled form is not lost. The label is
 * the same translated sentence the card used before, so no new copy is
 * introduced. PLACEHOLDER copy pending legal review, like the pages it links to.
 */
export function SignupConsent({
  className,
  disabled = false,
}: {
  className?: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className={className}>
      <Checkbox name="consent" required disabled={disabled}>
        <span>
          {t("By creating an account, you agree to our")}{" "}
          <Link
            href="/terms"
            target="_blank"
            rel="noreferrer"
            onClick={event => event.stopPropagation()}
          >
            {t("Terms of Service")}
          </Link>{" "}
          {t("and")}{" "}
          <Link
            href="/privacy"
            target="_blank"
            rel="noreferrer"
            onClick={event => event.stopPropagation()}
          >
            {t("Privacy Policy")}
          </Link>
          .
        </span>
      </Checkbox>
    </div>
  );
}
