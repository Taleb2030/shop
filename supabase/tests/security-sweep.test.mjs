// المرحلة 12 — فحوص شاملة للحماية: كل الدوال وكل الجداول، لا عيّنة منها، فلا تفلت دالة أُضيفت لاحقاً.
// السيناريوهات 8 (التكلفة)، 9 (المحل المنتهي)، 12 (لوحة Mauri-Alpha)، وعزل المحلات وRLS (القسم 5).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, asUser, actAs, rows } from './support/db.mjs';
import { isValidImei } from '../../packages/core/src/imei.ts';

const ADMIN = '00000000-0000-0000-0000-0000000b0001';
const U = {
  owner: '00000000-0000-0000-0000-0000000b1001',
  junior: '00000000-0000-0000-0000-0000000b1002', // بائع لا يرى التكلفة
  otherOwner: '00000000-0000-0000-0000-0000000b2001',
};
const SHOP = '10000000-0000-0000-0000-00000000b001';
const OTHER = '10000000-0000-0000-0000-00000000b002';
const MODEL = '20000000-0000-0000-0000-00000000b001';
const PHONES = ['30000000-0000-0000-0000-00000000b001', '30000000-0000-0000-0000-00000000b002', '30000000-0000-0000-0000-00000000b003'];
const CABLE = '40000000-0000-0000-0000-00000000b001';
const SECRET_NAME = 'زبونة سرية';
// مبالغ مميزة: لا تظهر صدفة في أي رد
const PRICE = 13579;
const COST = 9871;

function imei(n) {
  const body = String(35600000000000 + n).padStart(14, '0');
  for (let d = 0; d <= 9; d++) if (isValidImei(body + d)) return body + d;
}

let db;
let M;
let C;
const id = () => crypto.randomUUID();
const one = async (tx, sql, params) => (await rows(tx, sql, params))[0];
const ids = {};

/** كل القيم في شجرة JSON، مع مفاتيحها. */
function leaves(v, key = '', out = []) {
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) leaves(x, Array.isArray(v) ? key : k, out);
  else out.push([key, v]);
  return out;
}

/** الدوال في public التي يستطيع authenticated تشغيلها، مع أنواع معاملاتها وأسمائها. */
async function functions(tx) {
  return rows(tx, `
    select p.proname as name, p.provolatile as vol,
           coalesce(array(select format_type(t, null) from unnest(p.proargtypes) t), '{}') as types,
           coalesce(p.proargnames, '{}') as names, p.proretset as setof
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prokind = 'f'
       and has_function_privilege('authenticated', p.oid, 'execute')
     order by p.proname`);
}

/** معاملات معقولة حسب اسمها، لتعيد الدالة بيانات حقيقية. */
function argFor(fn, name) {
  if (fn === 'submit_offline') {
    if (name === 'p_kind') return 'expense';
    if (name === 'p_args') return JSON.stringify({ client_id: id(), category_id: C.rent, payments: [{ method_id: M.cash, amount: 100 }] });
  }
  const map = {
    p_sale_id: ids.sale, p_customer_id: ids.customer, p_staff_id: U.junior, p_shop_id: SHOP, p_phone_id: PHONES[0],
    p_transaction_id: ids.expense, p_return_id: ids.ret, p_phone_cost_id: ids.phoneCost,
    p_from: new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10), p_to: new Date(Date.now() + 86400000).toISOString().slice(0, 10), p_kind: 'returns', p_limit: 100, p_login_code: 'swp', p_reason: 'فحص',
  };
  if (name in map) return map[name];
  return null;
}

async function callAll(tx, fns, filter) {
  const results = [];
  for (const f of fns.filter(filter)) {
    const params = f.types.map((t, i) => argFor(f.name, f.names[i]));
    const sql = `select ${f.setof ? '*' : `public.${f.name}(${f.types.map((t, i) => `$${i + 1}::${t}`).join(', ')}) as r`}${f.setof ? ` from public.${f.name}(${f.types.map((t, i) => `$${i + 1}::${t}`).join(', ')})` : ''}`;
    await tx.exec('savepoint s');
    try {
      const out = (await tx.query(sql, params)).rows;
      await tx.exec('release savepoint s');
      results.push({ name: f.name, ok: true, out });
    } catch (err) {
      await tx.exec('rollback to savepoint s');
      results.push({ name: f.name, ok: false, error: err.message });
    }
  }
  return results;
}

