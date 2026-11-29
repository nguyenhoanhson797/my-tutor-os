import { redirect } from "next/navigation";

/**
 * The single-tenant account manager predates the platform identity service:
 * it reads the legacy `dt_token` session and cannot see a platform session.
 * Its URL is kept as a pointer to the operator surface that replaced it.
 */
export default function LegacyAdminUsersPage() {
  redirect("/platform-admin");
}
