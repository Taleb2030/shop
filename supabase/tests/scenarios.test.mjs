// المرحلة 12 — اختبار القبول: سيناريوهات القسم 9 من المرجع كما كُتبت، بأرقامها، على محل واحد واقعي:
// مالك، وبائع يرى التكلفة ويشتري المستعمل، وبائع لا يرى التكلفة.
// كل سيناريو في transaction تُلغى في نهايته، فلا يؤثر على غيره.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, asUser, actAs, expectError, rows } from './support/db.mjs';
import { isValidImei } from '../../packages/core/src/imei.ts';

const ADMIN = '00000000-0000-0000-0000-0000000a0001';
const U = {
  owner: '00000000-0000-0000-0000-0000000a1001',
  seller: '00000000-0000-0000-0000-0000000a1002', // يرى التكلفة ويشتري المستعمل
  junior: '00000000-0000-0000-0000-0000000a1003', // لا يرى التكلفة
};
const SHOP = '10000000-0000-0000-0000-00000000a001';
const MODEL = '20000000-0000-0000-0000-00000000a001';
const P = {
  p1: '30000000-0000-0000-0000-00000000a001',
  p2: '30000000-0000-0000-0000-00000000a002',
  noCost: '30000000-0000-0000-0000-00000000a003',
  p4: '30000000-0000-0000-0000-00000000a004',
};
const CABLE = '40000000-0000-0000-0000-00000000a001';
const B100 = '60000000-0000-0000-0000-00000000a001';
const B150 = '60000000-0000-0000-0000-00000000a002';
const CASH_START = 50000;

function imei(n) {
  const body = String(35500000000000 + n).padStart(14, '0');
  for (let d = 0; d <= 9; d++) if (isValidImei(body + d)) return body + d;
}

let db;
let M;
let C;
const id = () => crypto.randomUUID();
const one = async (tx, sql, params) => (await rows(tx, sql, params))[0];
const num = (v) => Number(v);

/** كمالك قاعدة البيانات داخل نفس الـ transaction (لتغيير التواريخ أو قراءة ما لا يقرؤه التطبيق). */
async function asSuper(tx, sql, params = []) {
  await tx.exec('reset role');
  const r = (await tx.query(sql, params)).rows;
  await tx.exec('set local role authenticated');
  return r;
}
async function as(tx, user) {
  await tx.exec('reset role');
  await actAs(tx, user);
  await tx.exec('set local role authenticated');
}
/** ينقل بيعة (وكل ما أنشأته) إلى قبل n يوماً. */
async function ageSale(tx, saleId, days) {
  await asSuper(tx, `update public.sales set sold_at = sold_at - make_interval(days => $2) where id = $1`, [saleId, days]);
  await asSuper(tx, `update public.transactions set created_at = created_at - make_interval(days => $2) where sale_id = $1`, [saleId, days]);
  await asSuper(tx, `update public.stock_movements set created_at = created_at - make_interval(days => $2) where sale_id = $1`, [saleId, days]);
  await asSuper(tx, `update public.debts set created_at = created_at - make_interval(days => $2) where sale_id = $1`, [saleId, days]);
}

const SALE = `select public.create_sale($1, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, null) as r`;
async function sell(tx, { items, payments, customer = null, debt = null, tradeIn = null }) {
  const { r } = await one(tx, SALE, [id(), JSON.stringify(items), JSON.stringify(payments),
    customer && JSON.stringify(customer), debt && JSON.stringify(debt), tradeIn && JSON.stringify(tradeIn)]);
  return r.sale_id;
}
const phone = (pid, price) => ({ type: 'phone', phone_id: pid, unit_price: price });
const cables = (quantity, price) => ({ type: 'accessory', accessory_id: CABLE, quantity, unit_price: price });
const pay = (code, amount) => ({ method_id: M[code], amount });
const RETURN = `select public.process_return($1, $2, $3::jsonb, $4, null) as r`;

