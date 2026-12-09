# システム構成（イケベジ オンラインショップ）

最終更新日：2026-12-09（コミット `8ee4d84` 時点のソースコードをもとに作成）

> AIや新しい担当者が全体を短時間で把握するための設計資料です。
> 図は `docs/architecture.excalidraw`（編集用）と `docs/architecture.svg`・`docs/architecture.png`（閲覧用）にもあります。
> 資料と実装が食い違う場合は**実装が正**です。ソースを確認してから、この資料を直してください。
> 「未確認」と書いた項目は、リポジトリ内のコードや資料だけでは確かめられなかったものです。

---

## 1. システム全体の構成

米・椎茸などを販売する EC サイト（本番：`https://www.ikevege.com`）。単発購入、定期便、口コミ、紹介制度、在庫管理、外部販売先の取込を1つの Next.js アプリで提供する。

| 層 | 役割 | 実体 |
|---|---|---|
| 画面（フロントエンド） | 公開サイト・購入画面・マイページ・管理画面 | Next.js App Router（`app/`）＋ React コンポーネント |
| サーバー処理（バックエンド） | 決済、定期便、メール、口コミ、外部取込、定期実行 | Next.js Route Handlers（`app/api/**/route.ts`） |
| データ | DB、ログイン、画像 | Supabase（PostgreSQL・Auth・Storage） |
| 外部サービス | 決済、メール、解析など | Stripe、Brevo、Resend、GA4、Vercel Analytics、zipcloud、note RSS、Google ログイン |
| ホスティング | ビルド・公開・Cron | Vercel（プロジェクト `honma-nextjs`） |

利用者は3種類：

- お客様：閲覧、購入（ログイン必須）、定期便の管理、口コミ投稿
- スタッフ：`/admin` で運営（ログインし、`profiles.is_admin` で判定）
- 外部販売シート：Google スプレッドシートと GAS から `/api/external-sheet-sync` に送信（本番稼働は未確認）

---

## 2. 技術スタック

| 分類 | 内容（`package.json` より） |
|---|---|
| フレームワーク | Next.js 14.2（App Router）、React 18.2、TypeScript 5.8 |
| スタイル | Tailwind CSS 4（`@tailwindcss/postcss`）、`app/globals.css` |
| UI補助 | lucide-react（アイコン）、GSAP（アニメーション） |
| DB・認証 | `@supabase/supabase-js` 2.x（ブラウザでは anon キー、サーバーでは service_role） |
| 決済 | `stripe`（サーバー）、`@stripe/stripe-js`・`@stripe/react-stripe-js`（カード入力 UI） |
| メール | Brevo（REST API を `lib/brevo.ts` から呼ぶ。テンプレート送信）、Resend（`lib/resend.ts`。管理画面の一括メール）、`@react-email/render` |
| 帳票 | exceljs（ヤマト運輸の発送用 Excel 出力：`lib/yamato*.ts`） |
| 解析 | GA4（`app/layout.tsx` で gtag を読み込む）、`@vercel/analytics` |
| テスト | Vitest 3＋Testing Library＋jsdom（`tests/`）。一部は SQL を使い捨ての PostgreSQL で検証する |
| ホスティング | Vercel（`vercel.json`：リダイレクト、CSP ヘッダー、Cron） |

コマンド：`npm run dev`（ポート 3018）、`npm run build`、`npm test`、`npx tsc --noEmit`

---

## 3. ディレクトリ構造と役割

