-- المرحلة 1 — القوائم الافتراضية عند إنشاء محل، وحماية طرق النظام. المرجع: القسم 3.4.
--
-- العناصر الافتراضية تُحفظ بـ code (مفتاح ترجمة) وname فارغ، فتظهر بلغة كل مستخدم.
-- (قرار صاحب المشروع، القسم 11 من المرجع.) نفس الرموز في packages/core/src/defaults.ts.

create function app.create_shop_defaults() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.payment_methods (shop_id, code, kind, is_system, sort_order) values
    (new.id, 'cash',        'cash',        false, 1),  -- نقداً
    (new.id, 'bankily',     'app',         false, 2),  -- بنكيلي
    (new.id, 'masrvi',      'app',         false, 3),  -- مصرفي
    (new.id, 'sedad',       'app',         false, 4),  -- سداد
    (new.id, 'debt',        'debt',        true,  5),  -- دين
    (new.id, 'trade_in',    'trade_in',    true,  6),  -- هاتف مقابل
    (new.id, 'loan_offset', 'loan_offset', true,  7);  -- خصم من السلفة (في مصروفات البائعين فقط)

  insert into public.expense_categories (shop_id, code, sort_order) values
    (new.id, 'rent',         1),  -- إيجار
    (new.id, 'electricity',  2),  -- كهرباء
    (new.id, 'lunch',        3),  -- غداء
    (new.id, 'salaries',     4),  -- رواتب
    (new.id, 'phone_credit', 5),  -- رصيد هاتف
    (new.id, 'transport',    6),  -- نقل
    (new.id, 'other',        7);  -- أخرى

  return new;
end;
$$;

create trigger shops_create_defaults
  after insert on public.shops
  for each row execute function app.create_shop_defaults();

-- حماية طرق الدفع:
-- - طرق النظام (دين، هاتف مقابل، خصم من السلفة) لا تُحذف.
-- - النوع والرمز وكونها طريقة نظام لا تتغير.
-- - رصيد البداية يُقفل بعد «ابدأ العمل»؛ التصحيح عبر المطابقة (القسم 2.3).
-- - المالك يستطيع إعادة تسمية العناصر الافتراضية: الاسم في name يغلب الترجمة (القسم 11).
create function app.protect_payment_methods() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    -- مسموح فقط ضمن الحذف النهائي للمحل نفسه (cascade، والمحل قد حُذف فعلاً).
    if old.is_system and exists (select 1 from public.shops s where s.id = old.shop_id) then
      raise exception 'system_payment_method_cannot_be_deleted' using errcode = 'P0001';
    end if;
    return old;
  end if;

  if new.shop_id <> old.shop_id or new.kind <> old.kind or new.is_system <> old.is_system
     or new.code is distinct from old.code then
    raise exception 'payment_method_identity_is_immutable' using errcode = 'P0001';
  end if;

  if new.opening_balance <> old.opening_balance and app.shop_is_started(old.shop_id) then
    raise exception 'opening_balance_locked' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

create trigger payment_methods_protect
  before update or delete on public.payment_methods
  for each row execute function app.protect_payment_methods();

create function app.protect_expense_categories() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.shop_id <> old.shop_id or new.code is distinct from old.code then
    raise exception 'expense_category_identity_is_immutable' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger expense_categories_protect
  before update on public.expense_categories
  for each row execute function app.protect_expense_categories();

revoke all on function
  app.create_shop_defaults(),
  app.protect_payment_methods(),
  app.protect_expense_categories()
from public;
