import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Satyashodhak - Ask the NSDL archive",
  description:
    "Semantic discovery across the National Science Digital Library, with page-level evidence and official source links.",
  openGraph: {
    title: "Satyashodhak",
    description:
      "Ask the NSDL archive and inspect the passages behind every result.",
    type: "website",
  },
  twitter: {
    card: "summary",
    title: "Satyashodhak",
    description:
      "Ask the NSDL archive and inspect the passages behind every result.",
  },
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
