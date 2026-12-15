import { ProductAppShell } from "@/features/product-shell/ProductAppShell";

// Route group for the product's signed-in pages. Same shell as
// (platform)/layout.tsx; route groups do not change URLs. Public auth and
// legal pages live in (public)/layout.tsx and render without the shell.
export default function ProductRouteLayout({ children }: { children: React.ReactNode }) {
  return (
    <ProductAppShell>{children}</ProductAppShell>
  );
}
