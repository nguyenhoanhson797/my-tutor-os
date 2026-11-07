import { ProductAppShell } from "@/features/product-shell/ProductAppShell";
import { AntdProvider } from "@/shared/antd/AntdProvider";

export default function ProductLayout({ children }: { children: React.ReactNode }) {
  return (
    <AntdProvider>
      <ProductAppShell>{children}</ProductAppShell>
    </AntdProvider>
  );
}