```
honma_nextjs/
├─ app/                    Next.js App Router
│  ├─ layout.tsx           全体レイアウト（GA4、Vercel Analytics）
│  ├─ (main)/              公開サイト（トップ、products、collections、blog、reviews、
│  │                        checkout、mypage、account、faq、contact、about、legal など）
│  ├─ admin/               管理画面のルート（中身は /admin/*.tsx を読み込む）
│  ├─ api/                 サーバー処理（Route Handlers）。詳細は 4 章
│  ├─ google-merchant.xml/ Google Merchant 向け商品フィード
│  ├─ robots.ts, sitemap.ts
├─ admin/                  管理画面の画面本体（Orders、ProductEditor、InventoryWorkspace、
│                           Subscriptions、Reviews、Analytics、ReferralSales など）
├─ components/             公開サイトの部品（Header、Footer、CustomerReviews、AuthForm、
│                           home/、product/、about/、rice-keep/、start-set/）
├─ hooks/                  useAdmin（管理者判定）、useProducts、useReviewAccess
├─ providers/              CartProvider（カートの状態）
├─ lib/                    業務ロジック・外部連携
│  ├─ supabase.ts          ブラウザ用 Supabase クライアント
│  ├─ brevo.ts, resend.ts, bankTransferEmail.ts   メール送信
│  ├─ stripePaymentMethod.ts, riceShippingCoupon.ts, shippingRates.ts  決済・送料・クーポン
│  ├─ subscription*.ts, deferredSubscriptionGroups.ts  定期便
│  ├─ kgInventory*.ts, inventory*.ts, shiitakeBaseline.ts  在庫
│  ├─ externalOrder*.ts, externalSheetIngestion.ts  外部販売シート
│  ├─ referral*.ts, customerReferrers.ts  紹介制度
│  ├─ storeAnalytics.ts, loadStoreAnalytics.ts, analytics.ts  分析・GA4 イベント
│  └─ yamato*.ts           ヤマト運輸の発送データ出力
├─ data/                   静的データ（products.ts、testimonials.ts）
├─ public/                 画像・動画・OGP
├─ tests/                  Vitest のテストと SQL の検証用スクリプト
├─ scripts/                GAS（external-sheet-sync.gs）、SQL プレビュー、DB テスト用シェル
├─ supabase_schema.sql     初期スキーマ（RLS を含む）
├─ migration_*.sql         追加の DB 変更（約50本。Supabase に手作業で適用）
├─ middleware.ts           /admin を対象とするが、Basic 認証は無効化済み（素通し）
├─ vercel.json             リダイレクト、CSP、Cron
├─ next.config.mjs         画像ドメイン、/ambassador → /join-us のリダイレクト
├─ types.ts                共通の型
└─ docs/                   設計資料・作業記録（引き継ぎ.md、各機能の設計メモ）
```

---

## 4. フロントエンドとバックエンドの関係

データの読み書きには2つの経路がある。

1. **画面 → Supabase（直接）**
   ブラウザで anon キーを使い、商品、ブログ、口コミ、自分の注文などを読み書きする。アクセス範囲は RLS（行単位のアクセス制御）で制限する。管理画面も、管理者の RLS で直接読み書きする部分が多い。
2. **画面 → `/api/*` → Supabase・外部サービス**
   秘密鍵が必要な処理（Stripe、メール、service_role 権限での更新、Cron）は API を通す。

主な API（`app/api/`）：

| グループ | ルート | 内容 |
|---|---|---|
| 注文・決済 | `create-payment-intent`, `create-setup-intent`, `stripe-webhook`, `start-set-eligibility`, `expire-bank-transfers` | PaymentIntent の作成。Webhook で支払済への更新、在庫の減算、確認メール、銀行振込の期限処理を行う |
| 定期便 | `create-subscription`, `skip-subscription`, `cancel-subscription`, `update-subscription-{interval,product,address}`, `update-payment-method`, `sync-subscription`, `apply-subscription-changes`, `subscription-gift-eligibility`, `subscription-product-info` | Stripe Subscription と `subscriptions` テーブルの同期 |
| 口コミ・紹介 | `reviews`, `review-invitations`, `track-referral` | 口コミ投稿（購入済みの会員のみ）、口コミ依頼メール、紹介コードの記録 |
| メール・問い合わせ | `inquiry-notify`, `send-email`, `admin/send-shipping-email` | Brevo と Resend で送信 |
| 管理 | `admin/cancel-subscription`, `admin/cleanup-incomplete-subscriptions`, `admin/referral-entry`, `admin/shiitake-baseline`, `fetch-note-articles` | 管理画面から呼ぶ |
| 外部取込 | `external-sheet-sync` | GAS からの送信を取込待ちデータとして保存（販売元ごとのトークンで認証） |

