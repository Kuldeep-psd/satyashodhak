import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://satyashodhak-nsdl.kuldeep572706.chatgpt.site"),
  title: "Satyashodhak - Ask the NSDL archive",
  description:
    "Semantic discovery across the National Science Digital Library, with page-level evidence and official source links.",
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
