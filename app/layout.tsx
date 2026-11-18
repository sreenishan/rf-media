import type { Metadata, Viewport } from "next";
import { Nunito } from "next/font/google";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { BRAND } from "@/lib/brand";
import { THEME_SCRIPT } from "@/components/theme";
import "./globals.css";

// Nunito: rounded letterforms that suit the soft clay look.
const nunito = Nunito({ subsets: ["latin"], variable: "--font-app", display: "swap" });

export const metadata: Metadata = {
  title: { default: `${BRAND.name} — ${BRAND.tagline}`, template: `%s · ${BRAND.name}` },
  description: BRAND.statement,
  applicationName: BRAND.name,
  // Installed on iOS: full-screen, with the app's own name under the home-screen icon.
  appleWebApp: { capable: true, title: BRAND.name, statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8f8f7" },
    { media: "(prefers-color-scheme: dark)", color: "#0e0e11" },
  ],
  // Content can extend under notches and the home indicator; the shell pads with env(safe-area-inset-*).
  viewportFit: "cover",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: the theme script sets data-theme on <html> before React hydrates.
    <html lang="en" className={nunito.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-dvh font-sans">
        <TooltipProvider>{children}</TooltipProvider>
        {/* On phones, toasts sit above the bottom tab bar (64px + safe area). */}
        <Toaster position="bottom-right" mobileOffset={{ bottom: "calc(5rem + env(safe-area-inset-bottom))" }} toastOptions={{ className: "!rounded-lg !border-border !bg-surface !text-fg !shadow-[var(--shadow-pop)] !text-sm" }} />
      </body>
    </html>
  );
}
