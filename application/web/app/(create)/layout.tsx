import { ProductAppShell } from "@/features/product-shell/ProductAppShell";
import { AntdProvider } from "@/shared/antd/AntdProvider";

/**
 * Create route group: the same one shell as Learn and Discover, so the studio
 * reads as one product (`.domain-ui-plan/01-scope.md`). Course-scoped routes
 * own their panes via the shell's full-bleed body.
 */
export default function StudioRouteLayout({ children }: { children: React.ReactNode }) {
  return (
    <AntdProvider>
      <ProductAppShell>{children}</ProductAppShell>
    </AntdProvider>
  );
}
