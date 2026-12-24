// テスト用：メモリ上の Table と Node の暗号で Deps を作る。
import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import type { Crypto, Db, Deps, Table } from '../src/core/deps';
import type { Platform } from '../src/router';
import { INITIAL_DEPARTMENTS, INITIAL_SHIPPING_METHODS } from '../src/schema';

export class MemTable<T extends object> implements Table<T> {
  rows: T[] = [];
  constructor(private key: keyof T) {}
  all() {
    return this.rows.slice();
  }
  find(pred: (r: T) => boolean) {
    return this.rows.find(pred);
  }
  insert(row: T) {
    this.rows.push({ ...row });
  }
  insertMany(rows: T[]) {
    rows.forEach((r) => this.insert(r));
  }
  update(keyValue: string, patch: Partial<T>) {
    const i = this.rows.findIndex((r) => String(r[this.key]) === keyValue);
    if (i < 0) return false;
    this.rows[i] = { ...this.rows[i], ...patch };
    return true;
  }
  remove(pred: (r: T) => boolean) {
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => !pred(r));
    return before - this.rows.length;
  }
}

export const nodeCrypto: Crypto = {
  hmacHex: (m, k) => createHmac('sha256', k).update(m, 'utf8').digest('hex'),
  sha256Hex: (m) => createHash('sha256').update(m, 'utf8').digest('hex'),
  randomHex: (n) => randomBytes(n).toString('hex'),
  randomInt: (max) => randomInt(max),
};

export function makeDeps(start = new Date('2026-12-19T09:00:00+09:00')) {
  let now = start;
  const db = {
    staff: new MemTable('id'),
    sessions: new MemTable('tokenHash'),
    departments: new MemTable('id'),
    shippingMethods: new MemTable('id'),
    auditLog: new MemTable('at'),
    tasks: new MemTable('id'),
    taskItems: new MemTable('id'),
    devices: new MemTable('id'),
    voiceWords: new MemTable('id'),
    notices: new MemTable('id'),
    pushTokens: new MemTable('fcmToken'),
    feedback: new MemTable('id'),
  } as unknown as Db & { [K in keyof Db]: MemTable<any> };
  INITIAL_DEPARTMENTS.forEach((d) => db.departments.insert(d));
  INITIAL_SHIPPING_METHODS.forEach((m) => db.shippingMethods.insert(m));
  const deps: Deps = { db, crypto: nodeCrypto, now: () => now, pepper: 'test-pepper', outbox: [] };
  return {
    deps,
    db,
    advance(ms: number) {
      now = new Date(now.getTime() + ms);
    },
  };
}

export function makePlatform(): Platform & { cache: Map<string, string> } {
  const cache = new Map<string, string>();
  return {
    cache,
    withLock: (fn) => fn(),
    cacheGet: (k) => cache.get(k) ?? null,
    cachePut: (k, v) => void cache.set(k, v),
  };
}