async function balance(tx, code) {
  const r = await one(tx, `select expected from public.balances() where code = $1`, [code]);
  return num(r.expected);
}
async function profit(tx, daysAgo = 0) {
  const { r } = await one(tx, `select public.profit_report(current_date - $1::int, current_date - $1::int) as r`, [daysAgo]);
  return r.totals;
}

before(async () => {
  db = await createDb();
  await db.exec(`
    insert into auth.users (id) values ('${ADMIN}'), ('${U.owner}'), ('${U.seller}'), ('${U.junior}');
    insert into public.platform_admins (user_id) values ('${ADMIN}');
    insert into public.shops (id, name, login_code, owner_name, owner_phone, trial_ends_at, monthly_price)
    values ('${SHOP}', 'محل النور', 'nour', 'أحمد', '22211111', now() + interval '60 days', 3000);
    insert into public.staff (id, shop_id, display_name, role, can_see_cost, can_buy_used, must_change_password) values
      ('${U.owner}',  '${SHOP}', 'أحمد', 'owner',    false, false, false),
      ('${U.seller}', '${SHOP}', 'علي',  'employee', true,  true,  false),
      ('${U.junior}', '${SHOP}', 'سالم', 'employee', false, false, false);
    insert into public.models (id, shop_id, brand, name, storage) values ('${MODEL}', null, 'Apple', 'iPhone 13', '128GB');
    insert into public.phones (id, shop_id, model_id, imei, source, cost, added_by) values
      ('${P.p1}',     '${SHOP}', '${MODEL}', '${imei(1)}', 'opening', 9000, '${U.owner}'),
      ('${P.p2}',     '${SHOP}', '${MODEL}', '${imei(2)}', 'opening', 9000, '${U.owner}'),
      ('${P.noCost}', '${SHOP}', '${MODEL}', '${imei(3)}', 'opening', null, '${U.owner}'),
      ('${P.p4}',     '${SHOP}', '${MODEL}', '${imei(4)}', 'opening', 9000, '${U.owner}');
    insert into public.accessories (id, shop_id, name, category) values ('${CABLE}', '${SHOP}', 'كابل Type-C', 'كابلات');
    insert into public.accessory_batches (id, shop_id, accessory_id, quantity_initial, quantity_remaining, unit_cost, received_at, added_by) values
      ('${B100}', '${SHOP}', '${CABLE}', 10, 10, 100, now() - interval '30 days', '${U.owner}'),
      ('${B150}', '${SHOP}', '${CABLE}', 20, 20, 150, now() - interval '20 days', '${U.owner}');
    update public.payment_methods set opening_balance = ${CASH_START} where shop_id = '${SHOP}' and code = 'cash';
    update public.shops set started_at = now() - interval '40 days' where id = '${SHOP}';
  `);
  M = Object.fromEntries((await rows(db, `select code, id from public.payment_methods where shop_id = $1`, [SHOP])).map((r) => [r.code, r.id]));
  C = Object.fromEntries((await rows(db, `select code, id from public.expense_categories where shop_id = $1`, [SHOP])).map((r) => [r.code, r.id]));
});

test('1. phone 10,000 = 4,000 cash + 3,000 Bankily + 3,000 debt → cash +4,000, Bankily +3,000, open debt 3,000, full profit on the sale day', async () => {
  await asUser(db, U.seller, async (tx) => {
    const saleId = await sell(tx, { items: [phone(P.p1, 10000)], payments: [pay('cash', 4000), pay('bankily', 3000), pay('debt', 3000)], customer: { name: 'محمد' } });
    await as(tx, U.owner);
    assert.equal(await balance(tx, 'cash'), CASH_START + 4000);
    assert.equal(await balance(tx, 'bankily'), 3000);
    const debt = await one(tx, `select amount, remaining, status from public.debts where sale_id = $1`, [saleId]);
    assert.deepEqual(debt, { amount: 3000, remaining: 3000, status: 'open' });
    assert.equal(num((await profit(tx)).sales_profit), 1000, '10,000 − 9,000, all of it today despite the debt');
  });
});

