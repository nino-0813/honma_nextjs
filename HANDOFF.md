# イケベジEC・旧フロントの引き継ぎ

基準確認日 2026-11-30 JST。コードの既定ブランチ `main` は確認時点で [`1bf0f435`](https://github.com/nino-0813/honma_nextjs/commit/1bf0f4350dfdeae653f930189fbaeb043d591b40)。

MacBook ProとMac miniは共通の [`HANDOFF.md`](https://github.com/nino-0813/honma_nextjs/blob/docs/codex-handoff/HANDOFF.md) を使います。

## 目的と現在の状態

佐渡産の米を扱うECサイトと、注文・在庫・顧客の管理画面です。Next.js、TypeScript、Supabase、Stripeを使用します。

現在の共有 `main` には、初回発送日ごとの定期便契約、発送単位の送料計算、ヤマトB2向けExcel出力があります。共有ブランチは `feature/frontend-renewal-next`（`69a913ce`）と旧フロント `feature/frontend-renewal`（`ba036d14`）があります。

## 次の作業

通常のEC作業は最新 `main` を基準にします。定期便を変更するときはStripeのテスト環境で初回発送日が異なる購入、Webhook再送と継続請求を確認します。配送ではヤマトB2での取込確認が残っています。

## 起動・検証

`npm ci`、`npm run dev`、`npm test`、`npm run build`。検証用の設定と運用は既存資料を参照します。

- [セットアップ](README.md)
- [定期便仕様](docs/subscription-start-groups.md)
- [ヤマト出力](docs/yamato-excel-export.md)

## Macを切り替えるとき

1. **着手前**に `git status --short --branch` で作業ツリーを確認し、下の手順でGitHubの最新の引き継ぎを読みます。作業するコードのブランチ、先端コミット、更新する項目を確認します。担当と作業中の項目が重なる場合は、作業を分けてから開始します。
2. **作業中**は、別のMacから続ける可能性のある差分を、案件の共有ルールに沿って作業ブランチへコミット・プッシュします。共有したブランチ名とコミットIDを残します。手元にしかない差分や素材は作業元のMacを記録し、共有待ちと明記します。
3. **終了・中断時**に `docs/codex-handoff` の最新版を再取得し、このファイルに完了・検証結果・続きの1手・コードの参照先を反映します。別々の作業は項目を分けて同じファイルに記録し、変更箇所が重なった場合は両方の記録を照合して統合します。
4. 文書をコミットして `docs/codex-handoff` へプッシュし、GitHub上で確認します。先に他の更新が入ってプッシュが拒否されたら、最新版を取り直して両方の変更を統合してから再試行します。強制プッシュは使いません。

このリポジトリには公開できる進捗だけを記載します。未公開の進捗や素材は承認済みの非公開保管先を使います。会話原文と秘密値はGitに含めません。

### コードの作業ブランチから読む

リポジトリのルートで次を実行すると、作業ブランチを切り替えずに読めます。

```bash
git fetch origin refs/heads/docs/codex-handoff:refs/remotes/origin/docs/codex-handoff &&
  git show refs/remotes/origin/docs/codex-handoff:HANDOFF.md
```

## 今後の更新

更新日時（JST）、作業したMac、項目、状態（作業中・共有待ち・確認待ち・完了）、コードのブランチとコミット、検証結果、次の1手を記録します。共通の進捗欄を更新し、必要な判断と理由は残します。
