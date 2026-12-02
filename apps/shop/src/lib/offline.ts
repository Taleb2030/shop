"use client";

import { useEffect, useState } from "react";
import { idbAll, idbDelete, idbGet, idbPut } from "./idb";
import { isNetworkError, isOffline } from "./network";
import { readCachedSession } from "./session";
import { supabase } from "./supabase";

// العمل عند انقطاع الإنترنت (القسم 2.18، 11.14).
//
// 1) آخر نسخة من البيانات: كل قراءة ناجحة تُحفظ في الجهاز، وعند انقطاع الإنترنت تُستعمل آخر نسخة.
// 2) العمليات المسموحة بلا إنترنت (البيع بلا مبادلة، والمصروف، والخدمة، وسداد الدين) تُحفظ في الجهاز،
//    وتُرسل عند عودة الاتصال عبر public.submit_offline بوقت حدوثها. كل عملية تحمل client_id، فلا تُسجَّل
//    مرتين ولو أُرسلت مرتين (السيناريو 11). المرفوضة تبقى بسببها حتى يحذفها صاحبها (11.14).

function scope(): string | null {
  const s = readCachedSession();
  return s ? `${s.shop.id}:${s.staff.id}` : null;
}

/** قراءة من الخادم، أو آخر نسخة محفوظة إن انقطع الإنترنت. */
export async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const sc = scope();
  try {
    const value = await load();
    if (sc) idbPut("cache", value, `${sc}:${key}`).catch(() => {});
    return value;
  } catch (err) {
    if (sc && isNetworkError(err)) {
      const saved = await idbGet<T>("cache", `${sc}:${key}`).catch(() => undefined);
      if (saved !== undefined) return saved;
    }
    throw err;
  }
}

/** آخر نسخة محفوظة فقط (بلا طلب). */
export async function cachedOnly<T>(key: string): Promise<T | undefined> {
  const sc = scope();
  if (!sc) return undefined;
  return idbGet<T>("cache", `${sc}:${key}`).catch(() => undefined);
}

// ------------------------------------------------------------------
// العمليات التي لم تُرسل
// ------------------------------------------------------------------

export type OfflineKind = "sale" | "expense" | "service" | "debt_payment";

export interface OutboxOp {
  id: string; // = client_id
  kind: OfflineKind;
  args: Record<string, unknown>;
  occurred_at: string;
  shop_id: string;
  staff_id: string;
  status: "pending" | "failed";
  error?: string;
  /** للعرض في القائمة */
  summary: { amount: number; label?: string };
}

export interface SyncedSale {
  sale_id: string;
  amount: number;
  occurred_at: string;
}

const EVENT = "skolka:outbox";
const SYNCED_KEY = "skolka-synced-sales";
const notify = () => window.dispatchEvent(new Event(EVENT));

/** أخطاء لا تعني رفض العملية نفسها: الجلسة أو الجهاز. تبقى العملية في الانتظار. */
const TRANSIENT = /not_authenticated|device_replaced|password_change_required|jwt|token/i;

export async function enqueue(kind: OfflineKind, args: Record<string, unknown>, summary: OutboxOp["summary"]) {
  const s = readCachedSession();
  if (!s) throw new Error("not_authenticated");
  const op: OutboxOp = {
    id: String(args.client_id),
    kind,
    args,
    occurred_at: new Date().toISOString(),
    shop_id: s.shop.id,
    staff_id: s.staff.id,
    status: "pending",
    summary,
  };
  await idbPut("outbox", op);
  notify();
}

/** عمليات المستخدم الحالي في هذا الجهاز، الأقدم أولاً. */
export async function listOutbox(): Promise<OutboxOp[]> {
  const s = readCachedSession();
  if (!s) return [];
  const all = await idbAll<OutboxOp>("outbox").catch(() => [] as OutboxOp[]);
  return all
    .filter((o) => o.shop_id === s.shop.id && o.staff_id === s.staff.id)
    .sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
}

