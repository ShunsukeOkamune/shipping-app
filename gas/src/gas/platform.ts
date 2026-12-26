// GAS 上での Deps / Platform の実装。
import type { Crypto, Db, Deps, PushToken, VoiceWord } from '../core/deps';
import type { Feedback } from '../core/feedback';
import type { Notice } from '../core/notify';
import type { AuditEntry, Department, Device, Session, ShippingMethod, Staff, Task, TaskItem } from '../core/types';
import type { Platform } from '../router';
import { SHEETS } from '../schema';
import { SheetTable } from './sheetTable';

export const PROP = {
  SPREADSHEET_ID: 'SPREADSHEET_ID',
  PIN_PEPPER: 'PIN_PEPPER',
  ENV: 'ENV',
  BACKUP_FOLDER_ID: 'BACKUP_FOLDER_ID',
  APP_URL: 'APP_URL',
  /** 部門に分ける前の1つのカレンダー（予定を移すためだけに読む） */
  CALENDAR_ID: 'CALENDAR_ID',
  /** 部門ID → カレンダーID の JSON */
  CALENDAR_IDS: 'CALENDAR_IDS',
  /** 担当者ID → 本人用カレンダー（「自分だけ」のタスク）のID の JSON */
  SELF_CALENDAR_IDS: 'SELF_CALENDAR_IDS',
  /** 通知（FCM）：サービスアカウントの鍵のJSON（秘密）、ウェブアプリの設定のJSON、ウェブプッシュ証明書の公開鍵 */
  FCM_SERVICE_ACCOUNT: 'FCM_SERVICE_ACCOUNT',
  FCM_WEB_CONFIG: 'FCM_WEB_CONFIG',
  FCM_VAPID_KEY: 'FCM_VAPID_KEY',
  /** 資料フォルダ（Googleドライブ）の番号。setupDocs() が入れる */
  DOCS_FOLDER_ID: 'DOCS_FOLDER_ID',
} as const;

export function props(): GoogleAppsScript.Properties.Properties {
  return PropertiesService.getScriptProperties();
}

export function requireProp(name: string): string {
  const v = props().getProperty(name);
  if (!v) throw new Error(`スクリプトプロパティ ${name} が設定されていません（docs/setup.md 参照）`);
  return v;
}

export function openSpreadsheet(): GoogleAppsScript.Spreadsheet.Spreadsheet {
  return SpreadsheetApp.openById(requireProp(PROP.SPREADSHEET_ID));
}

function bytesToHex(bytes: number[]): string {
  return bytes.map((b) => (b & 0xff).toString(16).padStart(2, '0')).join('');
}

/** Utilities.getUuid() は安全な乱数（Java の SecureRandom）で作られるので、それを乱数源にする */
function uuidHex(): string {
  return Utilities.getUuid().replace(/-/g, '');
}

export const gasCrypto: Crypto = {
  hmacHex(message, key) {
    return bytesToHex(Utilities.computeHmacSha256Signature(message, key, Utilities.Charset.UTF_8));
  },
  sha256Hex(message) {
    return bytesToHex(
      Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, message, Utilities.Charset.UTF_8),
    );
  },
  randomHex(bytes) {
    let s = '';
    while (s.length < bytes * 2) s += uuidHex();
    return s.slice(0, bytes * 2);
  },
  randomInt(max) {
    // 偏りが出ないよう、max の倍数に収まらない値は捨てて引き直す
    const limit = Math.floor(0x100000000 / max) * max;
    for (;;) {
      const n = parseInt(uuidHex().slice(0, 8), 16);
      if (n < limit) return n % max;
    }
  },
};

export function createDb(ss: GoogleAppsScript.Spreadsheet.Spreadsheet): Db {
  return {
    staff: new SheetTable<Staff>(ss, SHEETS.staff),
    sessions: new SheetTable<Session>(ss, SHEETS.sessions),
    departments: new SheetTable<Department>(ss, SHEETS.departments),
    shippingMethods: new SheetTable<ShippingMethod>(ss, SHEETS.shippingMethods),
    auditLog: new SheetTable<AuditEntry>(ss, SHEETS.auditLog),
    tasks: new SheetTable<Task>(ss, SHEETS.tasks),
    taskItems: new SheetTable<TaskItem>(ss, SHEETS.taskItems),
    devices: new SheetTable<Device>(ss, SHEETS.devices),
    voiceWords: new SheetTable<VoiceWord>(ss, SHEETS.voiceWords),
    notices: new SheetTable<Notice>(ss, SHEETS.notices),
    pushTokens: new SheetTable<PushToken>(ss, SHEETS.pushTokens),
    feedback: new SheetTable<Feedback>(ss, SHEETS.feedback),
  };
}

export function createDeps(): Deps {
  return {
    db: createDb(openSpreadsheet()),
    crypto: gasCrypto,
    now: () => new Date(),
    pepper: requireProp(PROP.PIN_PEPPER),
    log: (m) => console.error(m),
  };
}

export const gasPlatform: Platform = {
  withLock(fn) {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(20_000)) {
      throw new Error('混み合っています。少し待ってからもう一度お試しください');
    }
    try {
      const r = fn();
      SpreadsheetApp.flush();
      return r;
    } finally {
      lock.releaseLock();
    }
  },
  cacheGet(key) {
    return CacheService.getScriptCache().get(key);
  },
  cachePut(key, value) {
    // 6時間（CacheService の上限）。1件100KBまで
    if (value.length < 90_000) CacheService.getScriptCache().put(key, value, 21_600);
  },
};
