import { Suspense } from "react";
import { FunnelPageView } from "@/features/platform/funnel/FunnelPageView";
import { AuthPage } from "@/features/platform/identity/AuthPage";

export default function SignUpPage() {
  return (
    <>
      <FunnelPageView screen="/signup" />
      <Suspense fallback={null}>
        <AuthPage mode="signup" />
      </Suspense>
    </>
  );
}
