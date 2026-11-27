import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIONS,
  EMPLOYEE_ACTIONS,
  OWNER_ACTIONS,
  can,
  type Action,
  type PermissionSubject,
} from './permissions.ts';

const owner: PermissionSubject = { id: 'o', role: 'owner', can_see_cost: false, can_buy_used: false, is_active: true };
const emp: PermissionSubject = { id: 'e', role: 'employee', can_see_cost: false, can_buy_used: false, is_active: true };
const empCost: PermissionSubject = { ...emp, id: 'ec', can_see_cost: true };
const empBuy: PermissionSubject = { ...emp, id: 'eb', can_buy_used: true };
const inactiveOwner: PermissionSubject = { ...owner, is_active: false };

const now = new Date('2026-11-26T12:00:00Z');
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);

test('actions are unique', () => {
  assert.equal(new Set(ACTIONS).size, ACTIONS.length);
});

test('owner can do everything', () => {
  for (const a of ACTIONS) assert.equal(can(owner, a, { shopStarted: true, now }), true, a);
});

test('inactive staff and missing staff can do nothing', () => {
  for (const a of ACTIONS) {
    assert.equal(can(inactiveOwner, a), false, a);
    assert.equal(can(null, a), false, a);
  }
});

test('employee: shared actions allowed, owner-only actions denied (§2.2)', () => {
  for (const a of EMPLOYEE_ACTIONS) assert.equal(can(emp, a), true, a);
  for (const a of OWNER_ACTIONS) assert.equal(can(empCost, a), false, a);
});

test('employee flags: can_see_cost / can_buy_used', () => {
  assert.equal(can(emp, 'view_cost'), false);
  assert.equal(can(empCost, 'view_cost'), true);
  assert.equal(can(emp, 'buy_used'), false);
  assert.equal(can(empBuy, 'buy_used'), true);
  // إدخال البضاعة لمن يرى التكلفة فقط (القسم 11.9)
  assert.equal(can(emp, 'receive_stock'), false);
  assert.equal(can(empCost, 'receive_stock'), true);
  // رؤية التكلفة لا تعطي التقارير
  assert.equal(can(empCost, 'view_reports'), false);
});

test('opening debt: employee only in setup mode', () => {
  assert.equal(can(emp, 'add_opening_debt', { shopStarted: false }), true);
  assert.equal(can(emp, 'add_opening_debt', { shopStarted: true }), false);
  assert.equal(can(emp, 'add_opening_debt'), false, 'unknown state = restrictive');
  assert.equal(can(owner, 'add_opening_debt', { shopStarted: true }), true);
});

test('void: employee own operations within 15 minutes (scenario 7)', () => {
  assert.equal(can(emp, 'void', { createdBy: 'e', createdAt: minutesAgo(10), now }), true);
  assert.equal(can(emp, 'void', { createdBy: 'e', createdAt: minutesAgo(15), now }), true);
  assert.equal(can(emp, 'void', { createdBy: 'e', createdAt: minutesAgo(20), now }), false);
  assert.equal(can(emp, 'void', { createdBy: 'someone-else', createdAt: minutesAgo(1), now }), false);
  assert.equal(can(emp, 'void', { createdBy: 'e', now }), false);
  assert.equal(can(owner, 'void', { createdBy: 'e', createdAt: minutesAgo(60 * 24 * 30), now }), true);
});

test('unknown action throws', () => {
  assert.throws(() => can(owner, 'fly' as Action), /unknown_action/);
});
