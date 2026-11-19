import { redirect } from "next/navigation";

// Path Builder is not a place of its own: a creator's paths are listed and edited in My Paths.
export default function StudioPathsPage() {
  redirect("/learn/paths");
}
