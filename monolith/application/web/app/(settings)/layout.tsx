import { ProductAppShell } from "@/features/product-shell/ProductAppShell";

// Settings renders inside the product shell, exactly like (product): one top
// bar, one icon rail in Agentic, and the settings pane owns its body. Route
// groups do not change URLs.
export default function SettingsRouteLayout({ children }: { children: React.ReactNode }) {
  return (
    <ProductAppShell>{children}</ProductAppShell>
  );
}