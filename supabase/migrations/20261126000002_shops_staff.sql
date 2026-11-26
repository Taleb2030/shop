-- المرحلة 1 — المحل والمستخدمون. المرجع: القسم 3.1.

create table public.shops (
  id                    uuid primary key default gen_random_uuid(),
  name                  text not null check (length(btrim(name)) > 0),          -- الاسم العربي للعرض فقط
  login_code            text not null unique check (login_code ~ '^[a-z0-9]+$'), -- لاتيني صغير وأرقام فقط
  owner_name            text not null check (length(btrim(owner_name)) > 0),
  owner_phone           text not null,
  city                  text,
  status                public.shop_status not null default 'trial',
  trial_ends_at         timestamptz not null,
  paid_until            timestamptz,
  monthly_price         integer not null check (monthly_price >= 0),
  suspended_reason      text,
  started_at            timestamptz,                                               -- فارغ = وضع الإعداد
  debt_overdue_days     integer not null default 30 check (debt_overdue_days > 0),
  last_receipt_no       integer not null default 0 check (last_receipt_no >= 0),   -- عدّاد الوصولات
  active_device_id      text,
  active_device_at      timestamptz,
  deletion_requested_at timestamptz,
  created_at            timestamptz not null default now(),

  constraint shops_suspended_reason check (status <> 'suspended' or suspended_reason is not null)
);

comment on column public.shops.status is
  'للعرض. القفل الفعلي يُحسب من التواريخ في app.shop_effective_status() (القسم 11 من المرجع).';

create table public.staff (
  id                   uuid primary key references auth.users (id) on delete cascade,
  shop_id              uuid not null references public.shops (id) on delete cascade,
  display_name         text not null check (length(btrim(display_name)) > 0),
  role                 public.staff_role not null,
  can_see_cost         boolean not null default false,
  can_buy_used         boolean not null default false,
  is_active            boolean not null default true,  -- البائع لا يُحذف بل يُوقف
  must_change_password boolean not null default true,
  last_login_at        timestamptz,
  created_at           timestamptz not null default now(),

  -- لربط المراجع بنفس المحل (مفاتيح أجنبية مركّبة).
  constraint staff_id_shop_key unique (id, shop_id)
);

-- مالك واحد لكل محل.
create unique index staff_one_owner_per_shop on public.staff (shop_id) where role = 'owner';
create index staff_shop_idx on public.staff (shop_id);
