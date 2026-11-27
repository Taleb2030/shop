/**
 * رموز القوائم الافتراضية التي تُنشأ مع كل محل.
 * مطابقة لـ app.create_shop_defaults() في supabase/migrations/20261126000011_shop_defaults.sql.
 * الأسماء المعروضة في ملفات الترجمة تحت paymentMethods.<code> وexpenseCategories.<code>.
 */

export const DEFAULT_PAYMENT_METHODS = [
  { code: 'cash', kind: 'cash', isSystem: false },
  { code: 'bankily', kind: 'app', isSystem: false },
  { code: 'masrvi', kind: 'app', isSystem: false },
  { code: 'sedad', kind: 'app', isSystem: false },
  { code: 'debt', kind: 'debt', isSystem: true },
  { code: 'trade_in', kind: 'trade_in', isSystem: true },
  { code: 'loan_offset', kind: 'loan_offset', isSystem: true },
  { code: 'customer_credit', kind: 'customer_credit', isSystem: true }, // رصيد الزبون (القسم 11.7)
] as const;

export const DEFAULT_EXPENSE_CATEGORIES = [
  'rent',
  'electricity',
  'lunch',
  'salaries',
  'phone_credit',
  'transport',
  'other',
] as const;

export type PaymentMethodKind = 'cash' | 'app' | 'debt' | 'trade_in' | 'loan_offset' | 'customer_credit';

/** الطرق المالية فقط لها رصيد وتدخل في المطابقة (القسم 2.8). */
export function isMoneyKind(kind: PaymentMethodKind): boolean {
  return kind === 'cash' || kind === 'app';
}
