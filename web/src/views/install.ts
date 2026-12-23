// ホーム画面への追加の案内。iPhoneはホーム画面に追加しないと通知が届かないため、初回に案内する。
import { NS } from '../ns';
import { h } from '../ui';

const DISMISS_KEY = `${NS}installGuideDismissed`;

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e as BeforeInstallPromptEvent;
});

export function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function isIOS(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function installGuide(): HTMLElement | null {
  if (isStandalone() || localStorage.getItem(DISMISS_KEY)) return null;

  const box: HTMLElement = h(
    'div',
    { class: 'card install' },
    h('h2', {}, 'ホーム画面に追加してください'),
    isIOS()
      ? h(
          'ol',
          {},
          h('li', {}, 'Safariで開いていることを確認します（ほかのアプリの中のブラウザでは追加できません）'),
          h('li', {}, '画面下の共有ボタン（四角から上向きの矢印）を押します'),
          h('li', {}, '「ホーム画面に追加」を選び、「追加」を押します'),
          h('li', {}, '次からはホーム画面の「タスク管理」から開いてください。通知もこの方法で開いたときだけ届きます'),
        )
      : h(
          'div',
          {},
          h('p', {}, 'アプリのように起動できるようになります。'),
          h(
            'button',
            {
              class: 'btn primary',
              onclick: async () => {
                if (deferredPrompt) {
                  await deferredPrompt.prompt();
                  deferredPrompt = null;
                } else {
                  alert('ブラウザのメニュー（︙）から「ホーム画面に追加」または「アプリをインストール」を選んでください。');
                }
              },
            },
            'ホーム画面に追加',
          ),
        ),
    h(
      'button',
      {
        class: 'btn link',
        onclick: () => {
          localStorage.setItem(DISMISS_KEY, '1');
          box.remove();
        },
      },
      'この案内を閉じる',
    ),
  );
  return box;
}
