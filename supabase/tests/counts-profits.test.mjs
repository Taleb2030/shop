// اختبارات المرحلة 8: الجرد، والأرباح، وتعديل التكلفة، والسجلات.
// تغطي سيناريوهات القسم 9: 1، 5، 6، 15، 16، 17 (أرقام الربح)، والقسم 2.15 و11.11.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, asUser, expectError, rows } from './support/db.mjs';
import { isValidImei } from '../../packages/core/src/imei.ts';

const U = {
  owner: '00000000-0000-0000-0000-00000000a001',
  emp: '00000000-0000-0000-0000-00000000a002', // can_buy_used، بلا رؤية التكلفة
};
const SHOP = '10000000-0000-0000-0000-00000000000a';
const MODEL = '20000000-0000-0000-0000-000000000001';
const P = {
  p1: '30000000-0000-0000-0000-000000000001', // تكلفة 9000
  p2: '30000000-0000-0000-0000-000000000002', // تكلفة 9000
  p3: '30000000-0000-0000-0000-000000000003', // بلا تكلفة
  p4: '30000000-0000-0000-0000-000000000004', // تكلفة 9000
};
const CABLE = '40000000-0000-0000-0000-000000000001';
const CHARGER = '40000000-0000-0000-0000-000000000002';
const B = {
  cable100: '60000000-0000-0000-0000-000000000001',
  cable150: '60000000-0000-0000-0000-000000000002',
  charger: '60000000-0000-0000-0000-000000000003',
};

function imei(n) {
  const body = String(35000000000000 + n).padStart(14, '0');
  for (let d = 0; d <= 9; d++) if (isValidImei(body + d)) return body + d;
}

let db;
let M; // طرق الدفع
let C; // تصنيفات المصروفات
const id = () => crypto.randomUUID();

const SALE = `select public.create_sale($1, $2::jsonb, $3::jsonb, $4::jsonb, null, $5::jsonb, null) as r`;
async function sell(tx, { items, payments, customer = null, tradeIn = null }) {
  const [{ r }] = await rows(tx, SALE, [id(), JSON.stringify(items), JSON.stringify(payments),
    customer && JSON.stringify(customer), tradeIn && JSON.stringify(tradeIn)]);
  return r.sale_id;
}
const phone = (pid, price, extra = {}) => ({ type: 'phone', phone_id: pid, unit_price: price, ...extra });
const cable = (quantity, price) => ({ type: 'accessory', accessory_id: CABLE, quantity, unit_price: price });
const pay = (code, amount) => ({ method_id: M[code], amount });

/** تقرير الأرباح من (اليوم − from) إلى (اليوم − to) أيام. */
async function report(tx, from = 0, to = 0) {
  const [{ r }] = await rows(tx, `select public.profit_report(current_date - $1::int, current_date - $2::int) as r`, [from, to]);
  return r;
}
const num = (v) => Number(v);

/** استعلامات كمالك قاعدة البيانات داخل نفس الـ transaction (لتغيير التواريخ في الاختبار). */
async function asSuper(tx, sql, params = []) {
  await tx.exec('reset role');
  await tx.query(sql, params);
  await tx.exec('set local role authenticated');
}

async function sheet(tx) {
  const [{ r }] = await rows(tx, `select public.stock_count_sheet() as r`);
  return r;
}
const COUNT = `select public.stock_count($1, $2::text[], $3::uuid[], $4::jsonb, $5) as r`;

