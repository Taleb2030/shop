import type { NextConfig } from "next";

// تطبيق المحل يعمل في المتصفح بالكامل ويُصدَّر ملفات ثابتة (القسم 1 من المرجع)،
// حتى يمكن تغليفه لاحقاً بـ Capacitor. لذلك: لا Server Actions، ولا SSR، ولا API routes،
// ولا cacheComponents (يحتاج خادم Node.js).
const nextConfig: NextConfig = {
  output: "export",
  images: { unoptimized: true },
  transpilePackages: ["@phone-shops/core"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