test('2. same customer owes 3,000 then 1,000, pays 2,000 by Masrvi → oldest becomes 1,000, the second stays 1,000', async () => {
  await asUser(db, U.owner, async (tx) => {
    // ديْنان من بيعتين بالدين: 3,000 (قبل يومين) ثم 1,000
    const first = await sell(tx, { items: [cables(15, 200)], payments: [pay('debt', 3000)], customer: { name: 'عيشة' } });
    await ageSale(tx, first, 2);
    const cid = (await one(tx, `select customer_id from public.sales where id = $1`, [first])).customer_id;
    await sell(tx, { items: [cables(5, 200)], payments: [pay('debt', 1000)], customer: { id: cid } });
    await tx.query(`select public.record_debt_payment($1, $2, 2000, $3, null, null)`, [id(), cid, M.masrvi]);
    const debts = await rows(tx, `select amount, remaining from public.debts where customer_id = $1 order by created_at`, [cid]);
    assert.deepEqual(debts, [{ amount: 3000, remaining: 1000 }, { amount: 1000, remaining: 1000 }]);
    assert.equal(await balance(tx, 'masrvi'), 2000);
  });
});

test('3. returning the scenario-1 phone two days later → phone in stock, debt cancelled, 7,000 refunded by the chosen method, sale «returned»', async () => {
  await asUser(db, U.seller, async (tx) => {
    const saleId = await sell(tx, { items: [phone(P.p1, 10000)], payments: [pay('cash', 4000), pay('bankily', 3000), pay('debt', 3000)], customer: { name: 'محمد' } });
    await ageSale(tx, saleId, 2);
    const [{ item }] = await asSuper(tx, `select id as item from public.sale_items where sale_id = $1`, [saleId]);
    const { r } = await one(tx, RETURN, [id(), saleId, JSON.stringify([{ sale_item_id: item, quantity: 1 }]), M.cash]);
    assert.equal(num(r.refund_amount ?? r.refund), 7000);
    assert.equal((await one(tx, `select status from public.phones_v where id = $1`, [P.p1])).status, 'in_stock');
    assert.equal((await one(tx, `select status from public.sales where id = $1`, [saleId])).status, 'returned');
    assert.deepEqual(await one(tx, `select remaining, status from public.debts where sale_id = $1`, [saleId]), { remaining: 0, status: 'cancelled' });
    await as(tx, U.owner);
    assert.equal(await balance(tx, 'cash'), CASH_START + 4000 - 7000);
  });
});

test('4. 10 cables at 100 and 20 at 150, sell 12 → cost 1,300; return 2 → they go back to the 150 batch', async () => {
  await asUser(db, U.junior, async (tx) => {
    const saleId = await sell(tx, { items: [cables(12, 200)], payments: [pay('cash', 2400)] });
    const [{ item, cost }] = await asSuper(tx, `select id as item, cost from public.sale_items where sale_id = $1`, [saleId]);
    assert.equal(cost, 1300);
    await tx.query(RETURN, [id(), saleId, JSON.stringify([{ sale_item_id: item, quantity: 2 }]), M.cash]);
    const batches = await asSuper(tx, `select unit_cost, quantity_remaining from public.accessory_batches where accessory_id = $1 order by unit_cost`, [CABLE]);
    assert.deepEqual(batches, [{ unit_cost: 100, quantity_remaining: 0 }, { unit_cost: 150, quantity_remaining: 20 }]);
  });
});

test('5. trade-in: old phone worth 5,000 + 6,000 cash for an 11,000 phone costing 9,000 → profit 2,000, old phone in stock at 5,000, cash +6,000 only', async () => {
  await asUser(db, U.seller, async (tx) => {
    await sell(tx, { items: [phone(P.p2, 11000)], payments: [pay('trade_in', 5000), pay('cash', 6000)], tradeIn: { model_id: MODEL, imei: imei(50) } });
    const old = await one(tx, `select cost, status, source from public.phones_v where imei = $1`, [imei(50)]);
    assert.deepEqual(old, { cost: 5000, status: 'in_stock', source: 'trade_in' });
    await as(tx, U.owner);
    assert.equal(num((await profit(tx)).sales_profit), 2000);
    assert.equal(await balance(tx, 'cash'), CASH_START + 6000);
  });
});

