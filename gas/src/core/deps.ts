// 処理が外の世界（スプレッドシート、時計、暗号）に触れるときの窓口。
// GAS上ではGASの実装を、テストではメモリ上の実装を渡す。
import type { DocStore } from './docs';
import type { Feedback } from './feedback';
import type { Notice } from './notify';
import type { AuditEntry, Department, Device, Session, ShippingMethod, Staff, Task, TaskItem } from './types';

export interface Table<T> {
  all(): T[];
  find(pred: (row: T) => boolean): T | undefined;
  insert(row: T): void;
  /** 複数行をまとめて追加する */
  insertMany(rows: T[]): void;
  /** key 列が一致する行を patch で上書きする。見つからなければ false */
  update(keyValue: string, patch: Partial<T>): boolean;
  /** 条件に合う行を削除し、削除した件数を返す */
  remove(pred: (row: T) => boolean): number;
}

/** 音声入力で直した言葉（聞こえた言葉 → 正しい名前） */
export interface VoiceWord {
  id: string;
  /** name=取引先・納品先・件名 item=品名 */
  kind: 'name' | 'item';
  heard: string;
  correct: string;
  count: number;
  updatedAt: string;
}

/** 通知を受け取る端末。fcmToken には FID（Firebase インストール ID）を入れる */
export interface PushToken {
  staffId: string;
  fcmToken: string;
  deviceLabel: string;
  createdAt: string;
}

/** 画面側で通知を登録するための設定（公開してよい値だけ） */
export interface PushConfig {
  firebase: { apiKey: string; projectId: string; messagingSenderId: string; appId: string };
  vapidKey: string;
}

export interface Db {
  staff: Table<Staff>;
  sessions: Table<Session>;
  departments: Table<Department>;
  shippingMethods: Table<ShippingMethod>;
  auditLog: Table<AuditEntry>;
  tasks: Table<Task>;
  taskItems: Table<TaskItem>;
  devices: Table<Device>;
  voiceWords: Table<VoiceWord>;
  notices: Table<Notice>;
  pushTokens: Table<PushToken>;
  feedback: Table<Feedback>;
}

/**
 * タスクが変わったときに外の仕組み（カレンダー、段階4のfreee）へ知らせる窓口。
 * 失敗してもアプリの操作は止めない。
 */
export interface TaskHooks {
  /** 作成・変更・状態変更・キャンセルのあと。戻り値があれば calendarEventId を更新する。onlyStaff を渡すと、その人の本人用カレンダーだけを合わせる */
  afterChange?(task: Task, items: TaskItem[], onlyStaff?: string): { calendarEventId?: string } | void;
  /** 完全に削除する前。予定を消せなければエラーを投げる（タスクも消さない） */
  beforeDelete?(task: Task): void;
}

/** 「自分だけ」「関係者だけ」のタスクを載せる、本人用のカレンダー（1人に1つ） */
export interface SelfCalendars {
  /** 本人用カレンダーの番号。なければ空 */
  find(staffId: string): string;
  /** なければ作り、email の人だけに「見るだけ」で共有する。前の共有先は外す */
  share(staff: { id: string; name: string }, email: string): void;
  /** カレンダーごと消す */
  remove(staffId: string): void;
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
  hooks?: TaskHooks;
  /** カレンダーの準備ができていなければ null */
  selfCalendars?: SelfCalendars | null;
  /** スマホに送るお知らせ。操作が終わったあと（ロックの外）で送る */
  outbox?: Notice[];
  /** 通知の設定。Firebaseの準備ができていなければ null */
  push?: PushConfig | null;
  /** 資料フォルダ。準備ができていなければ null */
  docs?: DocStore | null;
  /** 管理者向けのログ。顧客の住所・電話番号は渡さないこと */
  log?: (message: string) => void;
}
