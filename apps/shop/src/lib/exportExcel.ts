import { labelOf } from "@/i18n/labels";
import type { Locale } from "@/i18n/config";
import { supabase } from "./supabase";

// التصدير إلى Excel (القسم 2.16، 11.12): كل بيانات المحل في ملف .xlsx واحد يُنشأ في الجهاز،
// صفحة لكل قسم، وعناوين الأعمدة بلغة المالك. البيانات من public.export_data() (للمالك فقط).

type T = (key: string, params?: Record<string, string | number>) => string;
type Row = Record<string, unknown>;

interface ExportData {
  shop: { name: string; login_code: string; started_at: string | null };
  exported_at: string;
  [sheet: string]: unknown;
}

type Kind = "text" | "money" | "number" | "date" | "day" | "bool";

interface Column {
  /** مفتاح العنوان في export.cols */
  col: string;
  kind?: Kind;
  get: (r: Row) => unknown;
}

interface SheetDef {
  key: string;
  columns: Column[];
}

const DATE_TIME = "dd/mm/yyyy hh:mm";
const DATE = "dd/mm/yyyy";
const MONEY = "#,##0";

function sheets(t: T): SheetDef[] {
  const tr = (prefix: string) => (v: unknown) => (v == null || v === "" ? null : t(`${prefix}.${String(v)}`));
  const method = (r: Row) =>
    r.method_code == null && r.method_name == null
      ? null
      : labelOf({ code: (r.method_code as string) ?? null, name: (r.method_name as string) ?? null }, t, "paymentMethods");
  const category = (r: Row) =>
    r.category_code == null && r.category_name == null
      ? null
      : labelOf({ code: (r.category_code as string) ?? null, name: (r.category_name as string) ?? null }, t, "expenseCategories");
  const f = (name: string) => (r: Row) => r[name];
  const c = (col: string, kind: Kind = "text", get: (r: Row) => unknown = f(col)): Column => ({ col, kind, get });

  return [
    {
      key: "phones",
      columns: [
        c("model"), c("imei"), c("imei2"), c("color"),
        c("condition", "text", (r) => tr("phones.conditions")(r.condition)), c("condition_note"),
        c("source", "text", (r) => tr("stock.sources")(r.source)), c("status", "text", (r) => tr("costs.status")(r.status)),
        c("cost", "money"), c("extra_costs", "money"), c("suggested_price", "money"),
        c("received_at", "date"), c("added_by"),
      ],
    },
    {
      key: "phone_costs",
      columns: [
        c("created_at", "date"), c("model"), c("imei"), c("kind", "text", (r) => tr("extraCost.kinds")(r.kind)),
        c("amount", "money"), c("method", "text", method), c("note"), c("staff"), c("voided_at", "date"), c("void_reason"),
      ],
    },
    {
      key: "accessories",
      columns: [c("name"), c("category"), c("quantity", "number"), c("suggested_price", "money"), c("is_active", "bool")],
    },
    {
      key: "batches",
      columns: [
        c("accessory"), c("category"), c("received_at", "date"), c("quantity_initial", "number"), c("quantity_remaining", "number"),
        c("unit_cost", "money"), c("source", "text", (r) => tr("stock.sources")(r.source)), c("note"), c("added_by"),
      ],
    },
    {
      key: "sales",
      columns: [
        c("receipt_no", "number"), c("sold_at", "date"), c("customer"), c("customer_phone"), c("staff"), c("total", "money"),
        c("status", "text", (r) => tr("receipt.status")(r.status)), c("note"), c("voided_at", "date"), c("void_reason"),
      ],
    },
    {
      key: "sale_items",
      columns: [
        c("receipt_no", "number"), c("sold_at", "date"), c("product"), c("imei"), c("quantity", "number"),
        c("unit_price", "money"), c("cost", "money"), c("tax", "money"), c("warranty_until", "day"),
        c("returned_qty", "number"), c("sale_status", "text", (r) => tr("receipt.status")(r.sale_status)),
      ],
    },
    {
      key: "returns",
      columns: [
        c("created_at", "date"), c("receipt_no", "number"), c("staff"), c("items"), c("return_value", "money"),
        c("debt_cancelled", "money"), c("refund_amount", "money"), c("method", "text", method),
        c("trade_in_returned", "bool"), c("note"), c("voided_at", "date"), c("void_reason"),
      ],
    },
    {
      key: "customers",
      columns: [c("name"), c("phone"), c("debt", "money"), c("credit", "money"), c("note"), c("created_at", "date")],
    },
    {
      key: "debts",
      columns: [
        c("kind", "text", (r) => tr("debts.kinds")(r.kind)), c("debtor"), c("phone"), c("receipt_no", "number"),
        c("amount", "money"), c("remaining", "money"), c("due_date", "day"),
        c("status", "text", (r) => tr("export.debtStatus")(r.status)), c("created_at", "date"), c("note"), c("created_by"),
      ],
    },
    {
      key: "transactions",
      columns: [
        c("created_at", "date"), c("type", "text", (r) => tr("money.types")(r.type)),
        c("direction", "text", (r) => tr("export.direction")(r.direction)), c("amount", "money"),
        c("method", "text", method), c("category", "text", category), c("customer"), c("subject"),
        c("receipt_no", "number"), c("reference_no"), c("note"), c("staff"), c("voided_at", "date"), c("void_reason"),
      ],
    },
    {
      key: "balances",
      columns: [
        c("method", "text", (r) => labelOf({ code: (r.code as string) ?? null, name: (r.name as string) ?? null }, t, "paymentMethods")),
        c("is_enabled", "bool"), c("opening_balance", "money"), c("balance", "money"),
      ],
    },
    {
      key: "reconciliations",
      columns: [
        c("created_at", "date"), c("method", "text", method), c("expected", "money"), c("actual", "money"),
        c("difference", "money"), c("note"), c("staff"),
      ],
    },
    {
      key: "counts",
      columns: [
        c("created_at", "date"), c("staff"), c("product"), c("imei"), c("quantity", "number"), c("loss", "money"),
        c("found_at", "date"), c("note"),
      ],
    },
    {
      key: "cost_edits",
      columns: [c("edited_at", "date"), c("product"), c("imei"), c("old_cost", "money"), c("new_cost", "money"), c("staff")],
    },
    {
      key: "staff",
      columns: [
        c("name"), c("role", "text", (r) => tr("roles")(r.role)), c("can_see_cost", "bool"), c("can_buy_used", "bool"),
        c("is_active", "bool"), c("last_login_at", "date"), c("created_at", "date"),
      ],
    },
  ];
}

