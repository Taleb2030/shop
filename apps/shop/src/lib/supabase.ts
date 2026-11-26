import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getDeviceId } from "./device";

// عميل Supabase للمتصفح فقط. المفتاح العام (anon) فقط؛ الحماية في RLS ودوال RPC.
// ما يحتاج مفتاحاً سرياً يكون في Supabase Edge Functions (القسم 1 من المرجع).
// كل طلب يحمل معرّف الجهاز (x-device-id) للتحقق من الجهاز النشط.

let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (client) return client;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY (see .env.example)");
  }
  client = createClient(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true },
    global: { headers: { "x-device-id": getDeviceId() } },
  });
  return client;
}