test('6. a phone sold without cost stays out of profit and shows in «sales without cost»; completing the cost recomputes the sale day', async () => {
  await asUser(db, U.owner, async (tx) => {
    const saleId = await sell(tx, { items: [phone(P.noCost, 8000)], payments: [pay('cash', 8000)] });
    await ageSale(tx, saleId, 3);
    let t = await profit(tx, 3);
    assert.equal(num(t.sales_profit), 0);
    assert.equal(num(t.no_cost_sales), 8000);
    await tx.query(`select public.edit_cost($1, null, 6000)`, [P.noCost]);
    t = await profit(tx, 3);
    assert.equal(num(t.sales_profit), 2000);
    assert.equal(num(t.no_cost_sales), 0);
    assert.equal(num((await profit(tx, 0)).sales_profit), 0, 'nothing moved to today');
  });
});

test('7. a seller voids their own sale after 10 minutes ✓, after 20 minutes ✗', async () => {
  await asUser(db, U.junior, async (tx) => {
    const a = await sell(tx, { items: [cables(1, 200)], payments: [pay('cash', 200)] });
    const b = await sell(tx, { items: [cables(1, 200)], payments: [pay('cash', 200)] });
    await asSuper(tx, `update public.sales set sold_at = now() - interval '10 minutes' where id = $1`, [a]);
    await asSuper(tx, `update public.sales set sold_at = now() - interval '20 minutes' where id = $1`, [b]);
    await tx.query(`select public.void_sale($1, 'خطأ في الإدخال')`, [a]);
    assert.equal((await one(tx, `select status from public.sales where id = $1`, [a])).status, 'voided');
    assert.match((await expectError(tx, `select public.void_sale($1, 'خطأ')`, [b])).message, /forbidden/);
    // والمالك يلغي أي عملية في أي وقت
    await as(tx, U.owner);
    await tx.query(`select public.void_sale($1, 'خطأ')`, [b]);
  });
});

test('8. a seller without can_see_cost cannot see cost, even through a direct API request', async () => {
  await asUser(db, U.junior, async (tx) => {
    for (const sql of [
      `select cost from public.phones`,
      `select unit_cost from public.accessory_batches`,
      `select cost from public.sale_items`,
      `select cost from public.stock_count_items`,
    ]) {
      assert.match((await expectError(tx, sql)).message, /permission denied/, sql);
    }
    assert.ok((await rows(tx, `select cost from public.phones_v`)).every((r) => r.cost === null));
    assert.ok((await rows(tx, `select unit_cost from public.accessory_batches_v`)).every((r) => r.unit_cost === null));
    for (const sql of [`select public.profit_report(current_date, current_date)`, `select public.missing_costs()`, `select public.export_data()`]) {
      assert.match((await expectError(tx, sql)).message, /forbidden/, sql);
    }
  });
});

test('9. an expired shop: users still log in and see the locked screen; any write is refused', async () => {
  await asUser(db, U.seller, async (tx) => {
    await asSuper(tx, `update public.shops set trial_ends_at = now() - interval '1 day' where id = $1`, [SHOP]);
    const { s } = await one(tx, `select public.my_session() as s`);
    assert.equal(s.shop.locked, true);
    assert.equal(s.shop.status, 'expired');
    assert.match((await expectError(tx, SALE, [id(), JSON.stringify([phone(P.p4, 10000)]), JSON.stringify([pay('cash', 10000)]), null, null, null])).message, /shop_locked/);
    assert.match((await expectError(tx, `insert into public.customers (shop_id, name) values ($1, 'x')`, [SHOP])).message, /row-level security/);
    // القراءة ممكنة (الشاشة المقفلة لا تمس البيانات)
    assert.ok((await rows(tx, `select id from public.phones_v`)).length > 0);
  });
});

