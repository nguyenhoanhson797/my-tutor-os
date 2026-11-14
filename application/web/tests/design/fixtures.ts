import { themes } from "@/shared/design/source/themes.mjs";
import type { ResolvedTheme } from "@/shared/design/source/theme-format.mjs";

const legacyMytutor = themes.find(theme => theme.id === "mytutor");
if (!legacyMytutor) throw new Error("mytutor theme missing from themes.mjs");

/** Light roles of the MyTutorOS theme, plus brandText (= brand) and no gradient roles. */
function mytutorRoles(): Record<string, string> {
  const roles: Record<string, string> = {};
  for (const [name, value] of Object.entries(legacyMytutor!.roles as Record<string, string>)) {
    if (name === "gradientHero" || name === "gradientBrand") continue;
    roles[name] = value;
  }
  roles.brandText = roles.brand;
  return roles;
}

/** A complete built-in ResolvedTheme used as the `extends` base in tests. */
export function mytutorBuiltin(): ResolvedTheme {
  return {
    schemaVersion: 1,
    id: "mytutor",
    label: "MyTutorOS",
    description: "Clean light surfaces, violet brand and teal learning accents.",
    roles: mytutorRoles(),
    gradients: {
      hero: {
        angle: 105,
        stops: [
          { color: "#ede9fe", at: 0 },
          { color: "#f5f3ff", at: 45 },
          { color: "#ccfbf1", at: 100 },
        ],
      },
      brand: {
        angle: 120,
        stops: [
          { color: "#7c3aed", at: 0 },
          { color: "#6d28d9", at: 55 },
          { color: "#4c1d95", at: 100 },
        ],
      },
    },
    dark: null,
    fonts: { display: "Bricolage Grotesque", body: "Inter", reading: "Lora" },
    scale: {
      spaceUnit: 4,
      control: { height: 36, heightSm: 32, heightLg: 44, paddingX: 12, iconSize: 16 },
      pad: { card: 16, cardLg: 24, panel: 20, page: 24 },
      gap: { stack: 12, section: 24 },
      type: { headingWeight: 700, strongWeight: 600, labelWeight: 500 },
    },
    shape: {
      radius: { chip: 8, control: 10, card: 16, panel: 12, nav: 10 },
      border: {
        control: { width: 1, role: "borderStrong" },
        panel: { width: 1, role: "border" },
      },
      shadow: {
        control: [],
        controlHover: [],
        controlActive: [],
        field: [],
        card: [
          { x: 0, y: 1, blur: 2, spread: 0, color: "rgba(15, 23, 42, 0.06)" },
          { x: 0, y: 8, blur: 20, spread: -12, color: "rgba(15, 23, 42, 0.18)" },
        ],
        raised: [
          { x: 0, y: 4, blur: 6, spread: -2, color: "rgba(15, 23, 42, 0.05)" },
          { x: 0, y: 12, blur: 24, spread: -6, color: "rgba(15, 23, 42, 0.1)" },
        ],
        popover: [
          { x: 0, y: 8, blur: 16, spread: -8, color: "rgba(15, 23, 42, 0.12)" },
          { x: 0, y: 24, blur: 48, spread: -12, color: "rgba(15, 23, 42, 0.18)" },
        ],
        filled: [
          { x: 0, y: 1, blur: 2, spread: 0, color: "rgba(15, 23, 42, 0.06)" },
          { x: 0, y: 8, blur: 20, spread: -12, color: "rgba(15, 23, 42, 0.18)" },
        ],
      },
      controlLift: 0,
      pagePattern: { kind: "none" },
    },
  };
}
