import type { Metadata } from "next";
import "./globals.css";
import { ToastProvider } from "@/components/ui/Toast";

export const metadata: Metadata = {
  // Short name first: it is what shows in a crowded tab strip (the icon is src/app/icon.svg)
  title: "Logistics WorkHub · Dispatch desk",
  description: "Dedicated Logistics WorkHub and Appointment Tracking Application",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-surface-page font-sans text-[#1f222e] antialiased">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
