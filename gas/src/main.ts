// GAS の入口。Webアプリとして公開し、画面（PWA）からの POST を受ける。
import { createCalendarHooks } from './gas/calendar';
import { createDeps, gasPlatform } from './gas/platform';
import {
  backupSpreadsheet,
  createFirstAdmin,
  initProperties,
  installTriggers,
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
  'backupSpreadsheet',
  'installTriggers',
  'setupCalendar',
  'resyncCalendar',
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
  } catch (err) {
    console.error(err);
    return json({ ok: false, error: { code: 'SERVER_ERROR', message: 'サーバーの設定が終わっていません。管理者に連絡してください' } });
  }
  // 顧客情報などがログに出ないよう、本文はログに出さない
  return json(handle(body, deps, gasPlatform, (m) => console.error(m)));
}

export { setup, initProperties, createFirstAdmin, backupSpreadsheet, installTriggers, setupCalendar, resyncCalendar };
