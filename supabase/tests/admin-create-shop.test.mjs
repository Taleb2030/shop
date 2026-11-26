// اختبارات المرحلة 2: إنشاء محل من لوحة Mauri-Alpha، وقائمة المحلات.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, asUser, asAnon, asServiceRole, actAs, expectError, rows, TEST_DEVICE } from './support/db.mjs';
import { DEFAULT_PAYMENT_METHODS, DEFAULT_EXPENSE_CATEGORIES } from '../../packages/core/src/defaults.ts';

const ADMIN = '00000000-0000-0000-0000-00000000d001';
const OWNER = '00000000-0000-0000-0000-00000000a001';
const OWNER2 = '00000000-0000-0000-0000-00000000a002';
const NOT_ADMIN = '00000000-0000-0000-0000-00000000e001';

const CREATE = `select public.admin_create_shop($1, $2, $3, $4, $5, $6, $7, $8, $9) as id`;
const valid = (over = {}) => {
  const v = {
    admin: ADMIN, owner: OWNER, name: 'محل النور', code: 'nour', ownerName: 'أحمد',
    phone: '22334455', city: 'نواكشوط', trialDays: 14, price: 3000, ...over,
  };
  return [v.admin, v.owner, v.name, v.code, v.ownerName, v.phone, v.city, v.trialDays, v.price];
};

let db;

before(async () => {
  db = await createDb();
  await db.exec(`
    insert into auth.users (id) values ('${ADMIN}'), ('${OWNER}'), ('${OWNER2}'), ('${NOT_ADMIN}');
    insert into public.platform_admins (user_id) values ('${ADMIN}');
  `);
});

test('admin_create_shop: creates a trial shop, its owner, default lists and an audit entry', async () => {
  await asServiceRole(db, async (tx) => {
    const [{ id }] = await rows(tx, CREATE, valid({ code: '  Nour ' }));

    const [shop] = await rows(tx, `
      select name, login_code, owner_name, owner_phone, city, status, monthly_price, started_at,
             round(extract(epoch from (trial_ends_at - now())) / 86400)::int as trial_days
        from public.shops where id = $1`, [id]);
    assert.deepEqual(shop, {
      name: 'محل النور', login_code: 'nour', owner_name: 'أحمد', owner_phone: '22334455', city: 'نواكشوط',
      status: 'trial', monthly_price: 3000, started_at: null, trial_days: 14,
    });

    const [owner] = await rows(tx, `select shop_id, display_name, role, must_change_password, is_active from public.staff where id = $1`, [OWNER]);
    assert.deepEqual(owner, { shop_id: id, display_name: 'أحمد', role: 'owner', must_change_password: true, is_active: true });

    const pm = await rows(tx, `select code from public.payment_methods where shop_id = $1 order by sort_order`, [id]);
    assert.deepEqual(pm.map((r) => r.code), DEFAULT_PAYMENT_METHODS.map((d) => d.code));
    const ec = await rows(tx, `select code from public.expense_categories where shop_id = $1 order by sort_order`, [id]);
    assert.deepEqual(ec.map((r) => r.code), [...DEFAULT_EXPENSE_CATEGORIES]);

    const [log] = await rows(tx, `select admin_id, action, shop_id, details from public.admin_audit_log`);
    assert.equal(log.admin_id, ADMIN);
    assert.equal(log.action, 'create_shop');
    assert.equal(log.shop_id, id);
    assert.equal(log.details.login_code, 'nour');
    assert.equal(JSON.stringify(log.details).includes('password'), false);
  });
});

test('admin_create_shop: city is optional', async () => {
  await asServiceRole(db, async (tx) => {
    const [{ id }] = await rows(tx, CREATE, valid({ city: '  ' }));
    const [shop] = await rows(tx, `select city from public.shops where id = $1`, [id]);
    assert.equal(shop.city, null);
  });
});

