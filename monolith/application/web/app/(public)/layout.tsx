/**
 * Bare public layout for sign-in, sign-up, email verification and the legal
 * documents. These routes must paint before (and without) a session: they do
 * not mount ProductAppShell, SessionProvider, the ui-context gate or
 * AntdProvider, and they make no `/auth/session` request of their own.
 *
 * The root layout still supplies the theme, i18n bridge and toast viewport;
 * this layout only owns the one scrollable `<main>` landmark every public page
 * needs (the same landmark ProductAppShell used to wrap bare paths in).
 */
export default function PublicRouteLayout({ children }: { children: React.ReactNode }) {
  return (
    <main id="platform-main" tabIndex={-1} className="h-dvh overflow-y-auto">
      {children}
    </main>
  );
}
