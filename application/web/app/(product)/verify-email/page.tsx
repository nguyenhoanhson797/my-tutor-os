import { Suspense } from "react";
import { VerifyEmailPage } from "@/features/platform/identity/VerifyEmailPage";

export default function VerifyEmailRoute() {
  return <Suspense fallback={null}><VerifyEmailPage /></Suspense>;
}
