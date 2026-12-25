import type { MetadataRoute } from "next";

import { translate } from "@/lib/i18n/dictionaries";

/**
 * PWA web app manifest (served at /manifest.webmanifest). The app defaults to
 * Arabic/RTL, so the manifest is fixed to Arabic rather than following the
 * in-app language toggle — installed home-screen metadata doesn't change
 * per-session anyway. Reuses the existing nav.appName string so the name
 * can't drift from the in-app branding.
 */
export default function manifest(): MetadataRoute.Manifest {
  const appName = translate("ar", "nav.appName");

  return {
    name: `تطبيق ${appName}`,
    short_name: appName,
    lang: "ar",
    dir: "rtl",
    start_url: "/dashboard",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#0f172a",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512-maskable.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
