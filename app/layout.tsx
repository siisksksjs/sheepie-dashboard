import type { Metadata } from "next";
import localFont from "next/font/local";
import { Toaster } from "sonner";
import "./globals.css";

const playfair = localFont({
  src: "./fonts/playfair-display-latin.woff2",
  variable: "--font-display",
  weight: "400 700",
  adjustFontFallback: "Times New Roman",
});

const quicksand = localFont({
  src: "./fonts/quicksand-latin.woff2",
  variable: "--font-body",
  weight: "400 700",
});

export const metadata: Metadata = {
  title: "Sheepie | Inventory & Order Management",
  description: "Internal inventory and order management system for Sheepie",
  robots: {
    index: false,
    follow: false,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${playfair.variable} ${quicksand.variable} antialiased font-body`}
      >
        {children}
        <Toaster
          position="bottom-center"
          offset={96}
          toastOptions={{ className: "!rounded-2xl !border !border-white/80 !bg-white/90 !backdrop-blur-xl !text-[#213368] !font-body" }}
        />
      </body>
    </html>
  );
}
