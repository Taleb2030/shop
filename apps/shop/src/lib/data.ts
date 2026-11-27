import { supabase } from "./supabase";

// قراءات تطبيق المحل. RLS يحصرها في محل المستخدم، والتكلفة لا تُعاد إلا لمن يحق له (views).

export interface Model {
  id: string;
  shop_id: string | null; // null = القائمة العامة
  brand: string;
  name: string;
  storage: string;
}

export interface Phone {
  id: string;
  model_id: string;
  imei: string;
  imei2: string | null;
  color: string | null;
  condition: "new" | "used";
  condition_note: string | null;
  source: "supplier" | "customer_purchase" | "trade_in" | "opening" | "capital";
  cost: number | null;
  suggested_price: number | null;
  status: "in_stock" | "sold" | "lost";
  received_at: string;
}

export interface Accessory {
  id: string;
  name: string;
  category: string;
  suggested_price: number | null;
}

export interface Batch {
  id: string;
  accessory_id: string;
  quantity_initial: number;
  quantity_remaining: number;
  unit_cost: number | null;
  received_at: string;
  note: string | null;
  source: "opening" | "supplier" | "capital";
}

export interface Customer {
  id: string;
  name: string | null;
  phone: string | null;
}

export interface OpeningDebt {
  id: string;
  amount: number;
  remaining: number;
  note: string | null;
  created_at: string;
  opening_date_pending: boolean;
  customer: Customer | null;
}

export interface PaymentMethod {
  id: string;
  code: string | null;
  name: string | null;
  kind: "cash" | "app" | "debt" | "trade_in" | "loan_offset";
  is_enabled: boolean;
  sort_order: number;
}

function check<T>(result: { data: T | null; error: unknown }): T {
  if (result.error) throw result.error;
  return result.data as T;
}

export function modelLabel(m: Pick<Model, "brand" | "name" | "storage">): string {
  return `${m.brand} ${m.name} ${m.storage}`;
}

export async function loadModels(): Promise<Model[]> {
  return check(
    await supabase().from("models").select("id, shop_id, brand, name, storage").eq("is_active", true).order("brand").order("name").order("storage"),
  );
}

export async function loadPhonesInStock(): Promise<Phone[]> {
  return check(
    await supabase()
      .from("phones_v")
      .select("id, model_id, imei, imei2, color, condition, condition_note, source, cost, suggested_price, status, received_at")
      .eq("status", "in_stock")
      .order("received_at"),
  );
}

/** هل IMEI موجود «في المخزون» في المحل (فحص فوري قبل الحفظ)؟ */
export async function imeiInStock(imei: string): Promise<boolean> {
  if (!/^\d{15}$/.test(imei)) return false;
  const data = check(
    await supabase().from("phones").select("id").eq("status", "in_stock").or(`imei.eq.${imei},imei2.eq.${imei}`).limit(1),
  );
  return data.length > 0;
}

export async function loadAccessories(): Promise<Accessory[]> {
  return check(await supabase().from("accessories").select("id, name, category, suggested_price").eq("is_active", true).order("name"));
}

export async function loadBatches(): Promise<Batch[]> {
  return check(
    await supabase()
      .from("accessory_batches_v")
      .select("id, accessory_id, quantity_initial, quantity_remaining, unit_cost, received_at, note, source")
      .order("received_at"),
  );
}

export async function loadOpeningDebts(): Promise<OpeningDebt[]> {
  return check(
    await supabase()
      .from("debts")
      .select("id, amount, remaining, note, created_at, opening_date_pending, customer:customers(id, name, phone)")
      .eq("kind", "opening")
      .neq("status", "cancelled")
      .order("created_at", { ascending: false }),
  ) as unknown as OpeningDebt[];
}

/** منع تكرار الزبائن: من سُجّلوا باسم قريب (القسم 2.8). */
export async function searchCustomers(query: string): Promise<Customer[]> {
  const q = query.trim().replace(/[%_,()*]/g, "");
  if (q.length < 2) return [];
  return check(await supabase().from("customers").select("id, name, phone").ilike("name", `%${q}%`).order("name").limit(8));
}

export async function loadPaymentMethods(): Promise<PaymentMethod[]> {
  return check(await supabase().from("payment_methods").select("id, code, name, kind, is_enabled, sort_order").order("sort_order"));
}
