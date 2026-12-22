# 初期設定の手順（段階1）

開発用と本番用で、同じ手順を2回行う（スプレッドシートもGASも別々に作る）。まず開発用だけ作って試し、問題なければ本番用を作る。

> 用語：**スクリプトプロパティ**＝GASに保存する設定値。パスワードのような秘密の値もここに置き、GitHubには入れない。

## 0. 事前に必要なもの

- 代表の会社ドメインのGoogleアカウント（2段階認証と再設定用の電話番号を設定済み）
- GitHubのアカウントと、非公開リポジトリ
- このPCに Git と Node.js（インストール済み）

## 1. clasp にログインする（最初の1回だけ）

clasp は、手元のプログラムをGASに送る道具。PowerShellで次を実行すると、ブラウザが開くので**会社のGoogleアカウント**でログインして許可する。

```powershell
cd C:\dev\shipping-app\gas
npx clasp login
```

あわせて https://script.google.com/home/usersettings を開き、「Google Apps Script API」を**オン**にする（clasp が動くために必要）。

## 2. スプレッドシートとGASプロジェクトを作り、プログラムを送る

次のコマンドで、会社のドライブに「出荷管理（開発用）」のスプレッドシートと、それに付属するGASが同時にできる。

```powershell
cd C:\dev\shipping-app\gas
npm run build
npx clasp create --type sheets --title "出荷管理（開発用）" --rootDir dist
```

できた `.clasp.json` の名前を `.clasp.dev.json` に変える（本番用なら `.clasp.prod.json`）。

```powershell
npm run push:dev
```

- スプレッドシートはスタッフには共有しない（奥さまだけ編集者として共有する）。
- バックアップ用のフォルダをドライブに作り、URLの `/folders/` の後ろの文字列（**フォルダID**）をメモする。

## 3. スクリプトプロパティを設定し、初期設定の関数を実行する

1. https://script.google.com で「出荷管理（開発用）」を開く（スプレッドシートの「拡張機能」→「Apps Script」からでも開ける）。
2. 左の歯車（プロジェクトの設定）→ 一番下の「スクリプト プロパティ」で次を追加する。`SPREADSHEET_ID` は `initProperties` が自動で入れる。

| プロパティ | 値 |
| --- | --- |
| `BACKUP_FOLDER_ID` | 手順2のフォルダID（後からでもよい） |
| `ENV` | 開発用は `dev`、本番用は `prod` |
| `FIRST_ADMIN_NAME` | 最初の管理者の名前（例：岡宗 俊介） |

3. エディタに戻り、上の関数の選択欄で次の順に選んで「実行」する。初回は許可を求められるので、会社のアカウントで許可する。
   1. `initProperties`（PINの暗号化用の鍵 `PIN_PEPPER` を自動で作る。**この値は後から変えない**。変えると全員のPINが使えなくなる）
   2. `setup`（シートと、部門・出荷方法の初期値を作る）
   3. `createFirstAdmin`（最初の管理者を作る。**実行ログにPINが1回だけ表示される**のでメモする）
   4. `installTriggers`（毎週日曜3時のバックアップを設定する）

## 4. Webアプリとして公開する

1. エディタ右上の「デプロイ」→「新しいデプロイ」。
2. 種類は「ウェブアプリ」。
   - 次のユーザーとして実行：**自分**
   - アクセスできるユーザー：**全員**
3. 「デプロイ」を押し、表示された **ウェブアプリのURL**（`https://script.google.com/macros/s/…/exec`）をメモする。
4. ブラウザでそのURLを開き、`{"ok":true,…}` と表示されれば成功。

> プログラムを直したあとは、`npm run push:dev` のあと「デプロイを管理」→ 鉛筆マーク → バージョン「新しいバージョン」で更新する。URLは変わらない。

## 5. 画面を手元で試す

`web/.env.local` を作り、次の1行を書く（URLは手順4のもの）。

```
VITE_API_URL=https://script.google.com/macros/s/…/exec
```

```powershell
cd C:\dev\shipping-app
npm run dev -w web
```

表示された `http://localhost:5173` を開く。`VITE_API_URL=mock` にすると、GASなしで画面だけ試せる（データはそのブラウザの中だけ）。

## 6. GitHub につなぎ、GitHub Pages で公開する

