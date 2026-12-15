import { ProductAppShell } from "@/features/product-shell/ProductAppShell";

export default function ProductLayout({ children }: { children: React.ReactNode }) {
  return (
    <ProductAppShell>{children}</ProductAppShell>
  );
}
