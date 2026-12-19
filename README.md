# 出荷タスク管理アプリ

株式会社岡宗農園の出荷・作業タスクを管理する、スマホにインストールできるWebアプリ（PWA）。

- 何を作るか：[docs/design.md](docs/design.md)
- どう作るか・進め方：[docs/handoff.md](docs/handoff.md)
- 初期設定の手順：[docs/setup.md](docs/setup.md)
- 設計からの補足・変更：[docs/notes.md](docs/notes.md)

## 構成

| フォルダ | 中身 |
| --- | --- |
| `gas/` | サーバー側（Google Apps Script）。TypeScriptで書き、`npm run build -w gas` で `gas/dist/Code.js` にまとめてから clasp で送る |
| `gas/src/core/` | GASに依存しないロジック（PIN、権限など）。Node上でテストする |
| `gas/src/handlers/` | 各API操作の処理 |
| `gas/src/gas/` | GAS専用の部分（スプレッドシートの読み書き、初期設定の関数） |
| `gas/src/freee/` | freee販売連携（段階4で作る） |
| `web/` | 画面（Vite＋TypeScript、ライブラリなし）。GitHub Pagesで公開 |
| `docs/` | 設計書・引き継ぎ資料・手順書・確認表 |

## よく使うコマンド

```powershell
npm install            # 最初の1回（部品のインストール）
npm test               # ロジックのテスト
npm run typecheck      # 型チェック
npm run dev -w web     # 画面を手元で起動（web/.env.local の VITE_API_URL を使う）
npm run push:dev -w gas  # 開発用GASに送る
```
