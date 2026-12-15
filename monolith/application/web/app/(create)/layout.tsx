import { ProductAppShell } from "@/features/product-shell/ProductAppShell";

/**
 * Create route group: the same one shell as Learn and Discover, so the studio
 * reads as one product (`.domain-ui-plan/01-scope.md`). Course-scoped routes
 * own their panes via the shell's full-bleed body.
 */
export default function StudioRouteLayout({ children }: { children: React.ReactNode }) {
  return (
    <ProductAppShell>{children}</ProductAppShell>
  );
}
