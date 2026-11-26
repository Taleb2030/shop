import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans_Arabic } from "next/font/google";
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
export const metadata: Metadata = {
  title: MESSAGES[DEFAULT_LOCALE].app.name,
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

// العربية افتراضية (RTL)؛ I18nProvider يقلب lang وdir حسب لغة المستخدم.
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ar" dir="rtl" className={`${font.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <I18nProvider>{children}</I18nProvider>
      </body>
    </html>
  );
}