/** الجداول والـ views في public، مع الأعمدة التي يقرؤها authenticated. */
async function readable(tx) {
  return rows(tx, `
    select c.relname as name, c.relkind as kind,
           array(select a.attname from pg_attribute a
                  where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
                    and has_column_privilege('authenticated', c.oid, a.attnum, 'select')) as cols
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'v')
     order by c.relname`);
}

before(async () => {
  db = await createDb();
  await db.exec(`
    insert into auth.users (id) values ('${ADMIN}'), ('${U.owner}'), ('${U.junior}'), ('${U.otherOwner}');
    insert into public.platform_admins (user_id) values ('${ADMIN}');
    insert into public.shops (id, name, login_code, owner_name, owner_phone, trial_ends_at, monthly_price) values
      ('${SHOP}', 'محل الفحص', 'swp', 'أحمد', '22211111', now() + interval '60 days', 3000),
      ('${OTHER}', 'محل آخر', 'oth', 'سيدي', '22233333', now() + interval '60 days', 3000);
    insert into public.staff (id, shop_id, display_name, role, can_see_cost, can_buy_used, must_change_password) values
      ('${U.owner}', '${SHOP}', 'أحمد', 'owner', false, false, false),
      ('${U.junior}', '${SHOP}', 'سالم', 'employee', false, false, false),
      ('${U.otherOwner}', '${OTHER}', 'سيدي', 'owner', false, false, false);
    insert into public.models (id, shop_id, brand, name, storage) values ('${MODEL}', null, 'Apple', 'iPhone 13', '128GB');
    insert into public.phones (id, shop_id, model_id, imei, source, cost, added_by) values
      ('${PHONES[0]}', '${SHOP}', '${MODEL}', '${imei(1)}', 'opening', ${COST}, '${U.owner}'),
      ('${PHONES[1]}', '${SHOP}', '${MODEL}', '${imei(2)}', 'opening', ${COST}, '${U.owner}'),
      ('${PHONES[2]}', '${SHOP}', '${MODEL}', '${imei(3)}', 'opening', ${COST}, '${U.owner}');
    insert into public.accessories (id, shop_id, name, category) values ('${CABLE}', '${SHOP}', 'كابل', 'كابلات');
    insert into public.accessory_batches (shop_id, accessory_id, quantity_initial, quantity_remaining, unit_cost, received_at, added_by)
    values ('${SHOP}', '${CABLE}', 50, 50, 77, now() - interval '30 days', '${U.owner}');
    update public.payment_methods set opening_balance = 40000 where shop_id = '${SHOP}' and code = 'cash';
    update public.shops set started_at = now() - interval '40 days' where id in ('${SHOP}', '${OTHER}');
  `);
  M = Object.fromEntries((await rows(db, `select code, id from public.payment_methods where shop_id = $1`, [SHOP])).map((r) => [r.code, r.id]));
  C = Object.fromEntries((await rows(db, `select code, id from public.expense_categories where shop_id = $1`, [SHOP])).map((r) => [r.code, r.id]));

  // محل مليء بالبيانات من كل المراحل (يبقى، لأن الفحوص تقرؤه)
  await db.transaction(async (tx) => {
    await tx.query(`update public.staff set active_device_id = 'test-device-0000000001'`);
    await actAs(tx, U.owner);
    await tx.exec('set local role authenticated');
    const r = (await one(tx, `select public.create_sale($1, $2::jsonb, $3::jsonb, $4::jsonb, null, null, null) as r`,
      [id(), JSON.stringify([{ type: 'phone', phone_id: PHONES[0], unit_price: PRICE }, { type: 'accessory', accessory_id: CABLE, quantity: 2, unit_price: 300 }]),
        JSON.stringify([{ method_id: M.cash, amount: 4179 }, { method_id: M.debt, amount: 10000 }]), JSON.stringify({ name: SECRET_NAME })])).r;
    ids.sale = r.sale_id;
    ids.customer = (await one(tx, `select customer_id from public.sales where id = $1`, [r.sale_id])).customer_id;
    await tx.query(`select public.record_debt_payment($1, $2, 1000, $3, null, null)`, [id(), ids.customer, M.cash]);
    const item = (await one(tx, `select id from public.sale_items where sale_id = $1 and accessory_id is not null`, [r.sale_id])).id;
    ids.ret = (await one(tx, `select public.process_return($1, $2, $3::jsonb, $4, null) as r`, [id(), r.sale_id, JSON.stringify([{ sale_item_id: item, quantity: 1 }]), M.cash])).r.return_id;
    ids.expense = (await one(tx, `select public.record_expense($1, $2, $3::jsonb, null, null) as r`, [id(), C.rent, JSON.stringify([{ method_id: M.cash, amount: 700 }])])).r.transaction_id;
    await tx.query(`select public.record_service($1, 2000, $2, null, null, 1200, $2)`, [id(), M.cash]);
    await tx.query(`select public.record_loan($1, 300, $2, null, $3, null, null)`, [id(), M.cash, U.junior]);
    await tx.query(`select public.add_phone_costs($1, $2::uuid[], 'repair', 450, $3, null)`, [id(), [PHONES[1]], M.cash]);
    ids.phoneCost = (await one(tx, `select id from public.phone_costs limit 1`)).id;
    const sheet = (await one(tx, `select public.stock_count_sheet() as s`)).s;
    await tx.query(`select public.stock_count($1, $2::text[], $3::uuid[], $4::jsonb, null)`,
      [id(), [imei(2)], sheet.phones.map((p) => p.id), JSON.stringify(sheet.accessories.map((a) => ({ accessory_id: a.id, expected: a.expected, counted: a.expected - 1 })))]);
    await tx.query(`select public.reconcile($1, $2::jsonb, null)`, [id(), JSON.stringify([{ method_id: M.cash, actual: 100 }])]);
    await tx.query(`select public.edit_cost($1, null, $2)`, [PHONES[1], COST + 1]);
  });
});

