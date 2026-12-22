import type { Metadata, Viewport } from "next";
import { Toaster } from "sonner";
import "@fontsource-variable/inter";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "AI Marketing Hub", template: "%s · AI Marketing Hub" },
  description: "Multi-brand Instagram & Facebook automation with local AI agents.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#0B1126" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <Toaster position="top-right" richColors closeButton />
      </body>
    </html>
  );
}