test('admin_create_shop: validates input (§2.1, §11)', async () => {
  const cases = [
    [{ code: 'ab' }, 'invalid_login_code'],
    [{ code: 'a'.repeat(21) }, 'invalid_login_code'],
    [{ code: 'nour-1' }, 'invalid_login_code'],
    [{ code: 'نور' }, 'invalid_login_code'],
    [{ name: '  ' }, 'invalid_shop_name'],
    [{ ownerName: '' }, 'invalid_owner_name'],
    [{ phone: '2233445' }, 'invalid_owner_phone'],
    [{ phone: '+22222334455' }, 'invalid_owner_phone'],
    [{ trialDays: -1 }, 'invalid_trial_days'],
    [{ trialDays: null }, 'invalid_trial_days'],
    [{ price: -5 }, 'invalid_monthly_price'],
  ];
  await asServiceRole(db, async (tx) => {
    for (const [over, expected] of cases) {
      const e = await expectError(tx, CREATE, valid(over));
      assert.match(e.message, new RegExp(expected), JSON.stringify(over));
    }
    assert.equal((await rows(tx, `select 1 from public.shops`)).length, 0, 'nothing created');
    assert.equal((await rows(tx, `select 1 from public.admin_audit_log`)).length, 0, 'nothing logged');
  });
});

test('admin_create_shop: login code must be unique; an owner belongs to one shop', async () => {
  await asServiceRole(db, async (tx) => {
    await tx.query(CREATE, valid());
    let e = await expectError(tx, CREATE, valid({ owner: OWNER2, code: 'NOUR' }));
    assert.match(e.message, /login_code_taken/);
    e = await expectError(tx, CREATE, valid({ code: 'amal' }));
    assert.match(e.message, /owner_already_assigned/);
    assert.equal((await rows(tx, `select 1 from public.shops`)).length, 1);
  });
});

test('admin_create_shop: caller id must be a platform admin', async () => {
  await asServiceRole(db, async (tx) => {
    const e = await expectError(tx, CREATE, valid({ admin: NOT_ADMIN }));
    assert.match(e.message, /forbidden/);
  });
});

test('admin_create_shop: not callable from the browser (anon or signed-in user, even the admin)', async () => {
  for (const u of [ADMIN, NOT_ADMIN]) {
    await asUser(db, u, async (tx) => {
      const e = await expectError(tx, CREATE, valid());
      assert.equal(e.code, '42501', u);
    });
  }
  await asAnon(db, async (tx) => {
    const e = await expectError(tx, CREATE, valid());
    assert.equal(e.code, '42501');
  });
});

test('admin_shops: admin sees all shops with computed status; others are refused', async () => {
  await db.transaction(async (tx) => {
    await tx.query(CREATE, valid());
    await tx.query(CREATE, valid({ owner: OWNER2, code: 'amal', name: 'محل الأمل', trialDays: 0 }));

    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: ADMIN })]);
    await tx.exec('set local role authenticated');
    const list = await rows(tx, `select login_code, status from public.admin_shops()`);
    assert.deepEqual(
      Object.fromEntries(list.map((r) => [r.login_code, r.status])),
      { nour: 'trial', amal: 'expired' },
    );

    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: OWNER })]);
    const e = await expectError(tx, `select * from public.admin_shops()`);
    assert.match(e.message, /forbidden/);
    await tx.rollback();
  });
  await asAnon(db, async (tx) => {
    const e = await expectError(tx, `select * from public.admin_shops()`);
    assert.equal(e.code, '42501');
  });
});

test('new owner can read their own shop after creation; the admin still cannot read its data', async () => {
  await db.transaction(async (tx) => {
    const [{ id }] = await rows(tx, CREATE, valid());
    await tx.query(`update public.staff set active_device_id = $1 where id = $2`, [TEST_DEVICE, OWNER]);
    await actAs(tx, OWNER);
    await tx.exec('set local role authenticated');
    assert.deepEqual((await rows(tx, `select id from public.shops`)).map((r) => r.id), [id]);
    assert.equal((await rows(tx, `select 1 from public.payment_methods`)).length, 7);

    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: ADMIN })]);
    assert.equal((await rows(tx, `select 1 from public.payment_methods`)).length, 0);
    assert.equal((await rows(tx, `select 1 from public.staff`)).length, 0);
    await tx.rollback();
  });
});
