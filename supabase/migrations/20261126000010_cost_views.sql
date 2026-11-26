-- المرحلة 1 — إخفاء أعمدة التكلفة. المرجع: القسم 5 (RLS يحمي الصفوف لا الأعمدة).
--
-- أعمدة التكلفة غير ممنوحة لـ authenticated على الجداول (الملف السابق)، فلا يستطيع البائع
-- قراءتها ولا التصفية بها حتى بطلب API مباشر (السيناريو 8).
-- هذه الـ views هي طريقة القراءة الوحيدة: تُرجع التكلفة فقط إن كان can(view_cost)،
-- وإلا null. تعمل بصلاحيات مالكها، لذلك تُصفّى بمحل المستخدم صراحةً.

create view public.phones_v with (security_barrier = true) as
select
  p.id, p.shop_id, p.model_id, p.imei, p.imei2, p.color, p.condition, p.condition_note, p.source,
  case when perm.see_cost then p.cost end as cost,
  p.suggested_price, p.status, p.received_at, p.added_by, p.created_at
from public.phones p
cross join lateral (select app.can(auth.uid(), 'view_cost') as see_cost) perm
where p.shop_id = app.current_shop_id();

create view public.accessory_batches_v with (security_barrier = true) as
select
  b.id, b.shop_id, b.accessory_id, b.quantity_initial, b.quantity_remaining,
  case when perm.see_cost then b.unit_cost end as unit_cost,
  b.received_at, b.note, b.added_by
from public.accessory_batches b
cross join lateral (select app.can(auth.uid(), 'view_cost') as see_cost) perm
where b.shop_id = app.current_shop_id();

create view public.sale_items_v with (security_barrier = true) as
select
  i.id, i.shop_id, i.sale_id, i.phone_id, i.accessory_id, i.quantity, i.unit_price,
  case when perm.see_cost then i.cost end as cost,
  i.tax, i.warranty_until, i.returned_qty
from public.sale_items i
cross join lateral (select app.can(auth.uid(), 'view_cost') as see_cost) perm
where i.shop_id = app.current_shop_id();

create view public.sale_item_batches_v with (security_barrier = true) as
select
  sb.id, sb.shop_id, sb.sale_item_id, sb.batch_id, sb.quantity,
  case when perm.see_cost then sb.unit_cost end as unit_cost
from public.sale_item_batches sb
cross join lateral (select app.can(auth.uid(), 'view_cost') as see_cost) perm
where sb.shop_id = app.current_shop_id();

revoke all on public.phones_v, public.accessory_batches_v, public.sale_items_v, public.sale_item_batches_v
  from public, anon, authenticated;
grant select on public.phones_v, public.accessory_batches_v, public.sale_items_v, public.sale_item_batches_v
  to authenticated;
