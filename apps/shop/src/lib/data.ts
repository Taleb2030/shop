import { cached, cachedOnly } from "./offline";
import { isNetworkError } from "./network";
import { supabase } from "./supabase";

// قراءات تطبيق المحل. RLS يحصرها في محل المستخدم، والتكلفة لا تُعاد إلا لمن يحق له (views).

export interface Model {
  id: string;
  shop_id: string | null; // null = القائمة العامة
  brand: string;
  name: string;
  storage: string;
  /** المخفي لا يظهر في قائمة الإدخال الجديد، ويبقى اسمه على الهواتف الموجودة (11.12). */
  is_active: boolean;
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
  status: "in_stock" | "sold" | "lost" | "returned_to_customer" | "voided";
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
  kind: "cash" | "app" | "debt" | "trade_in" | "loan_offset" | "customer_credit";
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
  return cached("models", async () => {
    return check(
      await supabase().from("models").select("id, shop_id, brand, name, storage, is_active").order("brand").order("name").order("storage"),
    );
  });
}

export async function loadPhonesInStock(): Promise<Phone[]> {
  return cached("phones", async () => {
    return check(
      await supabase()
        .from("phones_v")
        .select("id, model_id, imei, imei2, color, condition, condition_note, source, cost, suggested_price, status, received_at")
        .eq("status", "in_stock")
        .order("received_at"),
    );
  });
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
  return cached("accessories", async () => {
    return check(await supabase().from("accessories").select("id, name, category, suggested_price").eq("is_active", true).order("name"));
  });
}

export async function loadBatches(): Promise<Batch[]> {
  return cached("batches", async () => {
    return check(
      await supabase()
        .from("accessory_batches_v")
        .select("id, accessory_id, quantity_initial, quantity_remaining, unit_cost, received_at, note, source")
        .order("received_at"),
    );
  });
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
  try {
    return check(await supabase().from("customers").select("id, name, phone").ilike("name", `%${q}%`).order("name").limit(8));
  } catch (err) {
    // بلا إنترنت: البحث في آخر نسخة من قائمة الزبائن
    if (!isNetworkError(err)) throw err;
    const all = (await cachedOnly<Customer[]>("customers")) ?? [];
    const needle = q.toLowerCase();
    return all.filter((c) => c.name?.toLowerCase().includes(needle)).slice(0, 8);
  }
}

export async function loadAllCustomers(): Promise<Customer[]> {
  return cached("customers", async () => check(await supabase().from("customers").select("id, name, phone").order("name").limit(5000)));
}

const PREFETCH_KEY = "skolka-prefetch-at";

/**
 * يحفظ في الجهاز آخر نسخة مما تحتاجه العمليات بلا إنترنت (11.14). من الرئيسية، مرة كل 5 دقائق على الأكثر.
 */
export async function prefetchOfflineData(force = false) {
  try {
    const last = Number(localStorage.getItem(PREFETCH_KEY) ?? 0);
    if (!force && Date.now() - last < 5 * 60_000) return;
    localStorage.setItem(PREFETCH_KEY, String(Date.now()));
  } catch {
    // لا شيء
  }
  await Promise.allSettled([
    loadModels(),
    loadPhonesInStock(),
    loadAccessories(),
    loadBatches(),
    loadPaymentMethods(),
    loadExpenseCategories(),
    loadStaff(),
    loadDebtsOverview(),
    loadAllCustomers(),
  ]);
}

export async function loadPaymentMethods(): Promise<PaymentMethod[]> {
  return cached("methods", async () => {
    return check(await supabase().from("payment_methods").select("id, code, name, kind, is_enabled, sort_order").order("sort_order"));
  });
}

// ------------------------------------------------------------------
// المرحلة 6: الديون ورصيد الزبون والإرجاع
// ------------------------------------------------------------------

export interface DebtOverviewRow {
  customer_id: string;
  name: string | null;
  phone: string | null;
  open_total: number;
  open_count: number;
  overdue: boolean;
  oldest_at: string | null;
  credit: number;
}

export async function loadDebtsOverview(): Promise<DebtOverviewRow[]> {
  return cached("debts", async () => {
    return check(await supabase().rpc("debts_overview")) as DebtOverviewRow[];
  });
}

export interface AccountDebt {
  id: string;
  kind: "sale" | "opening" | "loan";
  amount: number;
  remaining: number;
  status: "open" | "paid" | "cancelled";
  due_date: string | null;
  created_at: string;
  note: string | null;
  opening_date_pending: boolean;
  overdue: boolean;
  sale_id: string | null;
  receipt_no: number | null;
}

export interface AccountTransaction {
  id: string;
  type: string;
  direction: "in" | "out";
  amount: number;
  method_code: string | null;
  method_name: string | null;
  method_kind: string;
  reference_no: string | null;
  note: string | null;
  created_at: string;
  staff_id: string;
  staff_name: string;
  voided_at: string | null;
  void_reason: string | null;
  sale_id: string | null;
}

