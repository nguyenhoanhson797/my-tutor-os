"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PlatformApiError, platformFetch } from "../../api";
import { errorMessage } from "../../identity/auth-errors";
import { usePlatformSession } from "../../identity/SessionProvider";
import { isEmailVerified, VERIFICATION_REASON } from "../../identity/verification";
import shell from "../../shell/platform.module.css";
import styles from "../sharing.module.css";

// Accepting is an explicit button press. Link previews and prefetchers must not
// consume a one-time invitation.
export function InviteAcceptPage({ token }: { token: string }) {
  const { session } = usePlatformSession();
  const router = useRouter();
  const locked = !isEmailVerified(session);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<{ message: string; signIn: boolean } | null>(null);

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      await platformFetch(`/invites/${encodeURIComponent(token)}/accept`, { method: "POST" });
      setDone(true);
      // Leave the one-time token behind: the learner lands on their courses, where the new course appears.
      router.replace("/learn/today");
    } catch (cause) {
      const signIn = cause instanceof PlatformApiError && cause.status === 401;
      setError({
        message: signIn
          ? "Sign in with the invited account to accept this invitation."
          : errorMessage(cause, "The invitation could not be accepted. Please retry."),
        signIn,
      });
    } finally {
      setBusy(false);
    }
  }

  return <div className={shell.authGrid}>
    <section className={styles.card} aria-labelledby="invite-title">
      <h1 id="invite-title">Course invitation</h1>
      {done ? (
        <p role="status" className={styles.notice}>You now have access to this course. <Link href="/learn/today">Go to my courses</Link></p>
      ) : (
        <>
          <p className={styles.muted}>Accept to join this private course with your verified account.</p>
          {error && <p role="alert" className={styles.error}>{error.message}</p>}
          {error?.signIn && <p><Link href="/signin">Sign in to accept</Link></p>}
          <button className={shell.primary} disabled={busy || locked} onClick={() => void accept()} type="button">Accept invitation</button>
          {locked && <p className={styles.muted}>{VERIFICATION_REASON.accept}</p>}
        </>
      )}
    </section>
  </div>;
}