Cron（`vercel.json`。時刻は UTC。括弧内は日本時間）：

- `/api/review-invitations`：毎日 09:00（18:00）
- `/api/expire-bank-transfers`：毎日 15:00（0:00）
- `/api/apply-subscription-changes`：毎日 15:00（0:00）

Cron は `CRON_SECRET` による Bearer 認証で保護している。

---

## 5. データベース構造（Supabase / PostgreSQL）

テーブル一覧は `supabase_schema.sql` と `migration_*.sql`、およびコード中の `.from()` から抽出した。本番 DB の実際の構成とは照合していない（未確認）。

| 用途 | 主なテーブル |
|---|---|
| 商品・配送・クーポン | `products`, `shipping_methods`, `product_shipping_methods`, `coupons`, `coupon_products` |
| 注文・決済 | `orders`, `order_items`, `stripe_webhook_events`（Webhook の重複防止）, `email_logs` |
| 会員・顧客 | `profiles`（`is_admin` を含む）, `customers`, `customer_sns_accounts`, `customer_referrers`, `event_mile_transactions` |
| 定期便 | `subscriptions`, `subscription_cancellation_surveys`, `kg_contract_plans`, `kg_delivery_slots`, `kg_harvest_rules`, `kg_product_specs` |
| 口コミ・問い合わせ・ブログ | `reviews`（`helpful_count` を含む）, `review_invitations`, `inquiries`, `blog_articles` |
| 在庫・外部販売 | `inventory_seasons`, `inventory_varieties`, `inventory_external_sales`, `shiitake_stock_entries`, `shiitake_stock_baselines`, `shiitake_stock_baseline_history`, `kg_movements`, `kg_item_snapshots`, `kg_raw_baselines`, `kg_legacy_reviews`, `kg_auto_mapping_batches`, `external_sheet_snapshots`, `external_sheet_snapshot_history`, `external_order_records`, `external_order_approval_history` |
| 分析・紹介 | `analytics_yearly_targets`, `referral_manual_sales`, `referral_refunds` |

主なつながり：

- `orders.auth_user_id` → `auth.users.id`（ログインした会員の注文）
- `order_items.order_id` → `orders.id`（注文 1 件に明細が複数）
- `subscriptions` は会員と Stripe Subscription に対応する
- `coupon_products` は `coupons` と `products` をつなぐ
- `reviews` の投稿は「会員」かつ「支払済で取消されていない注文がある」場合のみ許可（RPC `can_write_customer_review`）

Storage バケット：`product-images`（商品画像）、`review-images`（口コミの写真。非公開）

DB 内の関数（RPC）の例：`decrement_product_stock`, `get_coupon_by_code`, `increment_coupon_usage`, `record_order_coupon_usage`, `reserve_bank_transfer_order`, `release_bank_transfer_order`, `claim_review_invitations`, `prepare_review_invitation`, `mark_review_helpful`, `can_write_customer_review`, `ingest_external_sheet_snapshot`, `approve_external_order`, `kg_record_movement`, `kg_report`, `record_referral_sale_or_refund`, `admin_manage_referrer`, `save_shiitake_stock_baseline`

---

## 6. 外部APIとの連携

