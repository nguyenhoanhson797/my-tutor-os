import { Suspense } from "react";
import { AuthPage } from "@/features/platform/identity/AuthPage";

export default function SignInPage() { return <Suspense fallback={null}><AuthPage mode="signin" /></Suspense>; }
