import type { Metadata } from "next";
import "@fontsource/albert-sans/300.css";
import "@fontsource/albert-sans/400.css";
import "@fontsource/albert-sans/500.css";
import "@fontsource/albert-sans/600.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "AgniTrace | Thermal Source Intelligence",
  description:
    "A thermal intelligence console that classifies satellite detected heat sources across the India region using real NASA FIRMS data and OpenStreetMap context.",
  applicationName: "AgniTrace",
  keywords: [
    "NASA FIRMS",
    "thermal anomalies",
    "fire detection",
    "industrial fires",
    "crop burning",
    "satellite monitoring",
    "India",
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        style={{
          fontFamily:
            '"Albert Sans", "Helvetica Neue", Arial, sans-serif',
        }}
      >
        {children}
      </body>
    </html>
  );
}