test('the fixture has every kind of record the sweeps need', () => {
  for (const k of ['sale', 'customer', 'ret', 'expense', 'phoneCost']) assert.ok(ids[k], k);
});

test('RLS is on for every table; direct writes only where intended; anon has no table access', async () => {
  const tables = await rows(db, `
    select c.relname as name, c.relrowsecurity as rls
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'`);
  assert.ok(tables.length >= 27);
  assert.deepEqual(tables.filter((t) => !t.rls).map((t) => t.name), []);

  const writes = await rows(db, `
    select distinct c.relname as name
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'v')
       and (has_table_privilege('authenticated', c.oid, 'insert') or has_table_privilege('authenticated', c.oid, 'update')
            or has_table_privilege('authenticated', c.oid, 'delete')
            or exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attnum > 0
                        and (has_column_privilege('authenticated', c.oid, a.attnum, 'insert')
                             or has_column_privilege('authenticated', c.oid, a.attnum, 'update'))))
     order by 1`);
  assert.deepEqual(writes.map((w) => w.name), ['customers', 'expense_categories', 'models', 'payment_methods']);
  assert.equal(
    (await one(db, `select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace
                     where n.nspname = 'public' and c.relkind in ('r','v') and has_table_privilege('anon', c.oid, 'select')`)).n,
    0,
  );
});

test('scenario 9 sweep: in an expired shop every write function of every phase is refused', async () => {
  await asUser(db, U.owner, async (tx) => {
    await tx.exec('reset role');
    await tx.query(`update public.shops set trial_ends_at = now() - interval '1 day', paid_until = null where id = $1`, [SHOP]);
    await tx.exec('set local role authenticated');
    const fns = await functions(tx);
    // الكتابة = الدوال غير الثابتة. المستثنى: الدخول والجهاز واللغة (تفضيل شخصي)، ودوال اللوحة (لها حمايتها).
    const allowed = new Set(['claim_device', 'release_device', 'set_my_locale']);
    const writes = fns.filter((f) => f.vol === 'v' && !allowed.has(f.name) && !f.name.startsWith('admin_'));
    assert.ok(writes.length >= 40, `found ${writes.length} write functions`);
    const results = await callAll(tx, writes, () => true);
    const notLocked = results.filter((r) => r.ok || !/shop_locked/.test(r.error));
    assert.deepEqual(notLocked.map((r) => `${r.name}: ${r.ok ? 'succeeded' : r.error}`), []);
  });
});

