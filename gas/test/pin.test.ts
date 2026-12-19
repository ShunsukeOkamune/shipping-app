import { describe, expect, it } from 'vitest';
import { afterFailure, generatePin, hashPin, isLocked, isValidPinFormat, verifyPin } from '../src/core/pin';
import { hasRole } from '../src/core/permissions';
import { nodeCrypto } from './helpers';

describe('PINの形式', () => {
  it('4〜6桁の数字だけを受け付ける', () => {
    expect(isValidPinFormat('1234')).toBe(true);
    expect(isValidPinFormat('123456')).toBe(true);
    expect(isValidPinFormat('123')).toBe(false);
    expect(isValidPinFormat('1234567')).toBe(false);
    expect(isValidPinFormat('12a4')).toBe(false);
    expect(isValidPinFormat(1234)).toBe(false);
  });

  it('生成したPINは6桁の数字', () => {
    for (let i = 0; i < 50; i++) expect(generatePin(nodeCrypto)).toMatch(/^[0-9]{6}$/);
  });
});

describe('PINのハッシュ', () => {
  it('同じPINでもソルトが違えば別のハッシュになり、正しく照合できる', () => {
    const a = hashPin(nodeCrypto, '1234', 'salt-a', 'pep');
    const b = hashPin(nodeCrypto, '1234', 'salt-b', 'pep');
    expect(a).not.toBe(b);
    expect(verifyPin(nodeCrypto, '1234', 'salt-a', 'pep', a)).toBe(true);
    expect(verifyPin(nodeCrypto, '1235', 'salt-a', 'pep', a)).toBe(false);
    expect(verifyPin(nodeCrypto, '1234', 'salt-a', 'other', a)).toBe(false);
  });
});

describe('ロック', () => {
  const now = new Date('2026-12-19T00:00:00Z');
  it('4回目までは回数だけ増え、5回目で15分ロックして回数を戻す', () => {
    let f = { failedCount: 0, lockedUntil: '' };
    for (let i = 1; i <= 4; i++) {
      f = afterFailure(f.failedCount, now);
      expect(f).toEqual({ failedCount: i, lockedUntil: '' });
    }
    f = afterFailure(f.failedCount, now);
    expect(f.failedCount).toBe(0);
    expect(f.lockedUntil).toBe('2026-12-19T00:15:00.000Z');
    expect(isLocked(f.lockedUntil, now)).toBe(true);
    expect(isLocked(f.lockedUntil, new Date('2026-12-19T00:15:00.001Z'))).toBe(false);
    expect(isLocked('', now)).toBe(false);
  });
});

describe('役割', () => {
  it('管理者 > 主担当 > スタッフ', () => {
    expect(hasRole('admin', 'staff')).toBe(true);
    expect(hasRole('lead', 'staff')).toBe(true);
    expect(hasRole('staff', 'lead')).toBe(false);
    expect(hasRole('lead', 'admin')).toBe(false);
    expect(hasRole('admin', 'admin')).toBe(true);
  });
});
