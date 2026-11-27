// التكلفة الإلزامية والتكاليف الإضافية على الهاتف (القسم 11.9).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, asUser, expectError, rows } from './support/db.mjs';
import { isValidImei } from '../../packages/core/src/imei.ts';

const U = {
  owner: '00000000-0000-0000-0000-00000000a001',
  empCost: '00000000-0000-0000-0000-00000000a002', // can_see_cost
  empBuy: '00000000-0000-0000-0000-00000000a003', // can_buy_used فقط
  ownerSetup: '00000000-0000-0000-0000-00000000b001',
};
const S = { A: '10000000-0000-0000-0000-00000000000a', SETUP: '10000000-0000-0000-0000-00000000000b' };
const MODEL = '20000000-0000-0000-0000-000000000001';
const P = {
  used: '30000000-0000-0000-0000-000000000001', // تكلفة 5000
  n1: '30000000-0000-0000-0000-000000000002',
  n2: '30000000-0000-0000-0000-000000000003',
  setup: '30000000-0000-0000-0000-000000000009',
};

function imei(n) {
  const body = String(35000000000000 + n).padStart(14, '0');
  for (let d = 0; d <= 9; d++) if (isValidImei(body + d)) return body + d;
}

let db;
let M;
const ADD = `select public.add_phone_costs($1, $2::uuid[], $3, $4, $5, $6) as r`;
const add = (phones, kind, amount, method, note = null, client = crypto.randomUUID()) => [client, `{${phones.join(',')}}`, kind, amount, method, note];

before(async () => {
  db = await createDb();
  await db.exec(`
    insert into auth.users (id) values ('${U.owner}'), ('${U.empCost}'), ('${U.empBuy}'), ('${U.ownerSetup}');
    insert into public.shops (id, name, login_code, owner_name, owner_phone, trial_ends_at, monthly_price, started_at) values
      ('${S.A}', 'محل', 'nour', 'أحمد', '22211111', now() + interval '30 days', 3000, now() - interval '1 day'),
      ('${S.SETUP}', 'محل الإعداد', 'setup', 'محمد', '22222222', now() + interval '30 days', 3000, null);
    insert into public.staff (id, shop_id, display_name, role, can_see_cost, can_buy_used, must_change_password) values
      ('${U.owner}',      '${S.A}',     'أحمد', 'owner',    false, false, false),
      ('${U.empCost}',    '${S.A}',     'علي',  'employee', true,  false, false),
      ('${U.empBuy}',     '${S.A}',     'عمر',  'employee', false, true,  false),
      ('${U.ownerSetup}', '${S.SETUP}', 'محمد', 'owner',    false, false, false);
    insert into public.models (id, shop_id, brand, name, storage) values ('${MODEL}', null, 'Apple', 'iPhone 13', '128GB');
    insert into public.phones (id, shop_id, model_id, imei, condition, source, cost, added_by) values
      ('${P.used}',  '${S.A}',     '${MODEL}', '${imei(1)}', 'used', 'customer_purchase', 5000, '${U.owner}'),
      ('${P.n1}',    '${S.A}',     '${MODEL}', '${imei(2)}', 'new',  'supplier',          9000, '${U.owner}'),
      ('${P.n2}',    '${S.A}',     '${MODEL}', '${imei(3)}', 'new',  'supplier',          9000, '${U.owner}'),
      ('${P.setup}', '${S.SETUP}', '${MODEL}', '${imei(9)}', 'new',  'opening',           9000, '${U.ownerSetup}');
  `);
  M = Object.fromEntries((await rows(db, `select code, id from public.payment_methods where shop_id = $1`, [S.A])).map((r) => [r.code, r.id]));
});

