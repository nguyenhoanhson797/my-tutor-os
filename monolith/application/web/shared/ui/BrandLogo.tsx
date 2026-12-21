import { useTheme } from "@/shared/design/ThemeProvider";
import { cn } from "./styles";

export type BrandLogoVariant = "symbol" | "word" | "full";

export interface BrandLogoProps {
  variant?: BrandLogoVariant;
  /** Rendered height in px; width follows the artwork's aspect ratio. */
  height?: number;
  /** Accessible name. Ignored when `decorative` is set. */
  label?: string;
  /** Hide from assistive tech when adjacent text already names the product. */
  decorative?: boolean;
  className?: string;
}

// Intrinsic sizes of /brand/*.svg, used to reserve space and avoid layout shift.
const ARTWORK: Record<BrandLogoVariant, { file: string; width: number; height: number }> = {
  symbol: { file: "logo", width: 444, height: 380 },
  word: { file: "word", width: 1130, height: 215 },
  full: { file: "full", width: 1565, height: 380 },
};

export function BrandLogo({
  variant = "full",
  height = 32,
  label = "MyTutorOS",
  decorative = false,
  className,
}: BrandLogoProps) {
  const { resolvedMode } = useTheme();
  const art = ARTWORK[variant];
  // The symbol keeps its colors on dark surfaces; only the navy wordmark flips to white. The
  // resolved mode decides, not the theme: Pop and Friendly are light themes that also have a dark set.
  const colorway = resolvedMode === "dark" ? "dark" : "color";
  return (
    // eslint-disable-next-line @next/next/no-img-element -- static SVG, nothing for the image optimizer to do
    <img
      src={`/brand/${colorway}-${art.file}.svg`}
      alt={decorative ? "" : label}
      aria-hidden={decorative || undefined}
      width={Math.round((height * art.width) / art.height)}
      height={height}
      className={cn("block shrink-0 select-none", className)}
      draggable={false}
    />
  );
}
