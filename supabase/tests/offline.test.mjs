// اختبارات المرحلة 11: إرسال العمليات المسجلة بلا إنترنت (القسم 2.18، 11.14، والسيناريو 11).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, asUser, expectError, rows } from './support/db.mjs';
import { isValidImei } from '../../packages/core/src/imei.ts';

const U = {
  owner: '00000000-0000-0000-0000-00000000f001',
  emp: '00000000-0000-0000-0000-00000000f002',
};
const SHOP = '10000000-0000-0000-0000-0000000000f1';
const MODEL = '20000000-0000-0000-0000-0000000000f1';
const P1 = '30000000-0000-0000-0000-0000000000f1';
const P2 = '30000000-0000-0000-0000-0000000000f2';
const CUST = '50000000-0000-0000-0000-0000000000f1';

function imei(n) {
  const body = String(35300000000000 + n).padStart(14, '0');
  for (let d = 0; d <= 9; d++) if (isValidImei(body + d)) return body + d;
}

let db;
let M;
let C;
const id = () => crypto.randomUUID();
const one = async (tx, sql, params) => (await rows(tx, sql, params))[0];
const SUBMIT = `select public.submit_offline($1, $2::timestamptz, $3::jsonb) as r`;
const hoursAgo = async (tx, h) => (await one(tx, `select now() - make_interval(hours => $1) as t`, [h])).t;

before(async () => {
  db = await createDb();
  await db.exec(`
    insert into auth.users (id) values ('${U.owner}'), ('${U.emp}');
    insert into public.shops (id, name, login_code, owner_name, owner_phone, trial_ends_at, monthly_price)
    values ('${SHOP}', 'محل', 'off', 'أحمد', '22211111', now() + interval '60 days', 3000);
    insert into public.staff (id, shop_id, display_name, role, must_change_password) values
      ('${U.owner}', '${SHOP}', 'أحمد', 'owner', false), ('${U.emp}', '${SHOP}', 'علي', 'employee', false);
    insert into public.models (id, shop_id, brand, name, storage) values ('${MODEL}', null, 'Apple', 'iPhone 13', '128GB');
    insert into public.phones (id, shop_id, model_id, imei, source, cost, added_by) values
      ('${P1}', '${SHOP}', '${MODEL}', '${imei(1)}', 'opening', 9000, '${U.owner}'),
      ('${P2}', '${SHOP}', '${MODEL}', '${imei(2)}', 'opening', 9000, '${U.owner}');
    insert into public.customers (id, shop_id, name) values ('${CUST}', '${SHOP}', 'سالم');
    insert into public.debts (shop_id, kind, customer_id, amount, remaining, created_by, created_at)
    values ('${SHOP}', 'opening', '${CUST}', 3000, 3000, '${U.owner}', now() - interval '30 days');
    update public.payment_methods set opening_balance = 20000 where shop_id = '${SHOP}' and code = 'cash';
    update public.shops set started_at = now() - interval '40 days' where id = '${SHOP}';
  `);
  M = Object.fromEntries((await rows(db, `select code, id from public.payment_methods where shop_id = $1`, [SHOP])).map((r) => [r.code, r.id]));
  C = Object.fromEntries((await rows(db, `select code, id from public.expense_categories where shop_id = $1`, [SHOP])).map((r) => [r.code, r.id]));
});

const saleArgs = (clientId, extra = {}) => ({
  client_id: clientId,
  items: [{ type: 'phone', phone_id: P1, unit_price: 10000 }],
  payments: [{ method_id: M.cash, amount: 7000 }, { method_id: M.debt, amount: 3000 }],
  customer: { name: 'زبون جديد' },
  debt: { due_date: null, note: null },
  note: null,
  ...extra,
});

test('an offline sale keeps the time it happened (profit on that day), and arrival time is kept apart', async () => {
  await asUser(db, U.emp, async (tx) => {
    const at = await hoursAgo(tx, 5);
    const { r } = await one(tx, SUBMIT, ['sale', at, JSON.stringify(saleArgs(id()))]);
    assert.equal(r.duplicate, false);
    assert.equal(new Date(r.occurred_at).getTime(), new Date(at).getTime());
    const s = await one(tx, `select sold_at, received_at, receipt_no from public.sales where id = $1`, [r.sale_id]);
    assert.equal(new Date(s.sold_at).getTime(), new Date(at).getTime());
    assert.ok(s.received_at && new Date(s.received_at) > new Date(at));
    assert.equal(s.receipt_no, 1, 'the receipt number is given on arrival');

    await tx.exec('reset role');
    const late = await rows(tx, `
      select 'tx' as k, created_at from public.transactions where sale_id = $1
      union all select 'mv', created_at from public.stock_movements where sale_id = $1
      union all select 'debt', created_at from public.debts where sale_id = $1`, [r.sale_id]);
    assert.ok(late.length >= 3);
    for (const row of late) assert.equal(new Date(row.created_at).getTime(), new Date(at).getTime(), row.k);
  });
});

test('scenario 11: sent twice after the connection returns → recorded once', async () => {
  await asUser(db, U.emp, async (tx) => {
    const at = await hoursAgo(tx, 2);
    const args = JSON.stringify(saleArgs(id()));
    const first = (await one(tx, SUBMIT, ['sale', at, args])).r;
    const second = (await one(tx, SUBMIT, ['sale', at, args])).r;
    assert.equal(first.duplicate, false);
    assert.equal(second.duplicate, true);
    assert.equal((await one(tx, `select count(*)::int as n from public.sales`)).n, 1);
  });
});

