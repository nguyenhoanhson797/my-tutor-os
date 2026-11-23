"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { platformFetch } from "@/shared/api/platform";
import { BrandLogo } from "@/shared/ui";
import { errorMessage } from "./auth-errors";
import { LegalFooter } from "../legal/LegalPage";
import styles from "./identity.module.css";

type Outcome = { state: "done" } | { state: "failed"; message: string };

// Confirms the one-time verification token from the emailed link.
export function VerifyEmailPage() {
  const { t } = useTranslation();
  const token = useSearchParams().get("token") ?? "";
  const router = useRouter();
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  useEffect(() => {
    if (!token) return;
    let active = true;
    platformFetch("/auth/verification/confirm", { method: "POST", body: { token } })
      .then(() => {
        if (!active) return;
        setOutcome({ state: "done" });
        // The token is single-use. Drop it from the address bar once it is spent.
        router.replace("/verify-email");
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setOutcome({ state: "failed", message: errorMessage(cause, t("The verification could not be completed. Please retry."), t) });
      });
    return () => {
      active = false;
    };
    // Keyed on the token only. A new router object must not cancel the request, because the server
    // has already spent the single-use token by the time the response arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return <div className={styles.page}>
    <section className={styles.card} aria-labelledby="verify-title">
      <div className={styles.brandRow}>
        <BrandLogo variant="full" height={44} />
      </div>
      <h1 id="verify-title" className={styles.title}>{t("Verify your email")}</h1>
      {!token && !outcome && <p className={styles.error} role="alert">{t("This verification link is incomplete. Open the link from your email again.")}</p>}
      {token && !outcome && <p className={styles.subtitle} aria-busy="true">{t("Checking your link…")}</p>}
      {outcome?.state === "done" && <p className={styles.notice} role="status">{t("Your email is verified. You can now create courses, accept invites, and upload files.")} <Link href="/learn/today">{t("Continue learning")}</Link></p>}
      {outcome?.state === "failed" && <p className={styles.error} role="alert">{outcome.message}</p>}
      <LegalFooter className={styles.legal} />
    </section>
  </div>;
}
