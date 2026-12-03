import type { Metadata } from "next";
import { Inter, Noto_Sans_Thai, JetBrains_Mono } from "next/font/google";
import "./globals.css";

// UI face (Inter, with Noto Sans Thai for Thai glyphs Inter doesn't cover)
// and data/telemetry face (JetBrains Mono) — see the single "tianyan" theme
// in globals.css, which maps --font-sans/--font-mono to these variables.
const inter = Inter({
  variable: "--font-sans",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  display: "swap",
});
const notoSansThai = Noto_Sans_Thai({
  variable: "--font-sans-thai",
  subsets: ["thai"],
  weight: ["500", "600", "700"],
  display: "swap",
});
const jetbrainsMono = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "SRT AI VISION PLATFORM",
    template: "%s | SRT AI VISION PLATFORM",
  },
  description: "SRT AI VISION PLATFORM",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      data-theme="tianyan"
      className={`${inter.variable} ${notoSansThai.variable} ${jetbrainsMono.variable} h-full`}
    >
      <body className="min-h-screen flex flex-col bg-base-200 text-base-content antialiased">
        {children}
      </body>
    </html>
  );
}