before(async () => {
  db = await createDb();
  await db.exec(`
    insert into auth.users (id) values ('${U.owner}'), ('${U.emp}');
    insert into public.shops (id, name, login_code, owner_name, owner_phone, trial_ends_at, monthly_price, started_at)
    values ('${SHOP}', 'محل النور', 'nour', 'أحمد', '22211111', now() + interval '60 days', 3000, null);
    insert into public.staff (id, shop_id, display_name, role, can_buy_used, must_change_password) values
      ('${U.owner}', '${SHOP}', 'أحمد', 'owner',    false, false),
      ('${U.emp}',   '${SHOP}', 'علي',  'employee', true,  false);
    insert into public.models (id, shop_id, brand, name, storage) values ('${MODEL}', null, 'Apple', 'iPhone 13', '128GB');
    insert into public.phones (id, shop_id, model_id, imei, source, cost, added_by) values
      ('${P.p1}', '${SHOP}', '${MODEL}', '${imei(1)}', 'opening', 9000, '${U.owner}'),
      ('${P.p2}', '${SHOP}', '${MODEL}', '${imei(2)}', 'opening', 9000, '${U.owner}'),
      ('${P.p3}', '${SHOP}', '${MODEL}', '${imei(3)}', 'opening', null, '${U.owner}'),
      ('${P.p4}', '${SHOP}', '${MODEL}', '${imei(4)}', 'opening', 9000, '${U.owner}');
    insert into public.accessories (id, shop_id, name, category) values
      ('${CABLE}', '${SHOP}', 'كابل Type-C', 'كابلات'),
      ('${CHARGER}', '${SHOP}', 'شاحن', 'شواحن');
    insert into public.accessory_batches (id, shop_id, accessory_id, quantity_initial, quantity_remaining, unit_cost, received_at, added_by) values
      ('${B.cable100}', '${SHOP}', '${CABLE}', 10, 10, 100, '2026-01-01', '${U.owner}'),
      ('${B.cable150}', '${SHOP}', '${CABLE}', 20, 20, 150, '2026-02-01', '${U.owner}'),
      ('${B.charger}',  '${SHOP}', '${CHARGER}', 5, 5, 300, '2026-01-01', '${U.owner}');
    update public.payment_methods set opening_balance = 50000 where shop_id = '${SHOP}' and code = 'cash';
    update public.shops set started_at = now() - interval '40 days' where id = '${SHOP}';
  `);
  M = Object.fromEntries((await rows(db, `select code, id from public.payment_methods where shop_id = $1`, [SHOP])).map((r) => [r.code, r.id]));
  C = Object.fromEntries((await rows(db, `select code, id from public.expense_categories where shop_id = $1`, [SHOP])).map((r) => [r.code, r.id]));
});

// ------------------------------------------------------------------
// الأرباح
// ------------------------------------------------------------------

test('scenario 1: profit counts in full on the sale day, even with a debt', async () => {
  await asUser(db, U.emp, async (tx) => {
    await sell(tx, { items: [phone(P.p1, 10000)], payments: [pay('cash', 4000), pay('bankily', 3000), pay('debt', 3000)],
      customer: { name: 'سالم' } });
    await expectError(tx, `select public.profit_report(current_date, current_date)`).then((e) => assert.match(e.message, /forbidden/));
  });
  await asUser(db, U.owner, async (tx) => {
    await sell(tx, { items: [phone(P.p1, 10000)], payments: [pay('cash', 4000), pay('bankily', 3000), pay('debt', 3000)],
      customer: { name: 'سالم' } });
    const r = await report(tx);
    assert.equal(num(r.totals.sales_profit), 1000);
    assert.equal(num(r.totals.gross), 1000);
    assert.equal(num(r.totals.net), 1000);
    assert.equal(r.granularity, 'day');
  });
});

test('scenario 5: trade-in → profit 2,000, the old phone enters stock at 5,000; tax paid by the shop lowers profit', async () => {
  await asUser(db, U.owner, async (tx) => {
    await sell(tx, { items: [phone(P.p2, 11000)], payments: [pay('trade_in', 5000), pay('cash', 6000)],
      tradeIn: { model_id: MODEL, imei: imei(50) } });
    assert.equal(num((await report(tx)).totals.sales_profit), 2000);
    await sell(tx, { items: [phone(P.p4, 10000, { tax: 500, tax_method_id: M.cash })], payments: [pay('cash', 10000)] });
    assert.equal(num((await report(tx)).totals.sales_profit), 2000 + 500, '10,000 − 9,000 − 500 tax');
  });
});

test('scenario 6: a phone sold without cost stays out of profit, then completing the cost puts it on the sale day', async () => {
  await asUser(db, U.owner, async (tx) => {
    const saleId = await sell(tx, { items: [phone(P.p3, 11000)], payments: [pay('cash', 11000)] });
    await asSuper(tx, `update public.sales set sold_at = now() - interval '3 days' where id = $1`, [saleId]);

    let r = await report(tx, 3, 3);
    assert.equal(num(r.totals.sales_profit), 0);
    assert.equal(num(r.totals.no_cost_sales), 11000);
    assert.equal(num(r.totals.no_cost_items), 1);
    assert.equal(r.missing_cost_count, 1);
    const [{ m }] = await rows(tx, `select public.missing_costs() as m`);
    assert.deepEqual(m.phones.map((p) => [p.id, p.status]), [[P.p3, 'sold']]);

    await tx.query(`select public.edit_cost($1, null, 8000)`, [P.p3]);
    r = await report(tx, 3, 3);
    assert.equal(num(r.totals.sales_profit), 3000, 'profit recomputed on the original sale day');
    assert.equal(num(r.totals.no_cost_sales), 0);
    assert.equal(r.missing_cost_count, 0);
    assert.equal(num((await report(tx)).totals.sales_profit), 0, 'nothing moves to today');

    const [{ l }] = await rows(tx, `select public.audit_list('cost_edits') as l`);
    assert.deepEqual(l.map((e) => [e.kind, e.old_cost, e.new_cost, e.staff_name]), [['phone', null, 8000, 'أحمد']]);
  });
});

