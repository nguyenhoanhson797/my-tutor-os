"use client";

import { useState, type FormEvent } from "react";
import { platformFetch } from "../../api";
import { errorMessage } from "../../identity/auth-errors";
import { usePlatformSession } from "../../identity/SessionProvider";
import { isEmailVerified, VERIFICATION_REASON } from "../../identity/verification";
import styles from "../sharing.module.css";

// Course settings: invite an account by email into this private course.
// The invited account must accept while signed in with that verified email.
export function CourseInvites({ courseId }: { courseId: string }) {
  const { session } = usePlatformSession();
  const locked = !isEmailVerified(session);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const invited = email.trim();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await platformFetch(`/courses/${encodeURIComponent(courseId)}/invites`, {
        method: "POST",
        body: { email: invited, actions: ["course.read", "release.read"] },
      });
      setNotice(`Invitation sent to ${invited}. It expires in 7 days.`);
      setEmail("");
    } catch (cause) {
      setError(errorMessage(cause, "The invitation could not be sent. Please retry."));
    } finally {
      setBusy(false);
    }
  }

  return <section className={styles.card} aria-labelledby="course-invites-title">
    <h2 id="course-invites-title">Invite learners</h2>
    <p className={styles.muted}>Invited accounts can join this private course after they accept with the same verified email.</p>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {notice && <p role="status" className={styles.notice}>{notice}</p>}
    <form className={styles.form} onSubmit={event => void submit(event)} aria-busy={busy}>
      <label>Invite by email<input type="email" required maxLength={320} value={email} disabled={busy} onChange={event => setEmail(event.target.value)} /></label>
      <button className={styles.secondary} disabled={busy || locked || !email.trim()} type="submit" aria-describedby={locked ? "invite-locked" : undefined}>Send invitation</button>
      {locked && <p id="invite-locked" className={styles.muted}>{VERIFICATION_REASON.invite}</p>}
    </form>
  </section>;
}
