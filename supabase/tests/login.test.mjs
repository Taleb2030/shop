// اختبارات المرحلة 3: قائمة الدخول، قفل المحاولات، الجهاز النشط لكل شخص، تغيير كلمة المرور المؤقتة.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, asUser, asAnon, asServiceRole, actAs, expectError, rows } from './support/db.mjs';

const U = {
  owner: '00000000-0000-0000-0000-00000000a001',
  emp: '00000000-0000-0000-0000-00000000a002',
  empOff: '00000000-0000-0000-0000-00000000a003',
  ownerL: '00000000-0000-0000-0000-00000000c001',
  ownerB: '00000000-0000-0000-0000-00000000b001',
};
const S = {
  A: '10000000-0000-0000-0000-00000000000a',
  L: '10000000-0000-0000-0000-00000000000c', // منتهي
  B: '10000000-0000-0000-0000-00000000000b',
};
const PHONE = 'device-phone-00000001';
const TABLET = 'device-tablet-0000001';

let db;

before(async () => {
  db = await createDb();
  await db.exec(`
    insert into auth.users (id, encrypted_password) values
      ('${U.owner}', 'h1'), ('${U.emp}', 'h1'), ('${U.empOff}', 'h1'), ('${U.ownerL}', 'h1'), ('${U.ownerB}', 'h1');
    update public.platform_settings set support_phone = '22200000';
    insert into public.shops (id, name, login_code, owner_name, owner_phone, trial_ends_at, monthly_price) values
      ('${S.A}', 'محل النور', 'nour', 'أحمد', '22211111', now() + interval '30 days', 3000),
      ('${S.L}', 'محل منتهي', 'old',  'سيدي', '22233333', now() - interval '1 day',  3000),
      ('${S.B}', 'محل الأمل', 'amal', 'محمد', '22222222', now() + interval '30 days', 3000);
    insert into public.staff (id, shop_id, display_name, role, is_active) values
      ('${U.owner}',  '${S.A}', 'أحمد',  'owner',    true),
      ('${U.emp}',    '${S.A}', 'علي',   'employee', true),
      ('${U.empOff}', '${S.A}', 'موقوف', 'employee', false),
      ('${U.ownerL}', '${S.L}', 'سيدي',  'owner',    true),
      ('${U.ownerB}', '${S.B}', 'محمد',  'owner',    true);
  `);
});

// ------------------------------------------------------------------
// قائمة الأسماء (الخطوة 2)
// ------------------------------------------------------------------

test('get_shop_login_list: active users of the shop, owner first; callable before sign-in (§2.1)', async () => {
  const list = await asAnon(db, (tx) => rows(tx, `select staff_id, display_name, role from public.get_shop_login_list($1)`, ['  NOUR ']));
  assert.deepEqual(list, [
    { staff_id: U.owner, display_name: 'أحمد', role: 'owner' },
    { staff_id: U.emp, display_name: 'علي', role: 'employee' },
  ]);
});

test('get_shop_login_list: unknown code returns nothing; locked shop still lists its users (§2.16)', async () => {
  assert.equal((await asAnon(db, (tx) => rows(tx, `select * from public.get_shop_login_list('nope')`))).length, 0);
  assert.equal((await asAnon(db, (tx) => rows(tx, `select * from public.get_shop_login_list('old')`))).length, 1);
});

// ------------------------------------------------------------------
// فحوص shop-login وقفل المحاولات (7 ثم 15 دقيقة)
// ------------------------------------------------------------------

test('shop_login_begin: user must be active and belong to the shop code', async () => {
  await asServiceRole(db, async (tx) => {
    const ok = async (code, id) => (await rows(tx, `select public.shop_login_begin($1, $2) as r`, [code, id]))[0].r;
    assert.deepEqual(await ok('nour', U.owner), { ok: true });
    assert.deepEqual(await ok('amal', U.owner), { ok: false, error: 'invalid_credentials' });
    assert.deepEqual(await ok('nour', U.empOff), { ok: false, error: 'invalid_credentials' });
  });
});

test('login lockout: 7 wrong passwords lock the account for 15 minutes; success resets (§11.4)', async () => {
  await asServiceRole(db, async (tx) => {
    const fail = async () => (await rows(tx, `select public.shop_login_result($1, false) as r`, [U.emp]))[0].r;
    for (let i = 1; i <= 6; i++) {
      const r = await fail();
      assert.equal(r.error, 'invalid_credentials');
      assert.equal(r.attempts_left, 7 - i);
    }
    const locked = await fail();
    assert.equal(locked.error, 'account_locked');

    const [{ r: begin }] = await rows(tx, `select public.shop_login_begin('nour', $1) as r`, [U.emp]);
    assert.equal(begin.error, 'account_locked');
    const [{ mins }] = await rows(tx, `select round(extract(epoch from (locked_until - now())) / 60)::int as mins from public.staff where id = $1`, [U.emp]);
    assert.equal(mins, 15);

    // بعد انتهاء القفل يُسمح من جديد، والنجاح يصفّر كل شيء ويسجّل آخر دخول
    await tx.query(`update public.staff set locked_until = now() - interval '1 second' where id = $1`, [U.emp]);
    assert.deepEqual((await rows(tx, `select public.shop_login_begin('nour', $1) as r`, [U.emp]))[0].r, { ok: true });
    await fail();
    await tx.query(`select public.shop_login_result($1, true)`, [U.emp]);
    const [s] = await rows(tx, `select failed_login_count, locked_until, last_login_at is not null as logged from public.staff where id = $1`, [U.emp]);
    assert.deepEqual(s, { failed_login_count: 0, locked_until: null, logged: true });
  });
});

