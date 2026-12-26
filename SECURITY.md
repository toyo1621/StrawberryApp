# Security

## 脆弱性の報告

公開Issueに秘密情報や再現用個人データを書かず、[GitHub Security Advisory](https://github.com/toyo1621/StrawberryApp/security/advisories/new) から非公開で報告してください。受領後3営業日以内の確認、重大度判定後の修正計画提示を目標とします。

## 保護対象と脅威

保護対象はランキングの完全性、本人履歴・削除権限、D1の可用性、利用者が入力した名前、Cloudflare資格情報です。主な脅威は、改変クライアントからの異常得点、ゲーム未実行の直接投稿、セッション再利用、連続投稿、二重送信、不正Origin、巨大・不正形式の本文、依存・CIサプライチェーン、ログや設定への秘密情報混入です。

## 実装済みの対策

- ブラウザのPOST/DELETE/OPTIONSは許可Origin以外を拒否し、Originを持たないネイティブ通信は同じ入力・頻度検証を適用
- `application/json` と2 KiB本文上限を強制。超過時の読み流しは64 KiBを超えたチャンクで中止し、本文を保持しない。本文の受信全体にも15秒の上限を設ける
- 名前のNFC正規化、Unicodeコードポイント数の上限、C0/C1制御・不可視・双方向制御・危険なHTML文字のクライアント/Worker両方での拒否
- 開始前にBearer所有者・モード・島地域へ結び付けた15分有効のUUIDゲームセッションをWorkerで発行
- モード、島地域、整数スコア、プレイ時間、成立可能な得点速度、サーバー観測経過時間をWorkerで再検証
- ゲームセッション消費とスコア挿入をD1 batchで確定し、1セッション1投稿を強制
- 投稿IDを主キーにした冪等登録と内容・所有者競合の検出
- D1のバケットをUPSERTする原子的な連投制限（ゲーム開始試行は固定1分枠で8回、スコア投稿試行は別の固定15秒枠で8回）
- IPアドレスとUser-Agentを秘密ソルト付きSHA-256にし、元データを保存せず、バケットを15分ごとのcronで削除
- UUID v4端末トークンのBearer認可。UUIDは128ビットのうち122ビットがランダムです。新しいネイティブ端末トークンはSecureStoreに保存し、新規の未送信Async Storageキューには複製しません。旧キューの扱いは `PRIVACY.md` に記載しています。D1にはSHA-256所有者ハッシュだけを保存して公開順位、履歴列挙、削除を所有者へ限定
- SQLはD1 prepared statementのbindだけで実行
- APIのCSP、HSTS、`nosniff`、frame拒否、Referrer Policy、Permissions Policy、CORS、Cache-Control
- 外部入力のリクエストIDを96文字以内の安全な文字種に制限し、不正値はサーバー生成UUIDへ置換
- 5xxでは内部詳細を返さず、リクエストID付き構造化ログを記録
- 本人マーカーはBearer所有者をprimaryで照合したprivate応答にだけ合成し、匿名応答と公開キャッシュへ保存しない
- 本番・開発依存を含むnpm監査、CodeQLのJavaScript/TypeScript解析、最低カバレッジ、実Worker/D1統合、E2Eを公開ゲートに設定
- API種別・期間・地域を正本JSONから生成し、クライアント・Worker・DB制約の不一致をCIで拒否
- 収集データ・目的・保持・処理者を `store/privacy-declarations.json` へ機械可読で固定し、追跡・広告SDKの混入とアプリ内ポリシー不一致をCIで拒否
- すべてのGitHub Actionsを公式タグの不変40桁コミットSHAへ固定し、検査スクリプトでタグ参照への後退を拒否
- Dependabotの週次更新、CODEOWNERS、必須PR品質workflowをリポジトリ内で定義。GitHub Secret Scanning、Push Protection、branch protectionはリポジトリ設定でも有効化して定期監査
- 秘密情報と生成エクスポートを `.gitignore` で除外

## 秘密情報

- `RATE_LIMIT_SALT` はWrangler secretへ16文字以上のランダム値として保存します。
- WorkerとGitHub監視の任意 `MONITOR_ALERT_WEBHOOK_URL` はそれぞれCloudflare Worker secretとGitHubのリポジトリまたは組織のActions secretへ保存し、HTTPSだけを許可します。
- `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` はGitHub `production` EnvironmentのSecretsに保存します。
- Expoの `EXPO_PUBLIC_` 変数は公開情報です。秘密鍵を置いてはいけません。
- Cloudflare API tokenは対象Worker/D1の公開に必要な最小権限とし、不要時に失効します。
- `.env*` と `.dev.vars*` はGitから除外し、`.env.example` と `.dev.vars.example` は共有用として例外にしています。除外設定は既に追跡済みのファイルや過去の履歴を消さないため、秘密情報を誤って公開した場合は値を失効・更新してから対応します。

## 依存関係

通常の変更では `npm ci` を使い、lockfileを必ずレビューします。CIの `npm run audit:high` は本番・開発依存のhigh/criticalを公開前に拒否します。脆弱な推移依存をoverrideする場合は修正版を固定し、単体、実D1統合、E2E、本番相当ビルド、Wrangler dry-runを全て実行します。

### PR #60の限定更新（2026-10-14確認）

- `shell-quote` 1.12.0は[GHSA-pqg4-j6r4-53mv](https://github.com/advisories/GHSA-pqg4-j6r4-53mv)の修正を含みます。コメント後の改行入りトークンを拒否することを回帰テストします。現在のReact DevToolsの確認できた使用箇所は`REACT_EDITOR`のparseであり、対象のquote処理へのプレイヤー入力経路は確認していません。DevTools組み込みコードはlockfile更新で置換されるものではありません。
- `sharp`のoverrideを0.35.5へ更新し、[GHSA-wq5f-xc86-pv6w](https://github.com/advisories/GHSA-wq5f-xc86-pv6w)の修正済みlibrsvg 2.63.2を読み込むことと、正常SVGの画素出力をテストします。依存経路はWrangler/Miniflareのローカル画像処理です。現在のWorkerに画像bindingやcf.image利用はありませんが、ローカル内部経路の外部露出は未検証です。
- `source-map-js`をPostCSSの許容範囲内の1.2.2へ更新し、[GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q)の不正・過大・累積offset拒否、生成コードの末尾で変換が完了することをテストします。PostCSSはこの依存を使用しますが、現在のアプリ入力から脆弱なSourceNode処理への経路は確認していません。
- Wranglerを4.147.0へ限定更新し、Miniflareのundiciを7.29.1へ更新します。旧7.29.0に対する10件のアドバイザリは監査から解消しました。Wranglerのpeer条件に合わせ、Worker型定義も前回検証済みの5.20261003.1へ固定します。Expo SDK 54、React Native 0.81.5、Expo CLI側のundici 6.28.1は維持します。

更新前のPR #60に対する監査はHigh 27件・Moderate 6件、更新後はHigh 23件・Moderate 5件です。この件数は依存元への伝播を含み、更新後の独立したアドバイザリは次の3件です。

| 残る対象 | 確認した依存・呼び出し経路 | 状態 |
| --- | --- | --- |
| [braces 3.0.3 / GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm) | Metro/Jest/patch-packageからのmicromatch依存。確認した通常マッチングはpicomatch経由 | High。公式修正版なし。PR #58の暫定パッチはこのPRに含めていません |
| [node-forge 1.4.0 / GHSA-86w9-cpqp-85rv](https://github.com/advisories/GHSA-86w9-cpqp-85rv) | Expo CLIの証明書・RSA検証。現在の設定には独自更新署名とEAS projectIdがない | High。公式修正版なし。PR #58の暫定パッチはこのPRに含めていません |
| [sprintf-js 1.0.3 / GHSA-hp3w-g68c-fv3c](https://github.com/advisories/GHSA-hp3w-g68c-fv3c) | Jest設定読込からjs-yaml/argparseの書式処理。確認した書式はツール側で定義 | Moderate。公式修正版なし。React Nativeの強制更新は行っていません |

上記3件についてプレイヤー入力から脆弱処理への経路は確認していませんが、本番バンドルからの完全な不在や到達不能の証明ではありません。監査除外とリスク受容は設定せず、独立した`dependency-audit`と集約`quality`は残るHighを拒否します。本番への反映は別途行います。

### Web改善版の確認（2026-11-25）

先行する更新ではExpo 54.0.37と監査条件を維持し、`node-forge` 1.4.3、`undici` 6.29.1 / 7.30.1の正式修正版を固定しました。その時点のローカル全依存監査はCritical 0・High 0・Moderate 16でした。Moderateは`glob`と`minimatch`の勧告および依存元への伝播でした。

2026-11-25の後続変更では対象範囲だけを[glob 14.0.2](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4)と[minimatch 11.0.1](https://github.com/advisories/GHSA-g3hv-75wg-m249)に更新しました。Expo 54.0.37と監査条件は維持しています。更新したロックファイルで `npm ci` を実行し、開発依存を含む監査は全重大度で0件でした。以前の本番やCIの結果を置き換えるものではありません。

### Expo 54.0.37 のWeb候補（未公開）

Web候補の `npm audit --json` では全深刻度0件。監査結果は変化するため、公開直前にも `npm run audit:high` と `npm ls glob --all` を確認します。既知の勧告がないことは、すべての脆弱性がないという意味ではありません。

- 旧glob 7に関連したModerate 16件は、React Nativeとcodegenの同期検索をglob 14.0.9に切り替え、旧コールバックAPIを必要とした依存元を更新して解消しました。開発用ミドルウェアはchromium-edge-launcher 2.0.1、Babelのテスト計測はtest-exclude 8.0.0を使用します。上流更新時は各固定を外し、Node 22.24.0で `npm run test:tooling` のコード生成用スキーマ、podspec列挙、同期・非同期除外、Edge探索APIの読み込みと依存監査を確認します。Edge本体の起動確認は含みません。
- Expo CLI 54.0.27 のみ tar 8.1.12 に固定しています。tar 8では展開ストリームを引数 `input` で渡すため、既存の postinstall でCLIにパッチを適用します。Node.js 22以上を使用してください。CLIがこの形式に対応したら、パッチと固定を外した新規インストールで `npm run test:tooling` の実CLI展開・名前変換と依存監査、Webビルドを確認してから撤去します。
- Miniflareのws固定は開発用Workerに限定します。上流の固定版が修正済みになったら、固定を外して `npm run test:integration` と監査を再実行します。

## 既知の限界

- CORSはブラウザ境界であり、API認証ではありません。ゲームセッション、投稿、履歴、削除は端末Bearerトークンで認可します。
- 本文の読み取り量と受信時間を制限し、途中で止まる通信への応答をローカルWorkerで検証しています。本番Cloudflare上の同様の通信は未確認です。チャンクの単位によって読み取る量は64 KiBを超えることがあり、大量の同時接続への耐性を保証するものではありません。
- 匿名ゲームなので、使い切りセッションと時間・得点上限の範囲内で改変クライアントが作る不正得点を完全には判定できません。
- WebのBearerトークンはブラウザのローカルストレージにあり、同一Originで任意JavaScriptが実行された場合は保護できません。外部実行時依存を持たず、入力をReact textとして描画してXSS面を縮小しています。
- WebのランキングAPI通信はリダイレクトを拒否し、別パスへBearerトークンを転送しないことをWebKitで検証します。試験はローカルの実HTTP応答を使い、テスト中だけCSPへサーバーのポートを追加します。ネイティブ実装でのリダイレクト挙動は実機で未確認です。
- React Native 0.81.5の標準fetchは`redirect`を処理しないため、ネイティブのランキングAPI通信にはExpo 54の`expo/fetch`を使用します。iOS・Androidの実装には拒否処理がありますが、実機での挙動はストア公開前に確認してください。ランキングAPIにCookieは送りません。
- 公開名は個人情報を書かない前提の自由入力です。メールアドレス等を入力しないようアプリ内で案内します。
- 端末トークンを失うと旧端末の所有記録を自己削除できません。所有者ハッシュ導入前の移行記録は問い合わせ対応です。
- 公開ランキングはCloudflareのエッジとD1 read replicaで処理されます。別拠点のキャッシュにより、削除反映は通常最大30秒、D1障害時は最大5分遅れる可能性があります。
- GitHub PagesではHTTPレスポンスヘッダーを細かく制御できないため、生成HTMLへCSPと`no-referrer`を注入し、スクリプトを同一オリジン、API通信を本番Workerへ限定します。`frame-ancestors`などヘッダーでのみ完全に強制できる防御はPagesの制約として残ります。
- 島SVGは国土地理院「地理院地図」を参照し、toyo1621が独自に編集・制作したデータです。出典、加工主体、利用条件へのリンク、データ指紋を `DATA_SOURCES.md` に記録します。

認証、賞品、課金を追加する場合は、現在の匿名ランキングを流用せず、本人確認、サーバー権威のゲーム進行、不正検知、削除請求の設計を改めて行います。
