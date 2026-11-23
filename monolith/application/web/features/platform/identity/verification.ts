import type { SessionView } from "@/shared/contracts/platform";

export function isEmailVerified(session: SessionView | null | undefined): boolean {
  return session?.user?.email_verified === true;
}

// Shown next to each control that needs a verified email. The server enforces the same rule.
export const VERIFICATION_REASON = {
  publish: "Verify your email to publish this course.",
  invite: "Verify your email to invite learners.",
  upload: "Verify your email to upload files.",
  accept: "Verify your email to accept this invitation.",
} as const;
