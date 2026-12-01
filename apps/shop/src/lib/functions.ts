import { FunctionsFetchError, FunctionsHttpError } from "@supabase/supabase-js";
import { supabase } from "./supabase";

// استدعاء Supabase Edge Functions (ما يحتاج مفتاحاً سرياً، القسم 1 من المرجع).
// الأخطاء مفاتيح ترجمة: يُرمى Error برسالة هي المفتاح، فتعرضه errorMessage() من i18n/labels.

export async function invokeFunction<T = unknown>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase().functions.invoke(name, { body });
  if (!error) return data as T;
  if (error instanceof FunctionsHttpError) {
    let key = "unknown";
    try {
      key = ((await error.context.json()) as { error?: string }).error ?? "unknown";
    } catch {
      // رد بلا JSON
    }
    throw new Error(key);
  }
  if (error instanceof FunctionsFetchError) throw new Error("network");
  throw new Error("unknown");
}
