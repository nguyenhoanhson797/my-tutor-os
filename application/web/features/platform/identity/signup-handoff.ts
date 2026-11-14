import { browserStorage, defineStorageKey } from "@/shared/storage";

const SIGNUP_EMAIL = defineStorageKey<string>({
  name: "signup-email",
  scope: "session",
  version: 1,
  fallback: "",
  validate: (value): value is string => typeof value === "string",
});

/**
 * Carries the address typed at sign-up to the sign-in form for one visit, in this
 * tab only. Sign-up never signs anyone in, so the learner has to sign in next;
 * this saves retyping the email. It holds the email and nothing else, and it never
 * goes in a URL. Storage can be blocked; then the learner types the address again.
 */
export function rememberSignupEmail(email: string): void {
  browserStorage.write(SIGNUP_EMAIL, email);
}

/** Reads the remembered email and forgets it, so it fills the form at most once. */
export function takeSignupEmail(): string | null {
  const email = browserStorage.read(SIGNUP_EMAIL);
  browserStorage.remove(SIGNUP_EMAIL);
  return email === "" ? null : email;
}