test('edit cost of a sold phone: the difference corrects the sale day; return and stock follow', async () => {
  await asUser(db, U.owner, async (tx) => {
    const saleId = await sell(tx, { items: [phone(P.p1, 10000, { tax: 500, tax_method_id: M.cash })], payments: [pay('cash', 10000)] });
    const [{ id: itemId }] = await rows(tx, `select id from public.sale_items where sale_id = $1`, [saleId]);
    await tx.query(`select public.process_return($1, $2, $3::jsonb, $4, null)`, [id(), saleId, JSON.stringify([{ sale_item_id: itemId, quantity: 1 }]), M.cash]);
    assert.equal((await rows(tx, `select cost from public.phones_v where id = $1`, [P.p1]))[0].cost, 9500, 'tax added to cost (11.7)');

    await tx.query(`select public.edit_cost($1, null, 9300)`, [P.p1]);
    assert.equal((await rows(tx, `select cost from public.phones_v where id = $1`, [P.p1]))[0].cost, 9300);
    const r = await report(tx);
    // البيع: 10,000 − 8,800 − 500 = 700؛ الإرجاع: 10,000 − 8,800 − 500 = 700 → الصافي 0
    assert.equal(num(r.totals.sales_profit), 700);
    assert.equal(num(r.totals.returns_profit), 700);
    assert.equal(num(r.totals.gross), 0);
    assert.match((await expectError(tx, `select public.edit_cost($1, null, 9300)`, [P.p1])).message, /no_change/);
  });
  await asUser(db, U.emp, async (tx) => {
    assert.match((await expectError(tx, `select public.edit_cost($1, null, 1)`, [P.p2])).message, /forbidden/);
  });
});

test('edit cost of an accessory batch recomputes the sale lines that drew from it (scenario 4 numbers)', async () => {
  await asUser(db, U.owner, async (tx) => {
    const saleId = await sell(tx, { items: [cable(12, 250)], payments: [pay('cash', 3000)] });
    assert.equal((await rows(tx, `select cost from public.sale_items_v where sale_id = $1`, [saleId]))[0].cost, 1300);
    const [{ id: itemId }] = await rows(tx, `select id from public.sale_items where sale_id = $1`, [saleId]);
    await tx.query(`select public.process_return($1, $2, $3::jsonb, $4, null)`, [id(), saleId, JSON.stringify([{ sale_item_id: itemId, quantity: 2 }]), M.cash]);

    await tx.query(`select public.edit_cost(null, $1, 120)`, [B.cable100]);
    assert.equal((await rows(tx, `select cost from public.sale_items_v where sale_id = $1`, [saleId]))[0].cost, 10 * 120 + 2 * 150);
    assert.equal((await rows(tx, `select cost from public.sale_return_items_v`))[0].cost, 300, 'the 2 returned came from the 150 batch');
    const r = await report(tx);
    assert.equal(num(r.totals.sales_profit), 3000 - 1500);
    assert.equal(num(r.totals.returns_profit), 500 - 300);
  });
});

test('scenario 15 & 16: service profit 800; expenses and a 1,500 shortage lower net; owner moves and loans do not', async () => {
  await asUser(db, U.owner, async (tx) => {
    await tx.query(`select public.record_service($1, 2000, $2, null, null, 1200, $2)`, [id(), M.cash]);
    await tx.query(`select public.record_expense($1, $2, $3::jsonb, null, null)`, [id(), C.rent, JSON.stringify([{ method_id: M.cash, amount: 700 }])]);
    await tx.query(`select public.owner_money_move($1, 'withdrawal', 5000, $2, null, null)`, [id(), M.cash]);
    await tx.query(`select public.record_loan($1, 3000, $2, null, $3, null, null)`, [id(), M.cash, U.emp]);
    await tx.query(`select public.record_stock_purchase($1, 4000, $2, null, null)`, [id(), M.cash]);
    const [{ b }] = await rows(tx, `select expected as b from public.balances() where code = 'cash'`);
    await tx.query(`select public.reconcile($1, $2::jsonb, null)`, [id(), JSON.stringify([{ method_id: M.cash, actual: b - 1500 }])]);

    const r = await report(tx);
    assert.equal(num(r.totals.gross), 800);
    assert.equal(num(r.totals.expenses), 700);
    assert.equal(num(r.totals.recon_short), 1500);
    assert.equal(num(r.totals.net), 800 - 700 - 1500);
    assert.deepEqual(r.expenses_by_category.map((e) => [e.code, num(e.amount)]), [['rent', 700]]);
  });
});

