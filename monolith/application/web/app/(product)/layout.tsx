import { ProductAppShell } from "@/features/product-shell/ProductAppShell";
import { AntdProvider } from "@/shared/antd/AntdProvider";

// Route group for the product's signed-in pages. Same shell as
// (platform)/layout.tsx; route groups do not change URLs. Public auth and
// legal pages live in (public)/layout.tsx and render without the shell.
export default function ProductRouteLayout({ children }: { children: React.ReactNode }) {
  return (
    <AntdProvider>
      <ProductAppShell>{children}</ProductAppShell>
    </AntdProvider>
  );
}
