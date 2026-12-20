import type { Metadata, Viewport } from "next";
import "@fontsource-variable/archivo/wdth.css";
import "./globals.css";
import { ToastProvider } from "./toast";

export const metadata: Metadata = {
  title: "Flintom Reqs",
  description: "Rec sheets and restock photos to approved vendor orders.",
  applicationName: "Flintom Reqs",
  appleWebApp: { capable: true, title: "Reqs", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#1a2440",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
