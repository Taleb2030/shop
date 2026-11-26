-- المرحلة 1 — الأساس: الأنواع (enums) ومخطط الدوال الداخلية.
-- المرجع: docs/phone-shops-build-kit.md القسم 3.

-- مخطط داخلي للدوال المساعدة (can، current_shop_id، ...).
-- لا يُعرض عبر API (Supabase يعرض public فقط)، لكن قواعد RLS تستدعي دواله.
create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to authenticated, service_role;

create type public.shop_status as enum ('trial', 'active', 'expired', 'suspended');
create type public.staff_role as enum ('owner', 'employee');

create type public.phone_condition as enum ('new', 'used');
create type public.phone_source as enum ('supplier', 'customer_purchase', 'trade_in', 'opening');
create type public.phone_status as enum ('in_stock', 'sold', 'lost');

create type public.stock_movement_kind as enum (
  'opening', 'receive', 'sale', 'return', 'count_adjust', 'trade_in', 'customer_purchase', 'void'
);

create type public.sale_status as enum ('completed', 'partially_returned', 'returned', 'voided');

create type public.debt_kind as enum ('sale', 'opening', 'loan');
create type public.debt_status as enum ('open', 'paid', 'cancelled');

-- debt / trade_in / loan_offset ليست مالاً (القسم 2.8 و2.10).
create type public.payment_method_kind as enum ('cash', 'app', 'debt', 'trade_in', 'loan_offset');

create type public.money_direction as enum ('in', 'out');

create type public.transaction_type as enum (
  'sale_payment',
  'debt_payment',
  'expense',
  'stock_purchase',
  'used_phone_purchase',
  'service',
  'service_cost',
  'loan',
  'refund',
  'phone_tax',
  'transfer',
  'owner_withdrawal',
  'owner_deposit',
  'reconciliation'
);
