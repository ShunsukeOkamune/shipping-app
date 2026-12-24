// 未確認のお知らせの数。上の帯の「お知らせ」に印を出す。数は一覧を読むたびにサーバーから届く。
import { call } from './api';
import { h } from './ui';

let unread = 0;
let badge: HTMLElement | null = null;

function draw(): void {
  if (!badge) return;
  badge.hidden = unread === 0;
  badge.textContent = unread > 99 ? '99+' : String(unread);
}

export function setUnread(n: number | undefined): void {
  if (n === undefined) return;
  unread = n;
  draw();
}

export function noticeLink(active: boolean): HTMLElement {
  badge = h('span', { class: 'bell-count' });
  draw();
  return h('a', { href: '#/notices', class: `nav-link bell${active ? ' active' : ''}`, 'aria-label': 'お知らせ' }, h('span', { 'aria-hidden': 'true' }, '🔔'), badge);
}

/** タスクの詳細を開いたら、そのタスクのお知らせを確認済みにする */
export const readTaskNotices = (taskId: string): Promise<void> => read({ taskId });

/** ヘルプの「不具合・要望」を開いたら、そのお知らせを確認済みにする */
export const readFeedbackNotices = (): Promise<void> => read({ feedback: true });

async function read(target: { taskId: string } | { feedback: true }): Promise<void> {
  if (!unread) return;
  try {
    setUnread((await call<{ unread: number }>('notices.read', target, { write: true })).unread);
  } catch {
    // 確認済みにできなくても、次に開いたときに確認済みになる
  }
}
