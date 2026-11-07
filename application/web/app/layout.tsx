import type { Metadata, Viewport } from "next";
import { Inter, Lora } from "next/font/google";
import "./globals.css";
import ThemeScript from "@/components/ThemeScript";
import ToastViewport from "@/components/common/ToastViewport";
import MotionProvider from "@/components/common/MotionProvider";
import SettingsReturnTracker from "@/components/settings/SettingsReturnTracker";
import { AppShellProvider } from "@/context/AppShellContext";
import { ThemeProvider } from "@/shared/design";
import { I18nClientBridge } from "@/i18n/I18nClientBridge";

// Inter is the product typeface: neutral, high legibility at the 13-15px UI
// sizes the mockups use, and a close match for their grotesk headings. The
// theme blocks (shared/design/themes) map display and body text onto this
// variable; FONT_VARS in shared/design/generated/tokens.ts lists the mapping.
const fontInter = Inter({
  subsets: ["latin", "vietnamese"],
  display: "swap",
  variable: "--font-inter",
});

// Lora remains for the few serif spots still referenced by product pages;
// drop it when the auth/admin restyles land.
const fontLora = Lora({
  subsets: ["latin", "vietnamese"],
  display: "swap",
  variable: "--font-lora",
});

export const viewport: Viewport = { interactiveWidget: "resizes-content" };

export const metadata: Metadata = {
  title: "MyTutorOS",
  description: "Agent-native intelligent learning companion",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/brand/favicon-symbol.svg", type: "image/svg+xml" },
      { url: "/brand/favicon-16x16.png", sizes: "16x16", type: "image/png" },
      { url: "/brand/favicon-32x32.png", sizes: "32x32", type: "image/png" },
    ],
    apple: "/brand/apple-touch-icon.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      data-scroll-behavior="smooth"
      className={`${fontInter.variable} ${fontLora.variable}`}
    >
      <head>
        <ThemeScript />
      </head>
      <body
        className="font-sans bg-[var(--background)] text-[var(--foreground)]"
        suppressHydrationWarning
      >
        <AppShellProvider>
          <ThemeProvider>
            <SettingsReturnTracker />
            <MotionProvider>
              <I18nClientBridge>{children}</I18nClientBridge>
            </MotionProvider>
          </ThemeProvider>
          <ToastViewport />
        </AppShellProvider>
      </body>
    </html>
  );
}
