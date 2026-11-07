import { ProductAppShell } from "@/features/product-shell/ProductAppShell";
import { AntdProvider } from "@/shared/antd/AntdProvider";

/**
 * Discover route group (one shell, `.domain-ui-plan/01-scope.md`). Signed-in
 * actors get the compiled rail with Discover active; signed-out visitors browse
 * the public catalog on the anonymous rail. The former MarketShell top-nav
 * chrome is retired; pages here never render shell chrome themselves.
 */
export default function MarketRouteLayout({ children }: { children: React.ReactNode }) {
  return (
    <AntdProvider>
      <ProductAppShell>{children}</ProductAppShell>
    </AntdProvider>
  );
}
