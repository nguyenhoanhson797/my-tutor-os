import type { MetadataRoute } from "next";
import { THEMES } from "@/shared/design/generated/tokens";

// The installed app keeps its MyTutorOS brand chrome (name and icons), so its
// colours are the mytutor set, not whichever theme is the default.
const roles = THEMES.mytutor.roles;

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