test('scenario 17: a return a week later leaves the sale day alone and shows on the return day', async () => {
  await asUser(db, U.owner, async (tx) => {
    const saleId = await sell(tx, { items: [phone(P.p1, 10000)], payments: [pay('cash', 10000)] });
    await asSuper(tx, `update public.sales set sold_at = now() - interval '7 days' where id = $1`, [saleId]);
    const [{ id: itemId }] = await rows(tx, `select id from public.sale_items where sale_id = $1`, [saleId]);
    await tx.query(`select public.process_return($1, $2, $3::jsonb, $4, null)`, [id(), saleId, JSON.stringify([{ sale_item_id: itemId, quantity: 1 }]), M.cash]);

    assert.equal(num((await report(tx, 7, 7)).totals.gross), 1000);
    assert.equal(num((await report(tx)).totals.gross), -1000);
    const week = await report(tx, 7, 0);
    assert.equal(num(week.totals.gross), 0);
    assert.equal(week.series.length, 8);
    assert.equal(num(week.series[0].net), 1000);
    assert.equal(num(week.series[7].net), -1000);
    assert.equal((await report(tx, 120, 0)).granularity, 'month');
  });
});

// ------------------------------------------------------------------
// الجرد
// ------------------------------------------------------------------

test('count: a phone not scanned becomes lost at its cost; accessory shortage from the oldest batch; surplus changes nothing', async () => {
  await asUser(db, U.emp, async (tx) => {
    const s = await sheet(tx);
    assert.equal(s.phones.length, 4);
    assert.deepEqual(s.accessories.map((a) => [a.name, a.expected]), [['شاحن', 5], ['كابل Type-C', 30]], 'by category');
    assert.equal(s.phones[0].cost, undefined, 'no cost in the sheet');

    const counts = [{ accessory_id: CABLE, expected: 30, counted: 25 }, { accessory_id: CHARGER, expected: 5, counted: 7 }];
    const scanned = [imei(1), imei(2), imei(3), imei(77)]; // p4 ناقص، و77 زيادة
    const [{ r }] = await rows(tx, COUNT, [id(), scanned, s.phones.map((p) => p.id), JSON.stringify(counts), 'جرد الشهر']);
    assert.equal(r.phones_missing, 1);
    assert.equal(r.accessories_short, 5);
    assert.deepEqual(r.extra_imeis, [imei(77)]);
    assert.deepEqual(r.accessory_extras.map((e) => [e.name, e.quantity]), [['شاحن', 2]]);
    assert.equal(r.loss, null, 'the seller does not see the loss value');

    assert.equal((await rows(tx, `select status from public.phones where id = $1`, [P.p4]))[0].status, 'lost');
    const batches = await rows(tx, `select id, quantity_remaining from public.accessory_batches where accessory_id in ($1, $2) order by id`, [CABLE, CHARGER]);
    assert.deepEqual(batches.map((b) => b.quantity_remaining), [5, 20, 5], 'oldest batch first; surplus untouched');
  });
  await asUser(db, U.owner, async (tx) => {
    const s = await sheet(tx);
    const [{ r }] = await rows(tx, COUNT, [id(), [imei(1), imei(2), imei(3)], s.phones.map((p) => p.id),
      JSON.stringify([{ accessory_id: CABLE, expected: 30, counted: 25 }, { accessory_id: CHARGER, expected: 5, counted: 5 }]), null]);
    assert.equal(r.loss, 9000 + 500);
    const rep = await report(tx);
    assert.equal(num(rep.totals.losses), 9500);
    assert.equal(num(rep.totals.net), -9500);

    const [{ l }] = await rows(tx, `select public.audit_list('counts') as l`);
    assert.equal(l[0].loss, 9500);
    const lostItem = l[0].items.find((i) => i.kind === 'phone');
    assert.equal(lostItem.imei, imei(4));

    // «وُجد»: يعود إلى المخزون وتُلغى خسارته (11.11)
    await tx.query(`select public.mark_phone_found($1)`, [lostItem.id]);
    assert.equal((await rows(tx, `select status from public.phones where id = $1`, [P.p4]))[0].status, 'in_stock');
    assert.equal(num((await report(tx)).totals.losses), 500);
    assert.match((await expectError(tx, `select public.mark_phone_found($1)`, [lostItem.id])).message, /not_found/);
  });
});

