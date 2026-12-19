// スプレッドシートの各シートの列定義。1行目が見出し（列名）になる。
// 列の型: s=文字列 n=数値 b=真偽 a=複数（カンマ区切りで保存）

export type ColType = 's' | 'n' | 'b' | 'a';

export interface SheetDef {
  name: string;
  key: string;
  columns: Record<string, ColType>;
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
    columns: { id: 's', name: 's', color: 's', sort: 'n' },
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
  },
  auditLog: {
    name: 'AuditLog',
    key: 'at',
    columns: { at: 's', who: 's', action: 's', taskId: 's', before: 's', after: 's' },
  },
} satisfies Record<string, SheetDef>;

export const INITIAL_DEPARTMENTS = [
  { id: 'kaju', name: '果樹', color: '#e8890c', sort: 1 },
  { id: 'sanrin', name: '山林', color: '#2e7d32', sort: 2 },
  { id: 'ryokka', name: '緑化', color: '#1565c0', sort: 3 },
];

export const INITIAL_SHIPPING_METHODS = [
  { id: 'yamato', name: 'ヤマト運輸', sort: 1, active: true },
  { id: 'sagawa', name: '佐川急便', sort: 2, active: true },
  { id: 'pickup', name: '引き取り', sort: 3, active: true },
];