export async function removeOutboxOp(id: string) {
  await idbDelete("outbox", id);
  notify();
}

export function readSyncedSales(): SyncedSale[] {
  try {
    return JSON.parse(localStorage.getItem(SYNCED_KEY) ?? "[]") as SyncedSale[];
  } catch {
    return [];
  }
}

function rememberSynced(sale: SyncedSale) {
  try {
    localStorage.setItem(SYNCED_KEY, JSON.stringify([sale, ...readSyncedSales()].slice(0, 20)));
  } catch {
    // لا شيء
  }
}

let syncing = false;

/** يرسل العمليات المنتظرة، الأقدم أولاً. يتوقف عند أول خطأ شبكة. */
export async function syncOutbox(): Promise<void> {
  if (syncing || isOffline()) return;
  syncing = true;
  try {
    for (const op of (await listOutbox()).filter((o) => o.status === "pending")) {
      const { data, error } = await supabase().rpc("submit_offline", {
        p_kind: op.kind,
        p_occurred_at: op.occurred_at,
        p_args: op.args,
      });
      if (error) {
        if (isNetworkError(error) || TRANSIENT.test(error.message ?? "")) break;
        await idbPut("outbox", { ...op, status: "failed", error: error.message } satisfies OutboxOp);
        continue;
      }
      await idbDelete("outbox", op.id);
      const r = data as { sale_id?: string };
      if (op.kind === "sale" && r?.sale_id) rememberSynced({ sale_id: r.sale_id, amount: op.summary.amount, occurred_at: op.occurred_at });
    }
  } catch {
    // يُعاد لاحقاً
  } finally {
    syncing = false;
    notify();
  }
}

/**
 * يرسل العملية الآن، أو يحفظها في الجهاز إن لم يكن هناك إنترنت. معاملات p_* هي معاملات الدالة الأصلية.
 * إن ضاع الرد بعد وصول الطلب، فالإرسال الثاني بنفس client_id لا يكرر العملية.
 */
export async function runOrQueue<T>(
  rpcName: string,
  rpcArgs: Record<string, unknown>,
  kind: OfflineKind,
  summary: OutboxOp["summary"],
): Promise<{ queued: true } | { queued: false; data: T }> {
  const args = Object.fromEntries(Object.entries(rpcArgs).map(([k, v]) => [k.replace(/^p_/, ""), v]));
  if (isOffline()) {
    await enqueue(kind, args, summary);
    return { queued: true };
  }
  const { data, error } = await supabase().rpc(rpcName, rpcArgs);
  if (error) {
    if (isNetworkError(error)) {
      await enqueue(kind, args, summary);
      return { queued: true };
    }
    throw error;
  }
  return { queued: false, data: data as T };
}

/** الهواتف والقطع المحجوزة في بيعات لم تُرسل بعد: لا تُعرض للبيع مرة ثانية. */
export function reservedStock(ops: OutboxOp[]) {
  const phones = new Set<string>();
  const accessories = new Map<string, number>();
  for (const op of ops) {
    if (op.kind !== "sale") continue;
    for (const item of (op.args.items as { type: string; phone_id?: string; accessory_id?: string; quantity?: number }[]) ?? []) {
      if (item.type === "phone" && item.phone_id) phones.add(item.phone_id);
      if (item.type === "accessory" && item.accessory_id)
        accessories.set(item.accessory_id, (accessories.get(item.accessory_id) ?? 0) + Number(item.quantity ?? 0));
    }
  }
  return { phones, accessories };
}

export function useOutbox(): OutboxOp[] {
  const [ops, setOps] = useState<OutboxOp[]>([]);
  useEffect(() => {
    let cancelled = false;
    const load = () => listOutbox().then((list) => !cancelled && setOps(list));
    load();
    window.addEventListener(EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(EVENT, load);
    };
  }, []);
  return ops;
}
