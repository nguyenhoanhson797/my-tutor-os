import { AntdProvider } from "@/shared/antd/AntdProvider";

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <AntdProvider>
      <div className="min-h-screen bg-canvas">{children}</div>
    </AntdProvider>
  );
}
