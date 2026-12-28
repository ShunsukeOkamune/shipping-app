// スプレッドシートの各シートの列定義。1行目が見出し（列名）になる。
// 列の型: s=文字列 n=数値 b=真偽 a=複数（カンマ区切りで保存）

import { COMMON_DEPARTMENT } from './core/types';

export type ColType = 's' | 'n' | 'b' | 'a';

export interface SheetDef {
  name: string;
  key: string;
  columns: Record<string, ColType>;
  /** シートがなくても空として読み、最初に書くときに作る（あとから増やした表。setup() のやり直しを不要にする） */
  autoCreate?: boolean;
}

export const SHEETS = {
  tasks: {
    name: 'Tasks',
    key: 'id',
    // 段階2で使う。freee〜 の列は段階4（freee連携）まで空のまま
    columns: {
      id: 's',
      type: 's',
      title: 's',
      department: 's',
      status: 's',
      shipDate: 's',
      startDate: 's',
      deliveryDate: 's',
      orderDate: 's',
      customerName: 's',
      shipToName: 's',
      shippingMethod: 's',
      assignees: 'a',
      channel: 's',
      sourceLink: 's',
      fieldNote: 's',
      freeeOrderId: 's',
      freeeDeliveryId: 's',
      freeeSyncStatus: 's',
      calendarEventId: 's',
      createdBy: 's',
      createdAt: 's',
      completedBy: 's',
      completedAt: 's',
      updatedAt: 's',
      version: 'n',
      // 2026-12-21 追加（列は右端に足される）
      deliveryTime: 's',
      sortKey: 'n',
      // 2026-12-23 追加
      visibility: 's',
      // 2026-12-26 追加
      startTime: 's',
      // 2026-12-28 追加
      requestId: 's',
    },
  },
  taskItems: {
    name: 'TaskItems',
    key: 'id',
    columns: {
      id: 's',
      taskId: 's',
      itemName: 's',
      quantity: 'n',
      unit: 's',
      packageCount: 'n',
      // 段階2の見直しで追加（列は右端に足される）
      packSize: 'n',
      spare: 'n',
      freeeOrderLineId: 's',
    },
  },
  staff: {
    name: 'Staff',
    key: 'id',
    columns: {
      id: 's',
      name: 's',
      departments: 'a',
      role: 's',
      pinHash: 's',
      pinSalt: 's',
      active: 'b',
      failedCount: 'n',
      lockedUntil: 's',
      createdAt: 's',
      updatedAt: 's',
      version: 'n',
      // 2026-12-26 追加
      googleEmail: 's',
    },
  },
  sessions: {
    name: 'Sessions',
    key: 'tokenHash',
    columns: { tokenHash: 's', staffId: 's', deviceId: 's', createdAt: 's', expiresAt: 's' },
  },
  devices: {
    name: 'Devices',
    key: 'id',
    columns: { id: 's', name: 's', department: 's', keyHash: 's', active: 'b', createdAt: 's' },
  },
  departments: {
    name: 'Departments',
    key: 'id',
    // defaultShippingMethod：登録画面で最初に選んでおく出荷方法（設定画面で管理者・主担当が選ぶ。2026-12-21 追加）
    columns: { id: 's', name: 's', color: 's', sort: 'n', defaultShippingMethod: 's' },
  },
  shippingMethods: {
    name: 'ShippingMethods',
    key: 'id',
    columns: { id: 's', name: 's', sort: 'n', active: 'b' },
  },
  pushTokens: {
    name: 'PushTokens',
    key: 'fcmToken',
    columns: { staffId: 's', fcmToken: 's', deviceLabel: 's', createdAt: 's' },
    autoCreate: true,
  },
  // アプリ内のお知らせ（2026-12-23 追加）。30日たった行は自動で消える
  notices: {
    name: 'Notices',
    key: 'id',
    columns: { id: 's', staffId: 's', taskId: 's', kind: 's', title: 's', body: 's', at: 's', readAt: 's' },
    autoCreate: true,
  },
  // ヘルプから送られた不具合・要望（2026-12-24 追加）
  feedback: {
    name: 'Feedback',
    key: 'id',
    columns: { id: 's', kind: 's', body: 's', device: 's', staffId: 's', status: 's', reply: 's', createdAt: 's', updatedAt: 's' },
    autoCreate: true,
  },
  auditLog: {
    name: 'AuditLog',
    key: 'at',
    columns: { at: 's', who: 's', action: 's', taskId: 's', before: 's', after: 's' },
  },
  // 音声入力の聞き違いを直した記録（2026-12-22 追加）。間違って覚えた行は消してよい
  voiceWords: {
    name: 'VoiceWords',
    key: 'id',
    columns: { id: 's', kind: 's', heard: 's', correct: 's', count: 'n', updatedAt: 's' },
    autoCreate: true,
  },
} satisfies Record<string, SheetDef>;

export const INITIAL_DEPARTMENTS = [
  { id: 'kaju', name: '果樹', color: '#e8890c', sort: 1 },
  { id: 'sanrin', name: '山林', color: '#2e7d32', sort: 2 },
  { id: 'ryokka', name: '緑化', color: '#1565c0', sort: 3 },
  { id: COMMON_DEPARTMENT, name: '共通', color: '#6d4c41', sort: 4 },
];

/** 出荷方法の初期値。時間指定の選択肢は core/shipping.ts で id ごとに決める */
export const INITIAL_SHIPPING_METHODS = [
  { id: 'yamato', name: 'ヤマト', sort: 1, active: true },
  { id: 'sagawa', name: '佐川', sort: 2, active: true },
  { id: 'pickup', name: '引取', sort: 3, active: true },
  { id: 'delivery', name: '配達', sort: 4, active: true },
  { id: 'yamato_direct', name: 'ヤマト産直', sort: 5, active: true },
  { id: 'sagawa_direct', name: '佐川産直', sort: 6, active: true },
];

/** 以前の初期値の名前。setup() で今の名前に直す（管理画面で名前を変えたものはそのまま） */
export const OLD_SHIPPING_METHOD_NAMES: Record<string, string> = {
  yamato: 'ヤマト運輸',
  sagawa: '佐川急便',
  pickup: '引き取り',
};