1. GitHubで非公開リポジトリを作る（例：`shipping-app`）。READMEなどは追加しない。
2. 手元からつなぐ（URLは作ったリポジトリのもの）。作業用のブランチ（例：`stage1/foundation`）は、確認が終わってから main に取り込む。この作業はClaude Codeに頼んでもよい。

```powershell
cd C:\dev\shipping-app
git remote add origin https://github.com/アカウント名/shipping-app.git
git push -u origin main
```

3. リポジトリの **Settings → Pages** で、Source を **GitHub Actions** にする。
   - 非公開リポジトリで GitHub Pages を使うには、GitHub の有料プラン（Pro など）が必要。無料のままにする場合はリポジトリを公開にするか、別の公開方法を検討する（コードに秘密の値は入っていない）。
4. **Settings → Secrets and variables → Actions → Variables** で、`API_URL` に**本番用**のウェブアプリのURLを入れる。
5. **Actions** タブで「画面をGitHub Pagesに公開」を実行する。終わると `https://アカウント名.github.io/shipping-app/` で開ける。

## 7. スマホで確認する

`docs/test-checklist-stage1.md` の確認表に沿って試す。

## 8. 共有カレンダーにつなぐ（段階2）

1. 最新のプログラムを送ったあと、GASのエディタで関数 `setupCalendar` を選んで「実行」する。
   - 初回は **カレンダーの権限** の許可を求められるので、会社のアカウントで許可する（「このアプリは Google で確認されていません」と出たら「詳細」→「（安全ではないページ）に移動」）。
   - 部門ごとのカレンダー「果樹 出荷予定」「山林 出荷予定」「緑化 出荷予定」（`ENV` が `dev` なら名前の後ろに「（開発用）」）を作り、スクリプトプロパティ `CALENDAR_IDS` に登録する。すでにある部門のカレンダーはそのまま使う。部門を増やしたら実行し直す。
   - アプリのURL `APP_URL` が空なら、GitHub Pages のURLを入れる（予定の説明欄に詳細画面へのリンクを載せるため）。
   - 今あるタスク（予定日が60日前以降のもの）をカレンダーに載せる。実行ログに件数が出る。
2. 許可が済んでから、Webアプリのデプロイを新しいバージョンに更新する（許可より前に更新すると、アプリが動かなくなることがある）。
3. スタッフには、必要な部門のカレンダーごとに「設定と共有」→「特定のユーザーまたはグループと共有する」で **「予定の表示（すべての予定の詳細）」** の権限だけを渡す。編集権限は渡さない（予定はアプリが書き込む）。見る人は、自分のGoogleカレンダーで部門ごとに色を変えたり、表示・非表示を切り替えたりできる。
4. カレンダーの予定を手で消してしまったときは、関数 `resyncCalendar` を実行すると載せ直せる。削除したのに残っている予定も、これで片付く。

## 9. 本番用に切り替える（段階2の試運転の前。2026-12-21）

本番用のスプレッドシート「出荷管理」とGASは Claude Code が `clasp create` で作り、プログラムも送ってある（`gas/.clasp.prod.json`）。

1. https://script.google.com で「出荷管理」（開発用でない方）を開き、手順3と同じくスクリプトプロパティを入れる。`ENV` は `prod`、`FIRST_ADMIN_NAME` は本番の最初の管理者の名前。
2. 関数を順に実行して許可する：`initProperties` → `setup` → `createFirstAdmin`（PINをメモ）→ `installTriggers` → `setupCalendar`。カレンダーは「果樹 出荷予定」など（開発用の付かない名前）が3つできる。
3. 許可が済んだら Claude Code が本番のウェブアプリを公開し（`npm run deploy:prod`）、リポジトリの変数 `API_URL` を本番の /exec に替える。
   - 開発用の画面は `https://shunsukeokamune.github.io/shipping-app/dev/`（変数 `API_URL_DEV`）。上に黄色の「開発用」の印が出る。
   - 本番と開発用は、同じスマホで開いてもログインや保存分が混ざらない。今の画面（本番に切り替わる方）は、切り替えた日に一度ログインし直しになる。
4. 開発用GASのスクリプトプロパティ `APP_URL` を `…/shipping-app/dev/` に直す（開発用カレンダーの予定から開く先を開発用の画面にするため）。
5. 本番のアプリに管理者でログインし、担当者の登録・出荷方法の初期値・現場モニター端末の登録をする。カレンダーはスタッフに「予定の表示（すべての予定の詳細）」だけで共有する（手順8の3）。