// 処理が外の世界（スプレッドシート、時計、暗号）に触れるときの窓口。
// GAS上ではGASの実装を、テストではメモリ上の実装を渡す。
import type { AuditEntry, Department, Session, ShippingMethod, Staff } from './types';

export interface Table<T> {
  all(): T[];
  find(pred: (row: T) => boolean): T | undefined;
  insert(row: T): void;
  /** key 列が一致する行を patch で上書きする。見つからなければ false */
  update(keyValue: string, patch: Partial<T>): boolean;
  /** 条件に合う行を削除し、削除した件数を返す */
  remove(pred: (row: T) => boolean): number;
}

export interface Db {
  staff: Table<Staff>;
  sessions: Table<Session>;
  departments: Table<Department>;
  shippingMethods: Table<ShippingMethod>;
  auditLog: Table<AuditEntry>;
}

export interface Crypto {
  /** key を鍵にした HMAC-SHA256 を16進文字列で返す */
  hmacHex(message: string, key: string): string;
  sha256Hex(message: string): string;
  /** 推測できないランダムな16進文字列（bytes バイト分） */
  randomHex(bytes: number): string;
  /** 0 以上 max 未満のランダムな整数 */
  randomInt(max: number): number;
}

export interface Deps {
  db: Db;
  crypto: Crypto;
  now: () => Date;
  /** スクリプトプロパティの PIN_PEPPER */
  pepper: string;
}