test('10. the same IMEI twice in stock → refused', async () => {
  await asUser(db, U.seller, async (tx) => {
    const e = await expectError(tx, `select public.receive_phones($1, 'new', null, 9000, null, 'supplier', null, $2::jsonb)`,
      [MODEL, JSON.stringify([{ imei: imei(4) }])]);
    assert.match(e.message, /imei_in_stock/);
    const e2 = await expectError(tx, `select public.receive_phones($1, 'new', null, 9000, null, 'supplier', null, $2::jsonb)`,
      [MODEL, JSON.stringify([{ imei: imei(60) }, { imei: imei(60) }])]);
    assert.match(e2.message, /duplicate_imei|imei_in_stock/);
  });
});

test('11. an operation recorded offline and sent twice when back online → recorded once', async () => {
  await asUser(db, U.junior, async (tx) => {
    const args = JSON.stringify({ client_id: id(), items: [cables(3, 200)], payments: [pay('cash', 600)], customer: null, debt: null, note: null });
    const at = (await one(tx, `select now() - interval '3 hours' as t`)).t;
    const first = (await one(tx, `select public.submit_offline('sale', $1, $2::jsonb) as r`, [at, args])).r;
    const second = (await one(tx, `select public.submit_offline('sale', $1, $2::jsonb) as r`, [at, args])).r;
    assert.equal(first.duplicate, false);
    assert.equal(second.duplicate, true);
    assert.equal((await one(tx, `select count(*)::int as n from public.sales`)).n, 1);
    const [{ left }] = await asSuper(tx, `select sum(quantity_remaining)::int as left from public.accessory_batches where accessory_id = $1`, [CABLE]);
    assert.equal(left, 27, 'stock taken once');
  });
});

test('12. the Mauri-Alpha panel cannot read any shop amounts', async () => {
  await asUser(db, U.owner, async (tx) => {
    await sell(tx, { items: [phone(P.p4, 12345)], payments: [pay('cash', 2345), pay('debt', 10000)], customer: { name: 'زبون سري' } });
    await tx.exec('reset role');
    await actAs(tx, ADMIN, null);
    await tx.exec('set local role authenticated');
    for (const table of ['sales', 'sale_items', 'transactions', 'debts', 'customers', 'reconciliations', 'cost_edits', 'stock_counts']) {
      assert.equal((await rows(tx, `select id from public.${table}`)).length, 0, table);
    }
    assert.match((await expectError(tx, `select * from public.balances()`)).message, /forbidden/);
    const outputs = [
      (await one(tx, `select public.admin_dashboard() as x`)).x,
      (await one(tx, `select public.admin_shop($1) as x`, [SHOP])).x,
      await rows(tx, `select * from public.admin_shops()`),
    ];
    // كل القيم في الردود: لا مبلغ من البيعة (12,345 و2,345 و10,000) ولا اسم الزبون
    const values = [];
    const walk = (v) => (v && typeof v === 'object' ? Object.values(v).forEach(walk) : values.push(v));
    walk(outputs);
    for (const amount of [12345, 2345, 10000]) assert.ok(!values.some((v) => Number(v) === amount), `amount ${amount}`);
    assert.ok(!values.includes('زبون سري'), 'no customer names');
  });
});

test('13. trade-in then the new phone is returned: old phone still in stock → it goes back + 6,000; old phone already sold → 11,000 in cash and its sale profit stays', async () => {
  await asUser(db, U.seller, async (tx) => {
    const saleId = await sell(tx, { items: [phone(P.p2, 11000)], payments: [pay('trade_in', 5000), pay('cash', 6000)], tradeIn: { model_id: MODEL, imei: imei(70) } });
    const [{ item }] = await asSuper(tx, `select id as item from public.sale_items where sale_id = $1`, [saleId]);
    const { r } = await one(tx, RETURN, [id(), saleId, JSON.stringify([{ sale_item_id: item, quantity: 1 }]), M.cash]);
    assert.equal(num(r.refund_amount ?? r.refund), 6000);
    assert.equal((await one(tx, `select status from public.phones_v where imei = $1`, [imei(70)])).status, 'returned_to_customer');
    await as(tx, U.owner);
    assert.equal(await balance(tx, 'cash'), CASH_START, '+6,000 then −6,000');
  });
  await asUser(db, U.seller, async (tx) => {
    const saleId = await sell(tx, { items: [phone(P.p2, 11000)], payments: [pay('trade_in', 5000), pay('cash', 6000)], tradeIn: { model_id: MODEL, imei: imei(71) } });
    const old = (await one(tx, `select id from public.phones_v where imei = $1`, [imei(71)])).id;
    await sell(tx, { items: [phone(old, 7000)], payments: [pay('cash', 7000)] });
    const [{ item }] = await asSuper(tx, `select id as item from public.sale_items where sale_id = $1`, [saleId]);
    const { r } = await one(tx, RETURN, [id(), saleId, JSON.stringify([{ sale_item_id: item, quantity: 1 }]), M.cash]);
    assert.equal(num(r.refund_amount ?? r.refund), 11000);
    await as(tx, U.owner);
    const t = await profit(tx);
    // بيعة الجديد 2,000 أُرجعت (−2,000)، وبيعة القديم 7,000 − 5,000 = 2,000 تبقى
    assert.equal(num(t.sales_profit) - num(t.returns_profit), 2000);
    assert.equal(await balance(tx, 'cash'), CASH_START + 6000 + 7000 - 11000);
  });
});