function cell(kind: Kind, value: unknown, t: T) {
  if (value == null || value === "") return null;
  switch (kind) {
    case "money":
      return { value: Number(value), type: Number, format: MONEY };
    case "number":
      return { value: Number(value), type: Number };
    case "date":
      return { value: new Date(String(value)), type: Date, format: DATE_TIME };
    case "day":
      return { value: new Date(`${String(value).slice(0, 10)}T00:00:00Z`), type: Date, format: DATE };
    case "bool":
      return { value: value ? t("export.yes") : t("export.no"), type: String };
    default:
      return { value: String(value), type: String };
  }
}

/** يقرأ البيانات ويبني ملف Excel. */
export async function buildExportFile(t: T, locale: Locale): Promise<File> {
  const { data, error } = await supabase().rpc("export_data");
  if (error) throw error;
  const d = data as ExportData;
  const { default: writeXlsxFile } = await import("write-excel-file/browser");

  const defs = sheets(t);
  const header = (col: string) => ({ value: t(`export.cols.${col}`), type: String, fontWeight: "bold" as const });
  const list = defs.map((s) => {
    const rows = (d[s.key] as Row[] | undefined) ?? [];
    return {
      sheet: t(`export.sheets.${s.key}`).slice(0, 31),
      data: [s.columns.map((col) => header(col.col)), ...rows.map((r) => s.columns.map((col) => cell(col.kind ?? "text", col.get(r), t)))],
      columns: s.columns.map((col) => ({ width: col.kind === "date" ? 17 : col.kind === "money" || col.kind === "number" ? 12 : 20 })),
      stickyRowsCount: 1,
      rightToLeft: locale === "ar",
    };
  });

  const blob = await writeXlsxFile(list).toBlob();
  const day = d.exported_at.slice(0, 10);
  return new File([blob], `${d.shop.login_code}-${day}.xlsx`, {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}