test('count is full for its scope, refuses a stale sheet, and the owner sets the scope', async () => {
  await asUser(db, U.emp, async (tx) => {
    const s = await sheet(tx);
    const ids = s.phones.map((p) => p.id);
    const all = [imei(1), imei(2), imei(3), imei(4)];
    let e = await expectError(tx, COUNT, [id(), all, ids, JSON.stringify([{ accessory_id: CABLE, expected: 30, counted: 30 }]), null]);
    assert.match(e.message, /count_incomplete/);
    e = await expectError(tx, COUNT, [id(), all, ids.slice(1), JSON.stringify([]), null]);
    assert.match(e.message, /stock_changed/);
    e = await expectError(tx, COUNT, [id(), all, ids, JSON.stringify([{ accessory_id: CABLE, expected: 29, counted: 30 }, { accessory_id: CHARGER, expected: 5, counted: 5 }]), null]);
    assert.match(e.message, /stock_changed/);
    e = await expectError(tx, `select public.set_count_scope(false, array['شواحن'])`);
    assert.match(e.message, /forbidden/);

    const client = id();
    const args = [client, all, ids, JSON.stringify([{ accessory_id: CABLE, expected: 30, counted: 30 }, { accessory_id: CHARGER, expected: 5, counted: 5 }]), null];
    const [{ r }] = await rows(tx, COUNT, args);
    assert.equal(r.phones_missing + r.accessories_short, 0);
    assert.equal((await rows(tx, COUNT, args))[0].r.duplicate, true);
  });
  await asUser(db, U.owner, async (tx) => {
    await tx.query(`select public.set_count_scope(false, array['شواحن'])`);
    const s = await sheet(tx);
    assert.equal(s.phones.length, 0);
    assert.deepEqual(s.accessories.map((a) => a.name), ['كابل Type-C']);
    const [{ r }] = await rows(tx, COUNT, [id(), [], [], JSON.stringify([{ accessory_id: CABLE, expected: 30, counted: 28 }]), null]);
    assert.equal(r.accessories_short, 2);
    assert.equal((await rows(tx, `select count(*)::int as n from public.phones where status = 'in_stock'`))[0].n, 4, 'phones not in scope are untouched');
  });
});

// ------------------------------------------------------------------
// السجلات
// ------------------------------------------------------------------

test('audit lists: returns, voids (once per operation), cost edits, counts — owner only', async () => {
  await asUser(db, U.owner, async (tx) => {
    const saleId = await sell(tx, { items: [phone(P.p1, 10000)], payments: [pay('cash', 10000)] });
    const [{ id: itemId }] = await rows(tx, `select id from public.sale_items where sale_id = $1`, [saleId]);
    await tx.query(`select public.process_return($1, $2, $3::jsonb, $4, null)`, [id(), saleId, JSON.stringify([{ sale_item_id: itemId, quantity: 1 }]), M.cash]);
    const s2 = await sell(tx, { items: [phone(P.p2, 10000)], payments: [pay('cash', 6000), pay('bankily', 4000)] });
    await tx.query(`select public.void_sale($1, 'خطأ')`, [s2]);
    const [{ r: exp }] = await rows(tx, `select public.record_expense($1, $2, $3::jsonb, null, null) as r`,
      [id(), C.rent, JSON.stringify([{ method_id: M.cash, amount: 300 }, { method_id: M.bankily, amount: 200 }])]);
    await tx.query(`select public.void_transaction($1, 'مكرر')`, [exp.transaction_id]);

    const [{ l: returns }] = await rows(tx, `select public.audit_list('returns') as l`);
    assert.deepEqual(returns.map((x) => [x.return_value, x.refund_amount, x.items.length]), [[10000, 10000, 1]]);
    const [{ l: voids }] = await rows(tx, `select public.audit_list('voids') as l`);
    assert.deepEqual(voids.map((v) => [v.kind, v.type ?? null, v.amount]).sort(), [['sale', null, 10000], ['transaction', 'expense', 500]]);
  });
  await asUser(db, U.emp, async (tx) => {
    assert.match((await expectError(tx, `select public.audit_list('counts')`)).message, /forbidden/);
    assert.match((await expectError(tx, `select public.missing_costs()`)).message, /forbidden/);
  });
});
