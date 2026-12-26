# つめチャレ！

30秒間に2択を解き続ける、Expo製の日本語チャレンジゲームです。「いちごつめ！」「島つめ！」「国旗つめ！」「色つめ！」の4モードと、全体・日別・週別・月別のオンラインランキングを提供します。

- Web: https://toyo1621.github.io/StrawberryApp/
- Rankings API: https://strawberry-rankings-api.toyo1621.workers.dev/health

## 主な機能

- 4種類のゲームモードと、島の9出題エリアを含むスコープ別ランキング
- JST基準の全体・日別・週別・月別集計
- サーバー発行の使い切りゲームセッションで検証したランキング投稿
- 端末所有者単位の公開順位と、秘密トークンで保護した全モードのスコア履歴・自己削除
- 公開済み・送信待ち・端末のみの記録を分けて表示
- iPhone/iPadを想定した縦・横レイアウト。ゲーム領域は横:縦 9:20〜4:3に収め、短い画面ではスコアと終了ボタンを1段にして解答を見やすく表示
- 公開名の通報・本人向けブロック・運営制限。公開前の条件は [MODERATION.md](./MODERATION.md) を参照
- 通信失敗時のローカル保存と、起動・復帰・Webオンライン復帰・表示中30秒ごとの自動同期。期限後は受理済み投稿の確認が可能
- オンラインランキングへの今後の送信を停止し、スコアを端末履歴だけに保存できる設定
- 公開ランキングのD1 read replication、30秒エッジキャッシュ、5分以内の障害時表示継続
- ダークモード、振動設定、動きを減らすOS設定への対応
- スクリーンリーダー向けラベル、見出し階層、選択状態、誤答通知、44px操作領域
- ローカルアセットだけで表示できる国旗と、415の有人離島画像
- 島モードの日本全国、北海道・東北、関東、中部・近畿、中国、四国、九州北部、九州南部、沖縄の出題エリア
- 島モードの全国・地方別ランキングと地域付きスコア履歴

ゲームの共通ルールは30秒、正解1点、不正解で3秒減少、時間回復を含む最長セッションは5分です。タイマーは締切時刻から再計算するため、画面が一時停止しても経過時間がずれません。詳細はアプリ内の「ルール」と [ARCHITECTURE.md](./ARCHITECTURE.md) を参照してください。

## 技術構成

- Expo 54 / React 19 / React Native 0.81 / React Native Web
- TypeScript 5.9
- Cloudflare Workers / D1
- React Native Async Storage / Expo SecureStore / Expo Crypto
- Node test runner / Playwright / axe-core / ESLint 9
- GitHub Actions / GitHub Pages / EAS Build

## セットアップ

Node.js 22を使用します。

```bash
npm ci
cp .env.example .env
npm run web
```

`.env` の `EXPO_PUBLIC_RANKINGS_API_URL` を省略した場合もプレイでき、ランキングは端末内だけに保存されます。

```bash
npm start       # Expo開発サーバー
npm run ios     # iOSシミュレーター
npm run android # Androidエミュレーター
```

## 品質チェック

```bash
npm run check            # lint、型、カバレッジ付き単体/Workerテスト、D1移行・統合、全依存監査
npm run doctor           # 固定バージョンのExpo設定・依存整合性検査
npm run test:e2e         # Chromium/Firefox/WebKit、Pixel 7、320px、axe、操作領域、性能
npm run build:native-bundles # iOS/AndroidのMetro本番バンドル
npm run check:native-build   # Hermes 2.5 MiB、各export 16 MiB、415島の予算
npm run build:web
npm run check:web-build  # 起動JS合計520 KiB、単体JS 660 KiB/raw・175 KiB/gzip、島SVG 12 MiB、全体14 MiBの予算
```

Pull Requestの `Quality` とCodeQL workflow、Pages公開ゲートが検査を実行します。循環依存・層境界・主要ファイル行数、生成済みランキング契約、機械可読プライバシー宣言、40並列cache miss、32並列の実Worker/D1読込も自動検査します。GitHub Actionsの外形監視とCloudflare Cronの心拍監視はともに15分間隔で動作し、Web、ファビコン、全4ランキング、CORS、D1、cache hit、登録・非公開履歴・削除、本番Git SHAを確認します。失敗時はGitHub Issue、Worker構造化ログ、設定済みの外部Webhookへ通知します。

## ディレクトリ

```text
src/
  assets/islands/   415件の有人離島SVG
  components/       画面と共通UI
  data/             有人離島・国旗・色のモード別データ
  domain/           純粋なゲーム・ランキングロジック
  hooks/            起動・復帰・定期同期、ナビゲーション、演出のライフサイクル
  services/         API、端末保存、キャッシュ、排他制御付き送信キュー
  gameConfig.ts     4モード共通設定
  gameRules.ts      4モードの得点・時間ルール
contracts/          API種別・期間・島地域の正本JSON
worker/
  src/              API経路、ランキング、投稿、本人データ、監視、入力検証、テスト
  migrations/       D1マイグレーション
  schema.sql         新規D1用スキーマ
e2e/                Playwright操作・アクセシビリティテスト
scripts/            検証、スモーク、移行補助
```

## 文書

- [ARCHITECTURE.md](./ARCHITECTURE.md): 構成、データフロー、業務ルール
- [API.md](./API.md): API v5のセッション、認可、応答、エラー
- [QUALITY.md](./QUALITY.md): 自動品質ゲート、性能予算、手動確認範囲
- [SECURITY.md](./SECURITY.md): 脅威モデル、入力防御、秘密情報、報告方法
- [PRIVACY.md](./PRIVACY.md): 収集データ、目的、保持、削除、外部処理者
- [OPERATIONS.md](./OPERATIONS.md): 監視、障害対応、バックアップ、復旧
- [DEPLOYMENT.md](./DEPLOYMENT.md): Worker、D1、Pages、EASの公開手順
- [RELEASE_CHECKLIST.md](./RELEASE_CHECKLIST.md): Web・iOS・Androidのリリース証跡
- [CONTRIBUTING.md](./CONTRIBUTING.md): 開発・テスト・リリース手順
- [CHANGELOG.md](./CHANGELOG.md): リリースごとの利用者・運用変更
- [DATA_SOURCES.md](./DATA_SOURCES.md): 島データの出典、制作、変換、完全性検証

## データについて

公開ランキングには入力したプレイヤー名、スコア、モード、島の出題地域、登録日時が表示されます。順位の重複排除、本人表示、履歴、削除は端末で生成した秘密トークンの所有者単位で扱い、サーバーにはSHA-256所有者ハッシュだけを保存します。マイページは各モードのオンライン最新100件と端末履歴を表示し、端末履歴は各モード通常200件までです。新しいプレイの保存時に上限を超えると端末への保存順が古い記録を削除します。既に200件を超える保存データは削らず、新しいプレイも保持します。オンライン履歴の取得だけでは端末記録を削除しません。ネイティブのトークンはSecureStore、Webではローカルストレージだけに保存し、Async Storageの未送信キューには複製しません。オンラインランキングをオフにすると今後の書込と保存待ち送信を停止し、保存待ちキューを端末から削除します。既存の公開スコアはマイページから削除できます。詳細はアプリ内のプライバシーポリシーと [PRIVACY.md](./PRIVACY.md) に記載しています。

415件の島形状SVGは、[国土地理院「地理院地図」](https://maps.gsi.go.jp/)を参照し、toyo1621がゲーム表示向けに独自制作した編集・加工物です。詳細は [DATA_SOURCES.md](./DATA_SOURCES.md) に記録しています。
