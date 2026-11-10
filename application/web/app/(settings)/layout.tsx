import { CapabilityAccessProvider } from "@/components/access/CapabilityAccessContext";
import CapabilityGate from "@/components/access/CapabilityGate";
import { AntdProvider } from "@/shared/antd/AntdProvider";

/** Settings owns its navigation, independently of the conversation sidebar. */
export default function SettingsRouteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <AntdProvider>
      <CapabilityAccessProvider>
        <CapabilityGate>{children}</CapabilityGate>
      </CapabilityAccessProvider>
    </AntdProvider>
  );
}
