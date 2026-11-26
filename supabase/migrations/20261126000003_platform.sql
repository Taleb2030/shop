-- المرحلة 1 — جداول المنصة (Mauri-Alpha). المرجع: القسم 3.5.

create table public.platform_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- صف واحد فقط. القيم تُضبط من إعدادات اللوحة (المرحلة 10).
create table public.platform_settings (
  id                    boolean primary key default true check (id),
  default_monthly_price integer check (default_monthly_price >= 0),
  default_trial_days    integer check (default_trial_days >= 0),
  support_phone         text,
  updated_at            timestamptz not null default now()
);
insert into public.platform_settings (id) values (true);

-- shop_id بلا مفتاح أجنبي عمداً: الدفعات تبقى بعد الحذف النهائي للمحل لحساب إيراد Mauri-Alpha
-- (قرار صاحب المشروع، القسم 11). دوال اللوحة تتحقق من وجود المحل عند التسجيل.
create table public.subscription_payments (
  id          uuid primary key default gen_random_uuid(),
  shop_id     uuid not null,
  amount      integer not null check (amount > 0),
  method      text not null,
  months      integer not null check (months > 0),
  paid_at     timestamptz not null default now(),
  note        text,
  recorded_by uuid not null references auth.users (id)
);
create index subscription_payments_shop_idx on public.subscription_payments (shop_id, paid_at);
create index subscription_payments_paid_at_idx on public.subscription_payments (paid_at);

-- سجل عمليات اللوحة: من، ماذا، متى، على أي محل (القسم 2.17).
-- shop_id بلا مفتاح أجنبي عمداً: السجل يبقى بعد حذف المحل.
create table public.admin_audit_log (
  id         uuid primary key default gen_random_uuid(),
  admin_id   uuid references auth.users (id) on delete set null,
  action     text not null,
  shop_id    uuid,
  details    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index admin_audit_log_created_idx on public.admin_audit_log (created_at desc);
create index admin_audit_log_shop_idx on public.admin_audit_log (shop_id, created_at desc);
