import { Suspense } from "react";
import { AuthPage } from "@/features/platform/identity/AuthPage";

export default function SignUpPage() { return <Suspense fallback={null}><AuthPage mode="signup" /></Suspense>; }