test('login checks are not callable from the browser', async () => {
  await asAnon(db, async (tx) => {
    for (const sql of [`select public.shop_login_begin('nour', '${U.owner}')`, `select public.shop_login_result('${U.owner}', true)`]) {
      assert.equal((await expectError(tx, sql)).code, '42501');
    }
  });
  await asUser(db, U.owner, async (tx) => {
    assert.equal((await expectError(tx, `select public.shop_login_result('${U.owner}', true)`)).code, '42501');
  });
});

// ------------------------------------------------------------------
// الجهاز النشط: لكل شخص (§11.4)
// ------------------------------------------------------------------

test('claim_device: first device ok; a second device must confirm the transfer; the first loses access', async () => {
  await db.transaction(async (tx) => {
    await tx.query(`update public.staff set must_change_password = false`);
    await tx.exec('set local role authenticated');

    // الهاتف يدخل أولاً
    await actAs(tx, U.owner, PHONE);
    assert.equal((await rows(tx, `select public.claim_device($1) as r`, [PHONE]))[0].r, 'ok');
    assert.equal((await rows(tx, `select id from public.shops`)).length, 1);
    assert.equal((await rows(tx, `select public.my_session() as s`))[0].s.device, 'ok');

    // التابلت: يُسأل عن النقل
    await actAs(tx, U.owner, TABLET);
    assert.equal((await rows(tx, `select public.claim_device($1) as r`, [TABLET]))[0].r, 'other_device_active');
    assert.equal((await rows(tx, `select id from public.shops`)).length, 0, 'not active yet');

    // يوافق على النقل
    assert.equal((await rows(tx, `select public.claim_device($1, true) as r`, [TABLET]))[0].r, 'ok');
    assert.equal((await rows(tx, `select id from public.shops`)).length, 1);

    // الهاتف الأول فقد الوصول: لا قراءة، ولا كتابة، والجلسة تقول replaced
    await actAs(tx, U.owner, PHONE);
    assert.equal((await rows(tx, `select id from public.shops`)).length, 0);
    assert.equal((await rows(tx, `select 1 from public.payment_methods`)).length, 0);
    assert.deepEqual((await rows(tx, `select public.my_session() as s`))[0].s, { device: 'replaced' });
    const e = await expectError(tx, `select app.require('sell')`);
    assert.match(e.message, /device_replaced/);
    await tx.rollback();
  });
});

test('claim_device: one device per person, not per shop — owner and seller use two devices at once', async () => {
  await db.transaction(async (tx) => {
    await tx.exec('set local role authenticated');
    await actAs(tx, U.owner, PHONE);
    assert.equal((await rows(tx, `select public.claim_device($1) as r`, [PHONE]))[0].r, 'ok');
    await actAs(tx, U.emp, TABLET);
    assert.equal((await rows(tx, `select public.claim_device($1) as r`, [TABLET]))[0].r, 'ok');
    assert.equal((await rows(tx, `select id from public.shops`)).length, 1);
    await actAs(tx, U.owner, PHONE);
    assert.equal((await rows(tx, `select id from public.shops`)).length, 1, 'owner still active');
    await tx.rollback();
  });
});

test('claim_device: requests without the device header see nothing', async () => {
  await db.transaction(async (tx) => {
    await tx.query(`update public.staff set active_device_id = $1 where id = $2`, [PHONE, U.owner]);
    await tx.exec('set local role authenticated');
    await actAs(tx, U.owner, null);
    assert.equal((await rows(tx, `select id from public.shops`)).length, 0);
    assert.deepEqual((await rows(tx, `select public.my_session() as s`))[0].s, { device: 'replaced' });
    await tx.rollback();
  });
});

test('release_device: signing out frees the device so the next sign-in is not asked to transfer', async () => {
  await db.transaction(async (tx) => {
    await tx.exec('set local role authenticated');
    await actAs(tx, U.owner, PHONE);
    await tx.query(`select public.claim_device($1)`, [PHONE]);
    await tx.query(`select public.release_device($1)`, [PHONE]);
    await actAs(tx, U.owner, TABLET);
    assert.equal((await rows(tx, `select public.claim_device($1) as r`, [TABLET]))[0].r, 'ok');
    await tx.rollback();
  });
});

