import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractImei, isValidImei } from './imei.ts';

// أرقام IMEI صحيحة (خانة التحقق Luhn سليمة)
const VALID_IMEIS = ['490154203237518', '356938035643809', '353918052130024', '013049007006747'];

test('valid IMEIs pass the check digit', () => {
  for (const imei of VALID_IMEIS) assert.equal(isValidImei(imei), true, imei);
});

test('wrong check digit, wrong length or non-digits are rejected', () => {
  assert.equal(isValidImei('490154203237519'), false); // آخر رقم خاطئ
  assert.equal(isValidImei('49015420323751'), false); // 14 رقماً
  assert.equal(isValidImei('4901542032375180'), false); // 16 رقماً
  assert.equal(isValidImei('49015420323751A'), false);
  assert.equal(isValidImei(''), false);
});

test('extractImei reads labelled barcodes and ignores serial numbers', () => {
  assert.equal(extractImei('490154203237518'), '490154203237518');
  assert.equal(extractImei('IMEI: 490154203237518'), '490154203237518');
  assert.equal(extractImei('IMEI1 490154203237518 IMEI2 356938035643809'), '490154203237518');
  assert.equal(extractImei('F2LXK0ABCDEF'), null); // رقم تسلسلي
  assert.equal(extractImei('4901542032375180'), null); // 16 رقماً لا تُقصّ
  assert.equal(extractImei('490154203237519'), null);
});