export interface CustomerAccount {
  customer: Customer;
  credit: number;
  debts: AccountDebt[];
  transactions: AccountTransaction[];
}

export async function loadCustomerAccount(customerId: string): Promise<CustomerAccount> {
  try {
    return await cached(`account:${customerId}`, async () => {
      return check(await supabase().rpc("customer_account", { p_customer_id: customerId })) as CustomerAccount;
    });
  } catch (err) {
    // بلا إنترنت، وحساب لم يُفتح من قبل: من آخر نسخة لقائمة الديون (المجموع فقط، لتسجيل السداد)
    if (!isNetworkError(err)) throw err;
    const row = (await cachedOnly<DebtOverviewRow[]>("debts"))?.find((r) => r.customer_id === customerId);
    if (!row) throw err;
    return {
      customer: { id: row.customer_id, name: row.name, phone: row.phone },
      credit: row.credit,
      debts: row.open_total
        ? [
            {
              id: `offline-${row.customer_id}`,
              kind: "sale",
              amount: row.open_total,
              remaining: row.open_total,
              status: "open",
              due_date: null,
              created_at: row.oldest_at ?? new Date().toISOString(),
              note: null,
              opening_date_pending: false,
              overdue: row.overdue,
              sale_id: null,
              receipt_no: null,
            },
          ]
        : [],
      transactions: [],
    };
  }
}

export async function loadCustomerCredit(customerId: string): Promise<number> {
  return check(await supabase().rpc("customer_credit", { p_customer_id: customerId })) as number;
}

export interface SaleDetails {
  sale: {
    id: string;
    receipt_no: number;
    sold_at: string;
    total: number;
    status: "completed" | "partially_returned" | "returned" | "voided";
    staff_id: string;
    customer_id: string | null;
    void_reason: string | null;
    voided_at: string | null;
  };
  customer: { id: string; name: string | null; phone: string | null; credit: number } | null;
  items: {
    id: string;
    kind: "phone" | "accessory";
    label: string;
    imei: string | null;
    quantity: number;
    returned_qty: number;
    unit_price: number;
    warranty_until: string | null;
  }[];
  debt_remaining: number;
  trade_in: { value: number; imei: string; status: string; label: string } | null;
  returns: {
    id: string;
    created_at: string;
    staff_id: string;
    staff_name: string;
    return_value: number;
    debt_cancelled: number;
    trade_in_returned: boolean;
    refund_amount: number;
    refund_method_code: string | null;
    refund_method_name: string | null;
    voided_at: string | null;
    void_reason: string | null;
  }[];
}

export async function loadSaleDetails(saleId: string): Promise<SaleDetails> {
  return check(await supabase().rpc("sale_details", { p_sale_id: saleId })) as SaleDetails;
}

// ------------------------------------------------------------------
// المرحلة 7: المال
// ------------------------------------------------------------------

export interface ExpenseCategory {
  id: string;
  code: string | null;
  name: string | null;
  is_enabled: boolean;
  sort_order: number;
}

export async function loadExpenseCategories(): Promise<ExpenseCategory[]> {
  return cached("categories", async () => {
    return check(await supabase().from("expense_categories").select("id, code, name, is_enabled, sort_order").order("sort_order"));
  });
}

export interface StaffMember {
  id: string;
  display_name: string;
  role: "owner" | "employee";
  is_active: boolean;
  can_see_cost: boolean;
  can_buy_used: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
}

export async function loadStaff(): Promise<StaffMember[]> {
  return cached("staff", async () => {
    return check(
      await supabase()
        .from("staff")
        .select("id, display_name, role, is_active, can_see_cost, can_buy_used, must_change_password, last_login_at")
        .order("display_name"),
    );
  });
}

export interface ShopSettings {
  debt_overdue_days: number;
  count_phones: boolean;
  count_skip_categories: string[];
}

export async function loadShopSettings(): Promise<ShopSettings> {
  return check(await supabase().from("shops").select("debt_overdue_days, count_phones, count_skip_categories").single());
}

/** فئات الإكسسوارات في المحل (لنطاق الجرد). */
export async function loadAccessoryCategories(): Promise<string[]> {
  const list = check(await supabase().from("accessories").select("category"));
  return [...new Set((list as { category: string }[]).map((a) => a.category))].sort((a, b) => a.localeCompare(b));
}

export interface Balance {
  payment_method_id: string;
  code: string | null;
  name: string | null;
  kind: "cash" | "app";
  is_enabled: boolean;
  opening_balance: number;
  total_in: number;
  total_out: number;
  expected: number;
  last_reconciled_at: string | null;
}

/** الأرصدة المتوقعة (للمالك فقط، القسم 2.13). */
export async function loadBalances(): Promise<Balance[]> {
  return check(await supabase().rpc("balances")) as Balance[];
}

