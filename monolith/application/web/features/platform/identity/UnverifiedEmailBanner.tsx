"use client";

import { useTranslation } from "react-i18next";

import { Button } from "@/shared/ui";

import { isEmailVerified } from "./verification";
import { usePlatformSession } from "./SessionProvider";
import styles from "./identity.module.css";

/**
 * A standing nudge for a signed-in account whose email is not verified yet. The account works:
 * reading and learning stay open, while publishing, inviting, uploading and accepting invitations
 * wait for the verified address. It renders nothing at all once the email is verified, so it is
 * safe to mount once in the shell.
 */
export function UnverifiedEmailBanner({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { session } = usePlatformSession();

  if (!session?.user || isEmailVerified(session)) return null;

  return (
    <section
      className={className ? `${styles.banner} ${className}` : styles.banner}
      aria-labelledby="unverified-email-title"
    >
      <h2 id="unverified-email-title" className={styles.bannerTitle}>
        {t("Verify your email")}
      </h2>
      <p className={styles.hint}>
        {t(
          "Your email is not verified. Publishing, inviting learners, uploading files and accepting invitations need a verified email.",
        )}
      </p>
      <div>
        <Button variant="secondary" size="sm" href="/verify-email">
          {t("Verify now")}
        </Button>
      </div>
    </section>
  );
}