| サービス | 用途 | 呼び出し元 | 必要な設定（環境変数名のみ。値は書かない） |
|---|---|---|---|
| Stripe | カード決済、銀行振込、定期課金、Webhook | `app/api/*`（サーバー）、`/checkout`（Stripe Elements） | `STRIPE_SECRET_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `ENABLE_STRIPE_BANK_TRANSFER`, `STRIPE_WEBHOOK_SECRET`（Webhook の署名検証） |
| Supabase | DB、Auth、Storage | 画面とAPIの両方 | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` |
| Google ログイン | OAuth ログイン | `components/AuthForm.tsx`（Supabase Auth 経由） | Supabase 側で設定（`SUPABASE_OAUTH_SETUP.md`） |
| Brevo | 注文確認、銀行振込の案内、発送通知、問い合わせ通知、口コミ依頼 | `lib/brevo.ts`、`stripe-webhook` ほか | `BREVO_API_KEY`, `BREVO_*_TEMPLATE_ID`, `BREVO_FROM_*`。メール本文は Brevo のテンプレートで管理 |
| Resend | 管理画面からの一括メール | `lib/resend.ts` → `/api/send-email` | `RESEND_API_KEY`, `RESEND_FROM_EMAIL`（送信元ドメインの設定状況は未確認） |
| GA4 / Vercel Analytics | アクセスと購入の計測 | `app/layout.tsx`, `lib/analytics.ts` | `NEXT_PUBLIC_GA_MEASUREMENT_ID` |
| zipcloud | 郵便番号から住所を自動入力 | `/checkout`, `/mypage`（ブラウザから直接） | なし |
| note | RSS からブログ記事を取込 | `/api/fetch-note-articles` | なし |
| Google スプレッドシート＋GAS | 外部販売先の注文を取込 | `scripts/gas/external-sheet-sync.gs` → `/api/external-sheet-sync` | `EXTERNAL_SHEET_SYNC_ENABLED`, `EXTERNAL_SHEET_TOKEN_*`（本番稼働は未確認） |

CSP（`vercel.json`）で許可している外部接続先は Supabase、Stripe、zipcloud、Google Analytics、YouTube（iframe）。

---

## 7. 主要な業務フロー

### 7.1 単発購入（カード）
1. お客様が商品をカートに入れ、`/checkout` へ進む（ログイン必須）。
2. 画面が `/api/create-payment-intent` を呼び、Stripe の PaymentIntent を作る。
3. カード番号は Stripe Elements から Stripe に直接送る。注文は `orders` に支払い待ちで保存する。
4. Stripe が `/api/stripe-webhook`（`payment_intent.succeeded`）を呼ぶ。
5. Webhook の処理で注文を支払済にし、`decrement_product_stock` で在庫を減らし、クーポンの利用を記録し、Brevo で確認メールを送る。
6. スタッフが管理画面で発送データ（ヤマト用 Excel）を出力し、発送通知メールを送る。
7. 予定日になると、Cron（`review-invitations`）が口コミ依頼メールを送る。
8. お客様が `/reviews/new` から投稿する（購入済みの会員のみ）。

### 7.2 銀行振込
`reserve_bank_transfer_order` で在庫を確保して案内メールを送る。入金は Stripe Webhook で反映する。期限が切れた分は Cron（`expire-bank-transfers`）で取り消す（`release_bank_transfer_order`）。

### 7.3 定期便
`/api/create-subscription` で Stripe Subscription と `subscriptions` を作る。マイページからスキップ、周期・商品・住所の変更、解約ができる（解約時はアンケートあり）。予約された変更は Cron（`apply-subscription-changes`）で反映する。Stripe の `customer.subscription.*` イベントで同期する。

### 7.4 紹介制度
`/api/track-referral` で紹介コードを記録する。管理画面で紹介者の管理、手入力の売上、返金、月次集計を扱う。

### 7.5 外部販売シートの取込
GAS が `/api/external-sheet-sync` に送信し、`external_sheet_snapshots` に取込待ちとして保存する。管理画面で確認・承認すると `external_order_records` と在庫・紹介の集計に反映される。

