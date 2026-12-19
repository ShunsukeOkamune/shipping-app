// PIN の形式チェック、ハッシュ化、ロックの判定。
import type { Crypto } from './deps';

export const PIN_MIN = 4;
export const PIN_MAX = 6;
export const MAX_FAILED = 5;
export const LOCK_MINUTES = 15;

export function isValidPinFormat(pin: unknown): pin is string {
  return typeof pin === 'string' && new RegExp(`^[0-9]{${PIN_MIN},${PIN_MAX}}$`).test(pin);
}

/** 担当者ごとのソルトとペッパーを使ってPINをハッシュ化する */
export function hashPin(crypto: Crypto, pin: string, salt: string, pepper: string): string {
  return crypto.hmacHex(`${salt}:${pin}`, pepper);
}

/** 比較にかかる時間で一致した位置が分からないよう、全文字を比べる */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function verifyPin(
  crypto: Crypto,
  pin: string,
  salt: string,
  pepper: string,
  expectedHash: string,
): boolean {
  return safeEqual(hashPin(crypto, pin, salt, pepper), expectedHash);
}

/** 新しいPINを作る（既定は6桁） */
export function generatePin(crypto: Crypto, digits = 6): string {
  let s = '';
  for (let i = 0; i < digits; i++) s += String(crypto.randomInt(10));
  return s;
}

export function isLocked(lockedUntil: string, now: Date): boolean {
  return !!lockedUntil && new Date(lockedUntil).getTime() > now.getTime();
}

/** PINを間違えたあとの失敗回数とロック期限 */
export function afterFailure(
  failedCount: number,
  now: Date,
): { failedCount: number; lockedUntil: string } {
  const next = failedCount + 1;
  if (next >= MAX_FAILED) {
    return {
      failedCount: 0,
      lockedUntil: new Date(now.getTime() + LOCK_MINUTES * 60_000).toISOString(),
    };
  }
  return { failedCount: next, lockedUntil: '' };
}
