import { ProductAppShell } from "@/features/product-shell/ProductAppShell";
import { AntdProvider } from "@/shared/antd/AntdProvider";

// Route group for the product's public and signed-in auth pages. Same shell as
// (platform)/layout.tsx; route groups do not change URLs.
export default function ProductRouteLayout({ children }: { children: React.ReactNode }) {
  return (
    <AntdProvider>
      <ProductAppShell>{children}</ProductAppShell>
    </AntdProvider>
  );
}
