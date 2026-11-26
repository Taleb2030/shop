import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// عميل Supabase في المتصفح بالمفتاح العام فقط. صلاحيات Mauri-Alpha تأتي من جدول platform_admins
// وقواعد RLS، والعمليات التي تحتاج service role تمر عبر Edge Functions (admin-create-shop، ...).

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
  });
  return client;
}

/** هل المستخدم الحالي من Mauri-Alpha؟ (RLS يسمح لكل مستخدم بقراءة صفه هو فقط.) */
export async function isPlatformAdmin(userId: string): Promise<boolean> {
  const { data, error } = await supabase()
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  return !error && data != null;
}
