import type { NextConfig } from "next";

// لوحة Mauri-Alpha: غير معنية بقيد التطبيق الأصلي (القسم 1 من المرجع)، فتعمل بخادم Next.js عادياً.
// ومع ذلك: المفاتيح السرية تُستعمل في Supabase Edge Functions، لا هنا.
const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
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