test('time older than 72 hours, in the future, or missing → arrival time', async () => {
  await asUser(db, U.emp, async (tx) => {
    for (const at of [await hoursAgo(tx, 73), await hoursAgo(tx, -1), null]) {
      const { r } = await one(tx, SUBMIT, ['service', at, JSON.stringify({ client_id: id(), amount: 500, method_id: M.cash, note: 'x' })]);
      assert.equal(r.occurred_at, undefined, String(at));
      const t = await one(tx, `select created_at = now() as is_now, received_at from public.transactions where id = $1`, [r.transaction_id]);
      assert.deepEqual(t, { is_now: true, received_at: null });
    }
  });
});

test('expense, service (with its cost) and debt payment are backdated too', async () => {
  await asUser(db, U.owner, async (tx) => {
    const at = await hoursAgo(tx, 10);
    await one(tx, SUBMIT, ['expense', at, JSON.stringify({ client_id: id(), category_id: C.rent, payments: [{ method_id: M.cash, amount: 700 }], staff_subject: null, note: null })]);
    await one(tx, SUBMIT, ['service', at, JSON.stringify({ client_id: id(), amount: 2000, method_id: M.cash, reference_no: null, note: 'شاشة', cost: 1200, cost_method_id: M.cash })]);
    await one(tx, SUBMIT, ['debt_payment', at, JSON.stringify({ client_id: id(), customer_id: CUST, amount: 1000, method_id: M.cash, reference_no: null, note: null })]);
    const list = await rows(tx, `select type, created_at = $1::timestamptz as backdated from public.transactions order by type`, [at]);
    assert.deepEqual(list.map((x) => [x.type, x.backdated]), [['debt_payment', true], ['expense', true], ['service', true], ['service_cost', true]]);
    assert.equal((await one(tx, `select remaining from public.debts where customer_id = $1`, [CUST])).remaining, 2000);
    // ربح ذلك اليوم: خدمة 800 − مصروف 700
    const day = (await one(tx, `select ($1::timestamptz)::date as d`, [at])).d;
    const { p } = await one(tx, `select public.profit_report($1::date, $1::date) as p`, [day]);
    assert.equal(Number(p.totals.net), 100);
  });
});

test('the seller\'s 15-minute void window counts from arrival, not from when it happened offline', async () => {
  await asUser(db, U.emp, async (tx) => {
    const at = await hoursAgo(tx, 5);
    const { r } = await one(tx, SUBMIT, ['sale', at, JSON.stringify(saleArgs(id()))]);
    await tx.query(`select public.void_sale($1, 'خطأ')`, [r.sale_id]);
    assert.equal((await one(tx, `select status from public.sales where id = $1`, [r.sale_id])).status, 'voided');

    const exp = (await one(tx, SUBMIT, ['expense', at, JSON.stringify({ client_id: id(), category_id: C.rent, payments: [{ method_id: M.cash, amount: 300 }], staff_subject: null, note: null })])).r;
    await tx.query(`select public.void_transaction($1, 'خطأ')`, [exp.transaction_id]);
    assert.ok((await one(tx, `select voided_at from public.transactions where id = $1`, [exp.transaction_id])).voided_at);
  });
  // بعد 20 دقيقة من الوصول: مرفوض
  await asUser(db, U.emp, async (tx) => {
    const { r } = await one(tx, SUBMIT, ['sale', await hoursAgo(tx, 1), JSON.stringify(saleArgs(id(), { items: [{ type: 'phone', phone_id: P2, unit_price: 10000 }] }))]);
    await tx.exec('reset role');
    await tx.query(`update public.sales set received_at = now() - interval '20 minutes' where id = $1`, [r.sale_id]);
    await tx.exec('set local role authenticated');
    assert.match((await expectError(tx, `select public.void_sale($1, 'خطأ')`, [r.sale_id])).message, /forbidden/);
  });
});

test('not allowed offline: trade-in sales, unknown kinds; the normal checks still apply', async () => {
  await asUser(db, U.emp, async (tx) => {
    const at = await hoursAgo(tx, 1);
    assert.match((await expectError(tx, SUBMIT, ['sale', at, JSON.stringify(saleArgs(id(), { trade_in: { model_id: MODEL, imei: imei(9) } }))])).message, /offline_not_allowed/);
    assert.match((await expectError(tx, SUBMIT, ['return', at, JSON.stringify({ client_id: id() })])).message, /invalid_request/);
    assert.match((await expectError(tx, SUBMIT, ['sale', at, JSON.stringify({ items: [] })])).message, /invalid_request/);
    // هاتف بيع من جهاز آخر أثناء الانقطاع → يُرفض عند الإرسال بسببه
    await one(tx, SUBMIT, ['sale', at, JSON.stringify(saleArgs(id()))]);
    assert.match((await expectError(tx, SUBMIT, ['sale', at, JSON.stringify(saleArgs(id()))])).message, /phone_not_in_stock/);
  });
});

test('review fix: an offline operation is never dated before «Start working»', async () => {
  await asUser(db, U.emp, async (tx) => {
    await tx.exec('reset role');
    await tx.query(`update public.shops set started_at = now() - interval '2 hours' where id = $1`, [SHOP]);
    await tx.exec('set local role authenticated');
    const { r } = await one(tx, SUBMIT, ['sale', await hoursAgo(tx, 5), JSON.stringify(saleArgs(id()))]);
    const { ok } = await one(tx, `select s.sold_at = sh.started_at as ok from public.sales s, public.shops sh where s.id = $1 and sh.id = $2`, [r.sale_id, SHOP]);
    assert.equal(ok, true);
  });
});
