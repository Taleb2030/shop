// القائمة العامة: هواتف آبل (القسم 11.8).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb, rows } from './support/db.mjs';

const here = dirname(fileURLToPath(import.meta.url));
let db;
before(async () => {
  db = await createDb({ keepSeedModels: true });
});

test('Apple models from iPhone 7 to the 2026 lineup are in the general list', async () => {
  const all = await rows(db, `select name, storage from public.models where shop_id is null and brand = 'Apple'`);
  assert.equal(all.length, 133);
  const names = new Set(all.map((m) => m.name));
  assert.equal(names.size, 42);
  for (const n of ['iPhone 7', 'iPhone X', 'iPhone SE 2020', 'iPhone 13 Pro Max', 'iPhone 16e', 'iPhone Air', 'iPhone 17 Pro Max', 'iPhone 17e', 'iPhone 18 Pro Max', 'iPhone Duo']) {
    assert.ok(names.has(n), n);
  }
  assert.deepEqual(all.filter((m) => m.name === 'iPhone 18 Pro').map((m) => m.storage).sort(), ['1TB', '256GB', '2TB', '512GB']);
});

test('running the seed again adds nothing; a shop\'s private copy stays separate (§2.4)', async () => {
  const sql = await readFile(join(here, '..', 'migrations', '20261127000018_apple_models.sql'), 'utf8');
  await db.exec(`
    insert into auth.users (id) values ('00000000-0000-0000-0000-00000000a001');
    insert into public.shops (id, name, login_code, owner_name, owner_phone, trial_ends_at, monthly_price)
    values ('10000000-0000-0000-0000-00000000000a', 'محل', 'nour', 'أحمد', '22211111', now() + interval '30 days', 3000);
    insert into public.models (shop_id, brand, name, storage) values ('10000000-0000-0000-0000-00000000000a', 'Apple', 'iPhone 13', '128GB');
  `);
  await db.exec(sql);
  assert.equal((await rows(db, `select 1 from public.models where shop_id is null`)).length, 133);
  assert.equal((await rows(db, `select 1 from public.models where name = 'iPhone 13' and storage = '128GB'`)).length, 2);
});
