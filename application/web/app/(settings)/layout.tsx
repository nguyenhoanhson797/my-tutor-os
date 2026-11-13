import { ProductAppShell } from "@/features/product-shell/ProductAppShell";
import { AntdProvider } from "@/shared/antd/AntdProvider";

// Settings renders inside the product shell, exactly like (product): one top
// bar, one icon rail in Agentic, and the settings pane owns its body. Route
// groups do not change URLs; the settings layout below keeps its providers.
export default function SettingsRouteLayout({ children }: { children: React.ReactNode }) {
  return (
    <AntdProvider>
      <ProductAppShell>{children}</ProductAppShell>
    </AntdProvider>
  );
}