test('scenario 8 sweep: a seller without can_see_cost finds no cost, loss or profit in any table, view or function', async () => {
  await asUser(db, U.junior, async (tx) => {
    const bad = [];
    for (const t of await readable(tx)) {
      if (!t.cols.length) continue;
      const data = (await tx.query(`select ${t.cols.map((c) => `"${c}"`).join(', ')} from public."${t.name}"`)).rows;
      for (const [k, v] of leaves(data)) if (/cost|profit|loss/.test(k) && v !== null && Number(v) !== 0) bad.push(`${t.name}.${k}=${v}`);
    }
    const fns = await functions(tx);
    for (const r of await callAll(tx, fns, (f) => f.vol !== 'v' && !f.name.startsWith('admin_'))) {
      if (!r.ok) continue;
      for (const [k, v] of leaves(r.out)) if (/cost|profit|loss/.test(k) && v !== null && typeof v !== 'boolean' && Number(v) !== 0) bad.push(`${r.name}().${k}=${v}`);
      for (const [, v] of leaves(r.out)) if (Number(v) === COST || Number(v) === COST + 1) bad.push(`${r.name}() leaks the cost ${v}`);
    }
    assert.deepEqual(bad, []);
  });
});

test('scenario 12 sweep: the Mauri-Alpha panel reads no shop amount and no customer name, directly or through any function', async () => {
  await asUser(db, ADMIN, async (tx) => {
    const platform = new Set(['shops', 'models', 'platform_admins', 'platform_settings', 'subscription_payments', 'admin_audit_log']);
    const leaks = [];
    for (const t of await readable(tx)) {
      if (!t.cols.length || platform.has(t.name)) continue;
      const n = (await tx.query(`select count(*)::int as n from (select ${t.cols.map((c) => `"${c}"`).join(', ')} from public."${t.name}") x`)).rows[0].n;
      if (n > 0) leaks.push(`${t.name}: ${n} rows`);
    }
    const fns = await functions(tx);
    for (const r of await callAll(tx, fns, (f) => f.vol !== 'v')) {
      if (!r.ok) continue;
      for (const [k, v] of leaves(r.out)) {
        if ([PRICE, 4179, 10000, COST, 700, 2000, 1200].includes(Number(v)) && !/monthly_price|price/.test(k)) leaks.push(`${r.name}().${k}=${v}`);
        if (v === SECRET_NAME) leaks.push(`${r.name}() leaks a customer name`);
      }
    }
    assert.deepEqual(leaks, []);
  }, { claimDevices: false });
});

test('tenant isolation: another shop\'s owner sees nothing of this shop in any table, view or function', async () => {
  await asUser(db, U.otherOwner, async (tx) => {
    const leaks = [];
    for (const t of await readable(tx)) {
      if (!t.cols.length || !t.cols.includes('shop_id')) continue;
      const n = (await tx.query(`select count(*)::int as n from public."${t.name}" where shop_id = $1`, [SHOP])).rows[0].n;
      if (n > 0) leaks.push(`${t.name}: ${n} rows`);
    }
    const fns = await functions(tx);
    for (const r of await callAll(tx, fns, (f) => f.vol !== 'v' && !f.name.startsWith('admin_'))) {
      if (!r.ok) continue;
      for (const [, v] of leaves(r.out)) {
        if (v === SECRET_NAME || v === ids.sale || v === ids.customer || v === imei(1) || Number(v) === PRICE) leaks.push(`${r.name}() → ${v}`);
      }
    }
    assert.deepEqual(leaks, []);
  });
});

test('control: the same scans do find cost, profit and names for the owner (the sweeps are not empty)', async () => {
  await asUser(db, U.owner, async (tx) => {
    const fns = await functions(tx);
    const results = await callAll(tx, fns, (f) => f.vol !== 'v' && !f.name.startsWith('admin_'));
    const okNames = results.filter((r) => r.ok).map((r) => r.name);
    assert.ok(okNames.length >= 15, `read functions answered: ${okNames.length}`);
    const found = { cost: false, profit: false, name: false };
    for (const r of results.filter((x) => x.ok)) {
      for (const [k, v] of leaves(r.out)) {
        if (Number(v) === COST + 1) found.cost = true;
        if (/profit/.test(k) && Number(v) > 0) found.profit = true;
        if (v === SECRET_NAME) found.name = true;
      }
    }
    assert.deepEqual(found, { cost: true, profit: true, name: true });
    const writes = fns.filter((f) => f.vol === 'v').length;
    assert.ok(writes >= 40, `write functions: ${writes}`);
  });
});
