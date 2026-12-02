import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans_Arabic } from "next/font/google";
import { BottomNav } from "@/components/BottomNav";
import { PwaRuntime } from "@/components/PwaRuntime";
import { I18nProvider } from "@/i18n/I18nProvider";
import { DEFAULT_LOCALE, MESSAGES } from "@/i18n/config";
import "./globals.css";

// خط يدعم العربية واللاتينية معاً.
const font = IBM_Plex_Sans_Arabic({
  variable: "--font-app",
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "700"],
});

// العنوان من ملف الترجمة باللغة الافتراضية (الملفات الثابتة تُبنى مرة واحدة).
// تطبيق على الشاشة الرئيسية (PWA، القسم 2.18): أيقونة واسم، ويفتح بملء الشاشة بلا شريط Safari.
export const metadata: Metadata = {
  title: MESSAGES[DEFAULT_LOCALE].app.name,
  applicationName: MESSAGES[DEFAULT_LOCALE].app.name,
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [{ url: "/icons/favicon-48.png", sizes: "48x48", type: "image/png" }],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
  appleWebApp: {
    capable: true,
    title: MESSAGES[DEFAULT_LOCALE].app.name,
    statusBarStyle: "default",
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0a" },
  ],
};

// العربية افتراضية (RTL)؛ I18nProvider يقلب lang وdir حسب لغة المستخدم.
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ar" dir="rtl" className={`${font.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <I18nProvider>
          <PwaRuntime />
          {children}
          <BottomNav />
        </I18nProvider>
      </body>
    </html>
  );
}
