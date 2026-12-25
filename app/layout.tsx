import type { Metadata } from "next";
import "./globals.css";

const deploymentUrl =
  process.env.NEXT_PUBLIC_SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "http://localhost:3000");

export const metadata: Metadata = {
  metadataBase: new URL(deploymentUrl),
  title: "Satyashodhak - Ask the NSDL archive",
  description:
    "Semantic discovery across the National Science Digital Library, with page-level evidence and official source links.",
  icons: { icon: "/favicon.svg" },
  openGraph: {
    title: "Satyashodhak",
    description:
      "Ask the NSDL archive and inspect the passages behind every result.",
    type: "website",
    images: [
      {
        url: "/og.png",
        width: 1731,
        height: 909,
        alt: "Satyashodhak - Ask the NSDL archive",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Satyashodhak",
    description:
      "Ask the NSDL archive and inspect the passages behind every result.",
    images: ["/og.png"],
  },
  alternates: { canonical: "/" },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
