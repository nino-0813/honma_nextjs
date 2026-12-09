# honma_nextjs（イケベジ オンラインショップ）作業ルール

## 設計資料

- システム全体の設計資料
  - `docs/architecture.md`：構成、技術スタック、ディレクトリ、DB、外部API、業務フロー、Mermaid図
  - `docs/architecture.excalidraw`：構成図（編集用）
  - `docs/architecture.svg`・`docs/architecture.png`：構成図（閲覧用）
- 機能ごとの設計メモは `docs/` にあり、作業記録は `docs/引き継ぎ.md` にある。

## 設計資料に関するルール

1. 開発時は関連する設計資料を参照する。着手前に `docs/architecture.md` と、該当機能の `docs/*.md` を読む。
2. システム構成（画面、API、テーブル、外部連携、デプロイ、Cron など）を変更した場合は、設計資料も更新する。`docs/architecture.md` の最終更新日を書き換え、必要に応じて構成図（`.excalidraw` / `.svg` / `.png`）も直す。
3. 設計資料と実装に差異がある場合は、実装（ソースコード、SQL、`vercel.json` など）を確認し、実装を正として判断する。差異は設計資料に反映するか、作業記録に残す。
4. APIキー、トークン、パスワード、個人情報などの機密情報は、設計資料や作業記録に記載しない。環境変数は名前だけを書く。
