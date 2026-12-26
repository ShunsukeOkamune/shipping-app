// GAS の入口。Webアプリとして公開し、画面（PWA）からの POST を受ける。
import { createCalendarHooks, createSelfCalendars } from './gas/calendar';
import { createDocStore, setupDocs } from './gas/docs';
import { createDeps, gasPlatform } from './gas/platform';
import { checkPush, pushConfig, sendPush } from './gas/push';
import {
  backupSpreadsheet,
  createFirstAdmin,
  initProperties,
  installTriggers,
  resetAdminPin,
  resyncCalendar,
  setup,
  setupCalendar,
} from './gas/setup';
import { handle } from './router';

// build.mjs がこの一覧を読み、GASのトップレベル関数として書き出す
export const GLOBALS = [
  'doGet',
  'doPost',
  'setup',
  'initProperties',
  'createFirstAdmin',
  'resetAdminPin',
  'backupSpreadsheet',
  'installTriggers',
  'setupCalendar',
  'resyncCalendar',
  'checkPush',
  'setupDocs',
];

function json(obj: unknown): GoogleAppsScript.Content.TextOutput {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** 動作確認用。ブラウザでURLを開くと応答が返る */
export function doGet(): GoogleAppsScript.Content.TextOutput {
  return json({ ok: true, data: { service: '出荷タスク管理API', env: PropertiesService.getScriptProperties().getProperty('ENV') } });
}

export function doPost(e: GoogleAppsScript.Events.DoPost): GoogleAppsScript.Content.TextOutput {
  const body = e && e.postData ? e.postData.contents : '';
  let deps;
  try {
    deps = createDeps();
    // カレンダーへの反映。失敗してもタスクの操作は止めない（handlers/tasks.ts の runHooks）
    deps.hooks = createCalendarHooks(deps.db);
    deps.selfCalendars = createSelfCalendars();
    deps.outbox = [];
    deps.push = pushConfig();
    deps.docs = createDocStore();
  } catch (err) {
    console.error(err);
    return json({ ok: false, error: { code: 'SERVER_ERROR', message: 'サーバーの設定が終わっていません。管理者に連絡してください' } });
  }
  // 顧客情報などがログに出ないよう、本文はログに出さない
  const res = handle(body, deps, gasPlatform, (m) => console.error(m));
  // スマホへの通知は、ほかの人を待たせないようロックの外で送る。送れなくても操作は成功のまま
  try {
    sendPush(deps.db, deps.outbox);
  } catch (err) {
    console.error(`通知を送れませんでした: ${err instanceof Error ? err.message : String(err)}`);
  }
  return json(res);
}

export { setup, initProperties, createFirstAdmin, resetAdminPin, backupSpreadsheet, installTriggers, setupCalendar, resyncCalendar, checkPush, setupDocs };
