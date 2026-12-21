import { DiscoverShell } from "@/features/product-shell/ProductAppShell";

/**
 * Discover route group: the public catalog opens on the lightweight anonymous
 * shell for signed-out visitors and upgrades to the product shell once a
 * session is known (one quiet background session read). Pages here never
 * render shell chrome themselves.
 */
export default function MarketRouteLayout({ children }: { children: React.ReactNode }) {
  return <DiscoverShell>{children}</DiscoverShell>;
}
