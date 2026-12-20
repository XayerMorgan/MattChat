import type { Metadata } from "next";
import { Antonio, Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const antonio = Antonio({
  variable: "--font-antonio",
  weight: ["400", "600", "700"],
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.MATTCHAT_PUBLIC_URL || "http://localhost:3000"),
  title: "MattChat",
  description:
    "MattChat — chat frontend for LM Studio and commercial APIs with side-by-side source A/B testing.",
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    shortcut: "/icon.svg",
    apple: "/icon.svg",
  },
  openGraph: {
    title: "MattChat",
    description:
      "Chat frontend for LM Studio and commercial APIs with side-by-side A/B testing.",
    type: "website",
    siteName: "MattChat",
    images: [
      {
        url: "/social-preview.jpg",
        width: 1344,
        height: 768,
        alt: "MattChat",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "MattChat",
    description:
      "Chat frontend for LM Studio and commercial APIs with side-by-side A/B testing.",
    images: ["/social-preview.jpg"],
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
      className={`${geistSans.variable} ${geistMono.variable} ${antonio.variable}`}
      suppressHydrationWarning
    >
      {/*
        suppressHydrationWarning: browser extensions inject attrs on <html>/<body>.
        Avoid next/script inline hacks here — React 19 logs errors for script tags
        rendered inside components on the client.
      */}
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
