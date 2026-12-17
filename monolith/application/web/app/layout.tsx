import type { Metadata, Viewport } from "next";
import {
  Bricolage_Grotesque,
  Inter,
  Lexend,
  Lora,
  Nunito,
  Nunito_Sans,
} from "next/font/google";
import "./globals.css";
import ThemeScript from "@/shared/app/ThemeScript";
import ToastViewport from "@/shared/app/ToastViewport";
import ExternalDropGuard from "@/shared/app/ExternalDropGuard";
import { ExternalLinks } from "@/shared/app/ExternalLinks";
import MotionProvider from "@/shared/app/MotionProvider";
import SettingsReturnTracker from "@/features/settings/components/SettingsReturnTracker";
import { AppShellProvider } from "@/context/AppShellContext";
import { ThemeProvider } from "@/shared/design/ThemeProvider";
import { I18nClientBridge } from "@/i18n/I18nClientBridge";

// Inter is the product typeface: neutral, high legibility at the 13-15px UI
// sizes the mockups use, and a close match for their grotesk headings. The
// theme blocks (shared/design/themes) map display and body text onto this
// variable; FONT_VARS in shared/design/generated/tokens.ts lists the mapping.
const fontInter = Inter({
  subsets: ["latin", "vietnamese"],
  display: "swap",
  variable: "--font-inter",
  preload: false,
});

// Lora remains for the few serif spots still referenced by product pages;
// drop it when the auth/admin restyles land.
const fontLora = Lora({
  subsets: ["latin", "vietnamese"],
  display: "swap",
  variable: "--font-lora",
  preload: false,
});

// The remaining built-in families (shared/design/themes). Pop uses Lexend and
// Nunito and Friendly uses Bricolage Grotesque and Nunito Sans. Only Pop's two
// families are the default, so only they preload; the others load on demand.
const fontBricolage = Bricolage_Grotesque({
  subsets: ["latin", "vietnamese"],
  weight: "variable",
  display: "swap",
  variable: "--font-bricolage",
  preload: false,
});

const fontNunitoSans = Nunito_Sans({
  subsets: ["latin", "vietnamese"],
  weight: "variable",
  display: "swap",
  variable: "--font-nunito-sans",
  preload: false,
});

const fontLexend = Lexend({
  subsets: ["latin", "vietnamese"],
  weight: "variable",
  display: "swap",
  variable: "--font-lexend",
  preload: true,
});

const fontNunito = Nunito({
  subsets: ["latin", "vietnamese"],
  weight: "variable",
  display: "swap",
  variable: "--font-nunito",
  preload: true,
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
      className={[
        fontInter.variable,
        fontLora.variable,
        fontBricolage.variable,
        fontNunitoSans.variable,
        fontLexend.variable,
        fontNunito.variable,
      ].join(" ")}
    >
      <head>
        <ThemeScript />
      </head>
      <body
        className="font-sans bg-canvas text-foreground"
        suppressHydrationWarning
      >
        <AppShellProvider>
          <ThemeProvider>
            <SettingsReturnTracker />
            <MotionProvider>
              <I18nClientBridge>
                {children}
                <ExternalLinks />
              </I18nClientBridge>
            </MotionProvider>
          </ThemeProvider>
          <ToastViewport />
          <ExternalDropGuard />
        </AppShellProvider>
      </body>
    </html>
  );
}
