import { redirect } from "next/navigation";

/**
 * `/settings/progress` was a settings entry that rendered nothing: the real
 * screen is the learner progress page. Keep the old link working by sending it
 * there, before the settings shell paints an empty pane.
 */
export default function SettingsProgressPage() {
  redirect("/learn/progress");
}
