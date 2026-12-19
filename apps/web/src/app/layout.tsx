import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "@/components/Providers";
import { Navbar } from "@/components/Navbar";

export const metadata: Metadata = { title: "StreamSphere", description: "Video content, playback entitlements & subscriptions — demo OTT platform" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <Navbar />
          <main id="main">{children}</main>
          <footer className="mt-16 border-t border-line px-8 py-6 text-xs text-muted">
            StreamSphere demo · synthetic data only · sample videos are public open-movie clips · payments, CDN and email are sandbox simulations.
          </footer>
        </Providers>
      </body>
    </html>
  );
}