test('claim_device: rejects malformed device ids and non-staff users', async () => {
  await asUser(db, U.owner, async (tx) => {
    assert.match((await expectError(tx, `select public.claim_device('x')`)).message, /invalid_device/);
  });
  await asAnon(db, async (tx) => {
    assert.equal((await expectError(tx, `select public.claim_device($1)`, [PHONE])).code, '42501');
  });
});

test('device id and login attempts are hidden from the app', async () => {
  await asUser(db, U.owner, async (tx) => {
    for (const col of ['active_device_id', 'failed_login_count', 'locked_until']) {
      assert.equal((await expectError(tx, `select ${col} from public.staff`)).code, '42501', col);
    }
    assert.ok((await rows(tx, `select display_name, locale from public.staff`)).length > 0);
  });
});

// ------------------------------------------------------------------
// تغيير كلمة المرور المؤقتة (§2.1)
// ------------------------------------------------------------------

test('temporary password: writes are rejected until the password is changed', async () => {
  await asUser(db, U.owner, async (tx) => {
    assert.match((await expectError(tx, `select app.require('sell')`)).message, /password_change_required/);
    const e = await expectError(tx, `insert into public.customers (shop_id, name) values ($1, 'x')`, [S.A]);
    assert.equal(e.code, '42501');
    // القراءة مسموحة (لعرض شاشة تغيير كلمة المرور)
    assert.equal((await rows(tx, `select id from public.shops`)).length, 1);
  });
});

test('temporary password: the flag clears only when the password really changes', async () => {
  await db.transaction(async (tx) => {
    await tx.query(`update auth.users set email = 'x@nour.shops.internal' where id = $1`, [U.owner]);
    assert.equal((await rows(tx, `select must_change_password as m from public.staff where id = $1`, [U.owner]))[0].m, true);
    await tx.query(`update auth.users set encrypted_password = 'h2' where id = $1`, [U.owner]);
    assert.equal((await rows(tx, `select must_change_password as m from public.staff where id = $1`, [U.owner]))[0].m, false);

    await tx.query(`update public.staff set active_device_id = $1 where id = $2`, [PHONE, U.owner]);
    await tx.exec('set local role authenticated');
    await actAs(tx, U.owner, PHONE);
    await tx.query(`select app.require('sell')`);
    await tx.query(`insert into public.customers (shop_id, name) values ($1, 'زبون')`, [S.A]);
    await tx.rollback();
  });
});

test('temporary password: the app cannot clear the flag itself', async () => {
  await asUser(db, U.owner, async (tx) => {
    assert.equal((await expectError(tx, `update public.staff set must_change_password = false where id = $1`, [U.owner])).code, '42501');
  });
});

// ------------------------------------------------------------------
// my_session والشاشة المقفلة واللغة
// ------------------------------------------------------------------

test('my_session: returns what the app needs to route the user', async () => {
  const [{ s }] = await asUser(db, U.emp, (tx) => rows(tx, `select public.my_session() as s`));
  assert.equal(s.device, 'ok');
  assert.equal(s.staff.display_name, 'علي');
  assert.equal(s.staff.role, 'employee');
  assert.equal(s.staff.locale, 'ar');
  assert.equal(s.staff.must_change_password, true);
  assert.equal(s.shop.name, 'محل النور');
  assert.equal(s.shop.locked, false);
  assert.equal(s.shop.started, false);
  assert.equal(s.shop.status, 'trial');
});

test('my_session: locked shop — the user signs in and sees the locked screen with the support number (§2.16)', async () => {
  const [{ s }] = await asUser(db, U.ownerL, (tx) => rows(tx, `select public.my_session() as s`));
  assert.equal(s.shop.locked, true);
  assert.equal(s.shop.status, 'expired');
  assert.equal(s.support_phone, '22200000');
});

test('my_session: inactive or non-staff users get null (the app signs them out)', async () => {
  for (const u of [U.empOff, '00000000-0000-0000-0000-0000000000ff']) {
    const [{ s }] = await asUser(db, u, (tx) => rows(tx, `select public.my_session() as s`));
    assert.equal(s, null);
  }
});

test('set_my_locale: each user keeps their own language (§11.4)', async () => {
  await asUser(db, U.emp, async (tx) => {
    await tx.query(`select public.set_my_locale('fr')`);
    assert.equal((await rows(tx, `select public.my_session() as s`))[0].s.staff.locale, 'fr');
    await actAs(tx, U.owner);
    assert.equal((await rows(tx, `select public.my_session() as s`))[0].s.staff.locale, 'ar');
    assert.match((await expectError(tx, `select public.set_my_locale('de')`)).message, /invalid_locale/);
  });
});

test('set_my_locale: works even in a locked shop (personal preference, not a shop write)', async () => {
  await asUser(db, U.ownerL, async (tx) => {
    await tx.query(`select public.set_my_locale('en')`);
    assert.equal((await rows(tx, `select public.my_session() as s`))[0].s.staff.locale, 'en');
  });
});