### 7.6 デプロイ・DB変更
1. 開発用の Mac（`/Volumes/NY33_work/Codex/honma_nextjs`）で変更し、テストを実行する。
2. GitHub（`nino-0813/honma_nextjs` の `main`）へ push する。
3. Vercel がビルドして公開する。push で自動デプロイされる設定かどうかは**未確認**（リポジトリ内に記述がない）。
4. DB の変更は `migration_*.sql` を Supabase に手作業で適用する。アプリより先に SQL を適用する運用。本番への適用状況は `docs/引き継ぎ.md` を参照。

---

## 8. Mermaid によるシステム構成図

```mermaid
flowchart LR
  subgraph Users["使う人"]
    C["お客様"]
    S["スタッフ（管理者）"]
    X["外部販売シート＋GAS"]
  end

  subgraph Front["画面（Next.js / ブラウザ）"]
    PUB["公開サイト app/(main)"]
    CHK["購入画面 /checkout"]
    MY["マイページ /mypage"]
    ADM["管理画面 /admin"]
  end

  subgraph API["サーバー処理（app/api）"]
    PAY["注文・決済<br/>create-payment-intent / stripe-webhook"]
    SUB["定期便<br/>create/skip/cancel/update-subscription"]
    REV["口コミ・紹介<br/>reviews / review-invitations / track-referral"]
    MAIL["メール・問い合わせ<br/>inquiry-notify / send-email"]
    EXT["external-sheet-sync"]
    CRON["Vercel Cron（毎日）"]
  end

  subgraph SB["Supabase"]
    DB[("PostgreSQL<br/>orders / products / subscriptions / reviews ほか")]
    AUTH["Auth（メール / Google）"]
    ST["Storage<br/>product-images / review-images"]
  end

  subgraph Ext["外部サービス"]
    STRIPE["Stripe"]
    BREVO["Brevo"]
    RESEND["Resend"]
    GA["GA4 / Vercel Analytics"]
    ZIP["zipcloud"]
    NOTE["note RSS"]
  end

  C --> PUB & CHK & MY
  S --> ADM
  X --> EXT

  PUB & CHK & MY & ADM -- "anonキー＋RLS" --> DB
  PUB & CHK & MY & ADM --> AUTH
  CHK --> PAY
  CHK -. "カード情報" .-> STRIPE
  MY --> SUB
  PUB --> REV
  ADM --> MAIL
  PUB -.-> GA
  CHK -.-> ZIP

  PAY <--> STRIPE
  SUB <--> STRIPE
  PAY --> BREVO
  REV --> BREVO
  MAIL --> BREVO & RESEND
  ADM --> NOTE
  CRON --> REV & PAY & SUB
  PAY & SUB & REV & MAIL & EXT -- "service_role" --> DB
  REV --> ST

  subgraph Deploy["デプロイ"]
    DEV["開発用Mac"] --> GH["GitHub main"] -. "自動？（未確認）" .-> VC["Vercel"] --> WWW["www.ikevege.com"]
    DEV -. "SQLを手作業で適用" .-> DB
  end
```

---

## 9. 未確認事項

- GitHub から Vercel への自動デプロイの設定
- 本番 DB に適用済みの `migration_*.sql` の範囲、および本番のテーブル構成が SQL ファイルと一致するか
- Brevo のメールテンプレートの内容
- 外部シート連携（GAS）の本番稼働（`docs/external-sheet-sync-setup.md` では未実施と記載）
- Resend の送信元ドメインの設定
- 管理画面の保護は、ログインと `profiles.is_admin` および RLS による。`middleware.ts` の Basic 認証は無効化済み

## 10. 更新ルール

- システム構成（画面、API、テーブル、外部連携、デプロイ）を変えたら、この資料と `docs/architecture.excalidraw` / `.svg` / `.png` を更新し、最終更新日を書き換える。
- API キー、トークン、パスワード、個人情報は書かない。環境変数は名前だけを書く。