test('used phone bought at 5,000 + repair 1,000 → cost 6,000; the money leaves the chosen method (not an expense)', async () => {
  await asUser(db, U.owner, async (tx) => {
    const [{ r }] = await rows(tx, ADD, add([P.used], 'repair', 1000, M.cash, 'شاشة'));
    assert.deepEqual({ count: r.count, total: r.total }, { count: 1, total: 1000 });
    assert.equal((await rows(tx, `select cost from public.phones_v where id = $1`, [P.used]))[0].cost, 6000);
    const [t] = await rows(tx, `select type, direction, amount, payment_method_id, phone_id from public.transactions`);
    assert.deepEqual(t, { type: 'phone_cost', direction: 'out', amount: 1000, payment_method_id: M.cash, phone_id: P.used });
    const [c] = await rows(tx, `select kind, amount, note from public.phone_costs`);
    assert.deepEqual(c, { kind: 'repair', amount: 1000, note: 'شاشة' });
  });
});

test('one extra cost for several phones (e.g. tax 500 each): one money movement per phone', async () => {
  await asUser(db, U.empCost, async (tx) => {
    await tx.query(ADD, add([P.n1, P.n2], 'tax', 500, M.bankily));
    const costs = await rows(tx, `select cost from public.phones_v where id in ($1, $2)`, [P.n1, P.n2]);
    assert.deepEqual(costs.map((p) => p.cost), [9500, 9500]);
    assert.equal((await rows(tx, `select 1 from public.transactions where type = 'phone_cost'`)).length, 2);
  });
});

test('in setup mode the extra cost is added without a money movement (balances are entered at «start»)', async () => {
  await asUser(db, U.ownerSetup, async (tx) => {
    await tx.query(ADD, add([P.setup], 'other', 300, null));
    assert.equal((await rows(tx, `select cost from public.phones_v where id = $1`, [P.setup]))[0].cost, 9300);
    assert.equal((await rows(tx, `select 1 from public.transactions`)).length, 0);
  });
});

test('extra costs: only staff who see cost; phone must be in stock; valid kind and method; sent twice counts once', async () => {
  await asUser(db, U.empBuy, async (tx) => {
    assert.match((await expectError(tx, ADD, add([P.used], 'repair', 100, M.cash))).message, /forbidden/);
    assert.equal((await rows(tx, `select 1 from public.phone_costs`)).length, 0, 'cost data hidden');
  });
  await asUser(db, U.owner, async (tx) => {
    assert.match((await expectError(tx, ADD, add([P.used], 'gift', 100, M.cash))).message, /invalid_cost_kind/);
    assert.match((await expectError(tx, ADD, add([P.used], 'repair', 0, M.cash))).message, /invalid_amount/);
    assert.match((await expectError(tx, ADD, add([P.used], 'repair', 100, M.debt))).message, /invalid_payment_method/);
    const client = crypto.randomUUID();
    await tx.query(ADD, add([P.used], 'repair', 100, M.cash, null, client));
    assert.equal((await rows(tx, ADD, add([P.used], 'repair', 100, M.cash, null, client)))[0].r.duplicate, true);
    assert.equal((await rows(tx, `select cost from public.phones_v where id = $1`, [P.used]))[0].cost, 5100);
  });
});

test('void an extra cost: removed from the phone cost, its money movement voided', async () => {
  await asUser(db, U.empCost, async (tx) => {
    await tx.query(ADD, add([P.used], 'repair', 1000, M.cash));
    const [{ id }] = await rows(tx, `select id from public.phone_costs`);
    assert.match((await expectError(tx, `select public.void_phone_cost($1, ' ')`, [id])).message, /void_reason_required/);
    await tx.query(`select public.void_phone_cost($1, 'مبلغ خاطئ')`, [id]);
    assert.equal((await rows(tx, `select cost from public.phones_v where id = $1`, [P.used]))[0].cost, 5000);
    assert.equal((await rows(tx, `select 1 from public.transactions where voided_at is null`)).length, 0);
  });
});

test('a seller who buys used phones (without seeing cost) can still add a missing model', async () => {
  await asUser(db, U.empBuy, async (tx) => {
    await tx.query(`insert into public.models (shop_id, brand, name, storage) values ($1, 'Samsung', 'A15', '64GB')`, [S.A]);
  });
});
