import { redirect } from "next/navigation";

// The product root is the learner home. Legacy workspace routes were removed;
// every signed-out visitor is routed through the product shell's sign-in gate.
export default function RootPage() {
  redirect("/learn/today");
}
