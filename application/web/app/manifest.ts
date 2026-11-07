import type { MetadataRoute } from "next";
import { DEFAULT_THEME_ID, THEMES } from "@/shared/design/generated/tokens";

const roles = THEMES[DEFAULT_THEME_ID].roles;

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "MyTutorOS",
    short_name: "MyTutorOS",
    description: "Agent-native intelligent learning companion",
    start_url: "/",
    display: "standalone",
    background_color: roles.canvas,
    theme_color: roles.brand,
    icons: [
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      {
        src: "/brand/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