test('14. a seller took a 5,000 advance; salary 20,000 → salaries expense 20,000, cash −15,000 only, advance paid', async () => {
  await asUser(db, U.owner, async (tx) => {
    await tx.query(`select public.record_loan($1, 5000, $2, null, $3, null, null)`, [id(), M.cash, U.junior]);
    const before = await balance(tx, 'cash');
    await tx.query(`select public.record_expense($1, $2, $3::jsonb, $4, null)`,
      [id(), C.salaries, JSON.stringify([pay('cash', 15000), pay('loan_offset', 5000)]), U.junior]);
    assert.equal(await balance(tx, 'cash'), before - 15000);
    assert.equal(num((await profit(tx)).expenses), 20000);
    assert.equal(num((await one(tx, `select public.staff_loan_balance($1) as b`, [U.junior])).b), 0);
  });
});

test('15. a 2,000 service costing 1,200 → service profit 800, no extra expense', async () => {
  await asUser(db, U.junior, async (tx) => {
    const { r } = await one(tx, `select public.record_service($1, 2000, $2, null, 'شاشة', 1200, $2) as r`, [id(), M.cash]);
    assert.equal(num(r.profit), 800);
    await as(tx, U.owner);
    const t = await profit(tx);
    assert.equal(num(t.services_in) - num(t.services_cost), 800);
    assert.equal(num(t.expenses), 0);
    assert.equal(num(t.net), 800);
  });
});

test('16. a 1,500 shortage at reconciliation → net profit goes down by 1,500', async () => {
  await asUser(db, U.owner, async (tx) => {
    const before = num((await profit(tx)).net);
    const expected = await balance(tx, 'cash');
    await tx.query(`select public.reconcile($1, $2::jsonb, null)`, [id(), JSON.stringify([{ method_id: M.cash, actual: expected - 1500 }])]);
    assert.equal(num((await profit(tx)).net), before - 1500);
    assert.equal(await balance(tx, 'cash'), expected - 1500);
  });
});

test('17. a product returned a week after its sale → the sale day profit is unchanged; the deduction shows on the return day', async () => {
  await asUser(db, U.owner, async (tx) => {
    const saleId = await sell(tx, { items: [phone(P.p4, 10000)], payments: [pay('cash', 10000)] });
    await ageSale(tx, saleId, 7);
    assert.equal(num((await profit(tx, 7)).sales_profit), 1000);
    const [{ item }] = await asSuper(tx, `select id as item from public.sale_items where sale_id = $1`, [saleId]);
    await tx.query(RETURN, [id(), saleId, JSON.stringify([{ sale_item_id: item, quantity: 1 }]), M.cash]);
    const day7 = await profit(tx, 7);
    assert.equal(num(day7.sales_profit) - num(day7.returns_profit), 1000, 'sale day unchanged');
    const today = await profit(tx, 0);
    assert.equal(num(today.returns_profit), 1000, 'deduction on the return day');
    assert.equal(num(today.gross), -1000);
  });
});
