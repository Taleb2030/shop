import { FunctionsFetchError, FunctionsHttpError } from "@supabase/supabase-js";
import { supabase } from "./supabase";

// استدعاء دوال اللوحة (RPC) وEdge Functions. الأخطاء مفاتيح ترجمة: يُرمى Error برسالة هي المفتاح.

export async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase().rpc(fn, args);
  if (error) throw new Error(error.message?.split(":")[0]?.trim() || "unknown");
  return data as T;
}

export async function invoke<T = unknown>(name: string, body: Record<string, unknown>): Promise<T> {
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

export function errorKey(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return "unknown";
}
