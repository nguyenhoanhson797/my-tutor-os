// Plain-language copy for product error codes. authErrorMessage returns null for
// codes it does not know, so the caller can fall back to the server message.
import { PlatformApiError } from "@/shared/api/platform";

type Translate = (key: string, values?: Record<string, unknown>) => string;

type Message = { key: string; values?: Record<string, unknown> };

/** Text for any failed product request: the mapped copy, else the server message, else the fallback. */
export function errorMessage(cause: unknown, fallback: string, t?: Translate): string {
  if (cause instanceof PlatformApiError) {
    return authErrorMessage(cause.code, cause.status, cause.details, t) ?? cause.message;
  }
  return cause instanceof Error ? cause.message : fallback;
}

export function authErrorMessage(
  code: string | null | undefined,
  status?: number,
  details: Record<string, unknown> = {},
  t?: Translate,
): string | null {
  const message = authError(code, status, details);
  if (!message) return null;
  if (!t) return render(message);
  const translated = t(message.key, message.values);
  // A catalog without this key returns the English key, which may still contain
  // placeholders. Render the English sentence rather than showing template text.
  return translated.includes("{{") ? render(message) : translated;
}

function authError(
  code: string | null | undefined,
  status?: number,
  details: Record<string, unknown> = {},
): Message | null {
  switch (code) {
    case "account_link_required":
      return {
        key: "This email already has a password account that is not verified. Sign in with that password and verify the email, then use Google again.",
      };
    case "age_requirement_not_met":
      return { key: "You must be 18 or older to create an account." };
    case "challenge_failed":
      return { key: "The security check did not pass. Complete it again and retry." };
    case "rate_limited":
      return retryMessage(details.retry_after_seconds);
    case "email_not_verified":
      return {
        key: "Verify your email address before you do this. Check your inbox for the verification link.",
      };
    case "invite_email_mismatch":
      return {
        key: "This invitation was sent to a different email address. Sign in with the invited account to accept it.",
      };
    case "invite_unavailable":
      return { key: "This invitation has expired, was already used, or was revoked." };
    default:
      return status === 410
        ? { key: "This link has expired or was already used. Request a new one." }
        : null;
  }
}

function retryMessage(seconds: unknown): Message {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) {
    return { key: "Too many attempts. Try again later." };
  }
  if (seconds >= 3600) {
    const hours = Math.ceil(seconds / 3600);
    return {
      key:
        hours === 1
          ? "Too many attempts. Try again in {{count}} hour."
          : "Too many attempts. Try again in {{count}} hours.",
      values: { count: hours },
    };
  }
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return {
    key:
      minutes === 1
        ? "Too many attempts. Try again in {{count}} minute."
        : "Too many attempts. Try again in {{count}} minutes.",
    values: { count: minutes },
  };
}

function render(message: Message): string {
  const values = message.values ?? {};
  return message.key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) =>
    String(values[name] ?? ""),
  );
}
