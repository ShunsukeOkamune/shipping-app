// 初期設定用の関数。GASのエディタから手で実行する（docs/setup.md 参照）。
import type { Db } from '../core/deps';
import { createStaff, recoverAdminPin } from '../handlers/admin';
import { mergeDuplicateMethods } from '../handlers/devices';
import { INITIAL_DEPARTMENTS, INITIAL_SHIPPING_METHODS, OLD_SHIPPING_METHOD_NAMES, SHEETS, type SheetDef } from '../schema';
import { calendarIds, removeLeftovers, syncAllTasks } from './calendar';
import { createDb, gasCrypto, openSpreadsheet, PROP, props, requireProp } from './platform';

/** スクリプトプロパティの初期値を入れる（PIN_PEPPER は一度作ったら変えない） */
export function initProperties(): void {
  const p = props();
  if (!p.getProperty(PROP.PIN_PEPPER)) {
    p.setProperty(PROP.PIN_PEPPER, gasCrypto.randomHex(32));
    console.log('PIN_PEPPER を作成しました');
  } else {
    console.log('PIN_PEPPER はすでにあります（変更しません）');
  }
  if (!p.getProperty(PROP.ENV)) p.setProperty(PROP.ENV, 'dev');
  if (!p.getProperty(PROP.SPREADSHEET_ID)) {
    // スプレッドシートに付属するGASなら、そのスプレッドシートを自動で登録する
    const active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) {
      p.setProperty(PROP.SPREADSHEET_ID, active.getId());
      console.log(`SPREADSHEET_ID に「${active.getName()}」を設定しました`);
    } else {
      console.log('SPREADSHEET_ID を設定してください（プロジェクトの設定 → スクリプト プロパティ）');
    }
  }
}

function ensureSheet(ss: GoogleAppsScript.Spreadsheet.Spreadsheet, def: SheetDef): void {
  let sh = ss.getSheetByName(def.name);
  const cols = Object.keys(def.columns);
  if (!sh) {
    sh = ss.insertSheet(def.name);
    console.log(`シート ${def.name} を作成しました`);
  }
  // 見出しが足りなければ右に追加する（既存の列は消さない）
  const lastCol = sh.getLastColumn();
  const header = lastCol > 0 ? sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String) : [];
  const missing = cols.filter((c) => !header.includes(c));
  if (missing.length) {
    sh.getRange(1, header.length + 1, 1, missing.length).setValues([missing]);
    header.push(...missing);
  }
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, header.length).setFontWeight('bold');
  // 文字列の列は「書式なしテキスト」にする。ID や日時が数値・日付に自動変換されるのを防ぐ
  header.forEach((h, i) => {
    const t = def.columns[h];
    if (t === 's' || t === 'a') sh!.getRange(2, i + 1, sh!.getMaxRows() - 1, 1).setNumberFormat('@');
  });
}

/** まだない部門を足す（今ある部門の名前や色は変えない） */
function addDepartments(db: Db): void {
  for (const d of INITIAL_DEPARTMENTS) {
    if (db.departments.find((x) => x.id === d.id)) continue;
    db.departments.insert(d);
    console.log(`部門「${d.name}」を追加しました`);
  }
}

/** シートを作り、部門と出荷方法の初期値を入れる。何度実行しても同じ結果になる */
export function setup(): void {
  const ss = openSpreadsheet();
  for (const def of Object.values(SHEETS)) ensureSheet(ss, def);
  const sheet1 = ss.getSheetByName('シート1') || ss.getSheetByName('Sheet1');
  if (sheet1 && sheet1.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sheet1);

  const db = createDb(ss);
  addDepartments(db);
  for (const m of INITIAL_SHIPPING_METHODS) {
    const cur = db.shippingMethods.find((x) => x.id === m.id);
    if (!cur) db.shippingMethods.insert(m);
    // 以前の初期値の名前（ヤマト運輸など）のままなら、今の名前（ヤマトなど）と並び順に直す
    else if (cur.name === OLD_SHIPPING_METHOD_NAMES[m.id]) db.shippingMethods.update(m.id, { name: m.name, sort: m.sort });
  }
  for (const line of mergeDuplicateMethods(db)) console.log(line);
  console.log('セットアップが終わりました');
}

/**
 * 最初の管理者を作る。担当者が1人もいないときだけ動く。
 * スクリプトプロパティ FIRST_ADMIN_NAME に名前を入れてから実行すると、
 * 実行ログに最初のPINが1回だけ表示される。
 */
export function createFirstAdmin(): void {
  const ss = openSpreadsheet();
  const db = createDb(ss);
  if (db.staff.all().length > 0) {
    console.log('担当者がすでにいるため、何もしませんでした。追加はアプリの管理画面から行ってください');
    return;
  }
  const name = props().getProperty('FIRST_ADMIN_NAME');
  if (!name) {
    console.log('スクリプトプロパティ FIRST_ADMIN_NAME に管理者の名前を入れてから実行してください');
    return;
  }
  const deps = { db, crypto: gasCrypto, now: () => new Date(), pepper: requireProp(PROP.PIN_PEPPER) };
  const r = createStaff(deps, null, {
    name,
    departments: db.departments.all().map((d) => d.id),
    role: 'admin',
  });
  props().deleteProperty('FIRST_ADMIN_NAME');
  console.log(`管理者「${r.staff.name}」を作成しました。PIN: ${r.pin}（このPINでログインし、メモしたらこのログは閉じてください）`);
}

/**
 * 管理者がPINを忘れてログインできないとき、PINを作り直す。ほかの管理者がいるなら、アプリの管理画面から再発行するほうが早い。
 * 管理者が2人以上いるときは、スクリプトプロパティ RESET_PIN_NAME に名前を入れてから実行する。
 */
