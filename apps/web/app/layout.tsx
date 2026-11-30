import "./globals.css";
import type { Metadata } from "next";
import { Footer, Header } from "@/components/layout/chrome";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"),
  title: { default: "Latchkey: UI resources for developers", template: "%s · Latchkey" },
  description: "Original UI components, sections and effects for developers. Download free resources, buy once, or unlock premium.",
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en"><body className="flex min-h-screen flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-emerald-400 focus:px-3 focus:py-2 focus:text-zinc-950">Skip to content</a>
      <Header /><main id="main" className="flex-1">{children}</main><Footer />
    </body></html>
  );
}