export interface TodaySummary {
  sales_count: number;
  sales_total: number;
  returns_total: number;
  expenses_total: number;
  services_total: number;
  services_cost: number;
  debt_payments_total: number;
}

export async function loadTodaySummary(): Promise<TodaySummary> {
  return check(await supabase().rpc("today_summary")) as TodaySummary;
}

export interface MoneyLogRow {
  id: string;
  type: string;
  direction: "in" | "out";
  amount: number;
  method_code: string | null;
  method_name: string | null;
  method_kind: string;
  category_code: string | null;
  category_name: string | null;
  staff_id: string;
  staff_name: string;
  subject_name: string | null;
  customer_name: string | null;
  sale_id: string | null;
  receipt_no: number | null;
  related_transaction_id: string | null;
  transfer_group_id: string | null;
  reference_no: string | null;
  note: string | null;
  created_at: string;
  voided_at: string | null;
  void_reason: string | null;
}

export async function loadMoneyLog(from: string, to: string): Promise<MoneyLogRow[]> {
  return check(await supabase().rpc("money_log", { p_from: from, p_to: to })) as MoneyLogRow[];
}

export interface StaffLoans {
  staff_id: string;
  display_name: string;
  open_total: number;
  loans: { id: string; amount: number; remaining: number; status: string; due_date: string | null; created_at: string; note: string | null }[];
}

export async function loadStaffLoans(): Promise<StaffLoans[]> {
  return cached("staffLoans", async () => {
    return check(await supabase().rpc("staff_loans")) as StaffLoans[];
  });
}

/** سلفة بائع مفتوحة (للمالك، أو البائع لنفسه). null = غير مسموح برؤيتها. */
export async function loadStaffLoanBalance(staffId: string): Promise<number | null> {
  return check(await supabase().rpc("staff_loan_balance", { p_staff_id: staffId })) as number | null;
}

// ------------------------------------------------------------------
// المرحلة 8: الجرد، والأرباح، وتعديل التكلفة، والسجلات
// ------------------------------------------------------------------

export interface CountSheet {
  count_phones: boolean;
  skip_categories: string[];
  categories: string[];
  phones: { id: string; imei: string; imei2: string | null; color: string | null; condition: "new" | "used"; label: string }[];
  accessories: { id: string; name: string; category: string; expected: number }[];
}

/** ورقة الجرد: النطاق، والهواتف «في المخزون» والإكسسوارات بعددها المتوقع (القسم 2.15 و11.11). */
export async function loadCountSheet(): Promise<CountSheet> {
  return check(await supabase().rpc("stock_count_sheet")) as CountSheet;
}

export interface ProfitTotals {
  revenue: number;
  sales_profit: number;
  returns_profit: number;
  services_in: number;
  services_cost: number;
  gross: number;
  expenses: number;
  losses: number;
  recon_short: number;
  recon_surplus: number;
  net: number;
  no_cost_sales: number;
  no_cost_items: number;
  no_cost_losses: number;
}

export interface ProfitReport {
  from: string;
  to: string;
  granularity: "day" | "month";
  totals: ProfitTotals;
  series: { period: string; gross: number; net: number }[];
  expenses_by_category: { code: string | null; name: string | null; amount: number }[];
  missing_cost_count: number;
}

/** الأرباح بين تاريخين (للمالك فقط، القسم 2.14). */
export async function loadProfitReport(from: string, to: string): Promise<ProfitReport> {
  return check(await supabase().rpc("profit_report", { p_from: from, p_to: to })) as ProfitReport;
}

export interface MissingCosts {
  phones: { id: string; imei: string; status: string; color: string | null; received_at: string; label: string; extra_costs: number }[];
  batches: { id: string; accessory_id: string; name: string; category: string; received_at: string; quantity_initial: number; quantity_remaining: number }[];
}

export async function loadMissingCosts(): Promise<MissingCosts> {
  return check(await supabase().rpc("missing_costs")) as MissingCosts;
}

export type AuditKind = "returns" | "voids" | "cost_edits" | "counts";

/** قوائم المالك: المرتجعات، والإلغاءات، وتعديلات التكلفة، والجرد (الشاشة 11). */
export async function loadAuditList<T = Record<string, unknown>>(kind: AuditKind): Promise<T[]> {
  return check(await supabase().rpc("audit_list", { p_kind: kind, p_limit: 200 })) as T[];
}

/** هواتف بأي حالة برقم IMEI (لتعديل تكلفة هاتف مباع). */
export async function findPhonesByImei(imei: string): Promise<Phone[]> {
  const digits = imei.replace(/\D/g, "");
  if (digits.length < 4) return [];
  return check(
    await supabase()
      .from("phones_v")
      .select("id, model_id, imei, imei2, color, condition, condition_note, source, cost, suggested_price, status, received_at")
      .or(`imei.like.*${digits}*,imei2.like.*${digits}*`)
      .order("received_at", { ascending: false })
      .limit(20),
  );
}
