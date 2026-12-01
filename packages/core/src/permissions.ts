/**
 * دالة الصلاحيات المركزية can(staff, action) — نسخة الواجهة.
 * المرجع: docs/phone-shops-build-kit.md القسم 2.2.
 *
 * مطابقة حرفياً لـ app.can() في supabase/migrations/20261126000008_can.sql.
 * اختبار supabase/tests/db.test.mjs يقارن النسختين لكل إجراء. أي تعديل هنا يُعدَّل هناك.
 *
 * can() تجيب فقط عن «هل يحق لهذا الشخص؟». قفل المحل ووضع الإعداد يُفحصان منفصلين.
 */

/** إجراءات يملكها المالك والبائع معاً. */
export const EMPLOYEE_ACTIONS = [
  'sell',
  'record_expense',
  'record_service',
  'record_debt_payment',
  'process_return',
  'view_suggested_price',
  'create_customer',
  'stock_count',
] as const;

/** إجراءات تعتمد على صلاحيات البائع الخاصة. */
export const FLAG_ACTIONS = [
  'view_cost',
  'buy_used',
  // التكلفة إلزامية عند الإدخال، فإدخال البضاعة لمن يرى التكلفة فقط (القسم 11.9)
  'receive_stock',
] as const;

/** إجراءات تعتمد على السياق. */
export const CONTEXT_ACTIONS = ['add_opening_debt', 'void'] as const;

/** إجراءات المالك فقط. */
export const OWNER_ACTIONS = [
  'stock_purchase',
  'record_loan',
  'set_suggested_price',
  'edit_cost',
  'edit_setup_product', // تعديل/حذف منتج في وضع الإعداد — المالك فقط (القسم 11 من المرجع)
  'view_reports',
  'reconcile',
  'owner_money_move',
  'manage_staff',
  'manage_settings',
  'start_shop',
  'export_data',
  'view_audit_lists',
  'mark_found', // هاتف «مفقود» في الجرد وُجد: يعود إلى المخزون وتُلغى خسارته (القسم 11.11)
] as const;

/** بنفس ترتيب app.all_actions() في SQL. */
export const ACTIONS = [
  ...EMPLOYEE_ACTIONS,
  ...FLAG_ACTIONS,
  ...CONTEXT_ACTIONS,
  ...OWNER_ACTIONS,
] as const;

export type Action = (typeof ACTIONS)[number];

/** مدة إلغاء البائع لعملياته (القسم 2.12). */
export const VOID_WINDOW_MINUTES = 15;

export type StaffRole = 'owner' | 'employee';

export interface PermissionSubject {
  id: string;
  role: StaffRole;
  can_see_cost: boolean;
  can_buy_used: boolean;
  is_active: boolean;
}

export interface CanContext {
  /** لـ add_opening_debt: هل ضغط المالك «ابدأ العمل»؟ إن لم يُعطَ يُعامَل كأنه بدأ (الأضيق). */
  shopStarted?: boolean;
  /** لـ void: من سجّل العملية. */
  createdBy?: string;
  /** لـ void: متى سُجّلت العملية. */
  createdAt?: string | Date;
  /** للاختبار فقط. */
  now?: Date;
}

const ACTION_SET: ReadonlySet<string> = new Set(ACTIONS);
const EMPLOYEE_SET: ReadonlySet<string> = new Set(EMPLOYEE_ACTIONS);

export function isAction(value: string): value is Action {
  return ACTION_SET.has(value);
}

export function can(
  staff: PermissionSubject | null | undefined,
  action: Action,
  ctx: CanContext = {},
): boolean {
  if (!isAction(action)) {
    throw new Error(`unknown_action: ${String(action)}`);
  }
  if (!staff || !staff.is_active) return false;
  if (staff.role === 'owner') return true;

  if (EMPLOYEE_SET.has(action)) return true;

  switch (action) {
    case 'view_cost':
      return staff.can_see_cost;
    case 'buy_used':
      return staff.can_buy_used;
    case 'receive_stock':
      return staff.can_see_cost;
    case 'add_opening_debt':
      return ctx.shopStarted === false;
    case 'void': {
      if (ctx.createdBy !== staff.id || ctx.createdAt == null) return false;
      const createdAt = new Date(ctx.createdAt).getTime();
      if (Number.isNaN(createdAt)) return false;
      const now = (ctx.now ?? new Date()).getTime();
      return now - createdAt <= VOID_WINDOW_MINUTES * 60_000;
    }
    default:
      return false;
  }
}