export function resetAdminPin(): void {
  const p = props();
  const deps = { db: createDb(openSpreadsheet()), crypto: gasCrypto, now: () => new Date(), pepper: requireProp(PROP.PIN_PEPPER) };
  const { names, result } = recoverAdminPin(deps, (p.getProperty('RESET_PIN_NAME') ?? '').trim());
  console.log(`接続先：${p.getProperty(PROP.ENV) === 'prod' ? '本番用' : '開発用'}`);
  if (!result) {
    console.log(`PINは変えていません。スクリプトプロパティ RESET_PIN_NAME に、次のどれか1つをそのまま入れてから実行してください：${names.join('、')}`);
    return;
  }
  p.deleteProperty('RESET_PIN_NAME');
  console.log(`管理者「${result.staff.name}」の新しいPIN: ${result.pin}（メモしたらこのログは閉じてください。前のPINとログインは使えなくなりました）`);
}

/** スプレッドシートの複製をバックアップ用フォルダに保存する（週1回のトリガーで実行） */
export function backupSpreadsheet(): void {
  const folderId = props().getProperty(PROP.BACKUP_FOLDER_ID);
  if (!folderId) {
    console.log('BACKUP_FOLDER_ID が未設定のため、バックアップしませんでした');
    return;
  }
  const file = DriveApp.getFileById(requireProp(PROP.SPREADSHEET_ID));
  const stamp = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd_HHmm');
  file.makeCopy(`${file.getName()}_バックアップ_${stamp}`, DriveApp.getFolderById(folderId));
  console.log('バックアップを保存しました');
}

const DEFAULT_APP_URL = 'https://shunsukeokamune.github.io/shipping-app/';

/** 部門カレンダーの色（作った人の画面での色。見る人はそれぞれ自分で変えられる） */
function deptColor(id: string): string | null {
  const c = { kaju: CalendarApp.Color.ORANGE, sanrin: CalendarApp.Color.GREEN, ryokka: CalendarApp.Color.SEA_BLUE, common: CalendarApp.Color.BROWN }[id];
  return c ? (c as unknown as string) : null;
}

/**
 * 部門ごとの共有カレンダー（例：「果樹 タスク管理」）を用意し、今あるタスクを載せる。何度実行しても同じ結果になる。
 * - まだない部門（INITIAL_DEPARTMENTS）をシートに足す
 * - CALENDAR_IDS にない部門のカレンダーを作って登録する（部門を増やしたら実行し直す）
 * - 部門に分ける前の1つのカレンダー（CALENDAR_ID）の予定は、部門のカレンダーに移す（古いカレンダーは手で消す）
 * - 初回はカレンダーの権限の承認画面が出る
 */
export function setupCalendar(): void {
  const p = props();
  if (!p.getProperty(PROP.APP_URL)) p.setProperty(PROP.APP_URL, DEFAULT_APP_URL);
  const ids = calendarIds();
  const dev = p.getProperty(PROP.ENV) !== 'prod';
  const db = createDb(openSpreadsheet());
  addDepartments(db);
  for (const d of db.departments.all()) {
    if (ids[d.id] && CalendarApp.getCalendarById(ids[d.id])) continue;
    const name = `${d.name} タスク管理${dev ? '（開発用）' : ''}`;
    const cal = CalendarApp.createCalendar(name, {
      timeZone: 'Asia/Tokyo',
      summary: `${d.name}部門の出荷・作業の予定。タスク管理アプリが自動で書き込みます（手で直しても、アプリで変更すると上書きされます）。`,
    });
    // 色の指定は失敗しても続ける
    try {
      const color = deptColor(d.id);
      if (color) cal.setColor(color);
    } catch (e) {
      console.log(`色を付けられませんでした（${name}）: ${e instanceof Error ? e.message : String(e)}`);
    }
    ids[d.id] = cal.getId();
    console.log(`カレンダー「${name}」を作成しました`);
  }
  p.setProperty(PROP.CALENDAR_IDS, JSON.stringify(ids));
  resyncCalendar();
  if (p.getProperty(PROP.CALENDAR_ID)) {
    console.log('部門に分ける前のカレンダー（出荷予定（開発用）など）の予定は移しました。不要ならGoogleカレンダーの設定から削除してください');
  }
}

/** すべてのタスクをカレンダーに合わせ直す（予定を手で消してしまったときなど） */
export function resyncCalendar(): void {
  const db = createDb(openSpreadsheet());
  const r = syncAllTasks(db);
  console.log(`カレンダーに反映しました（新しく載せた ${r.created}件・載せ直した ${r.updated}件・外した ${r.removed}件）`);
  if (r.failed.length) console.log(`反映できなかったタスク：${r.failed.join('、')}`);
  const left = removeLeftovers(db);
  console.log(`残っていた予定を消しました（${left.removed.length}件）${left.removed.length ? `\n${left.removed.join('\n')}` : ''}`);
  if (left.unknown.length) console.log(`タスクが見つからない予定があります（消していません）：${left.unknown.join('、')}`);
}

/** 時間主導トリガーを設定する。何度実行しても重複しない */
export function installTriggers(): void {
  for (const t of ScriptApp.getProjectTriggers()) {
    if (t.getHandlerFunction() === 'backupSpreadsheet') ScriptApp.deleteTrigger(t);
  }
  ScriptApp.newTrigger('backupSpreadsheet')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.SUNDAY)
    .atHour(3)
    .inTimezone('Asia/Tokyo')
    .create();
  console.log('毎週日曜3時のバックアップを設定しました');
}
