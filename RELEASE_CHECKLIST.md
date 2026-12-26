# Release Checklist

この文書はWeb、iOS、Androidの公開判定と外部証拠を同じ形式で残すためのテンプレートです。自動検査の成功は、実機支援技術、署名資格情報、ストア審査の代替にはなりません。

## Release record

| Field | Value |
| --- | --- |
| Version / build | `<version> / <build>` |
| Git commit | `<40-character SHA>` |
| Date (JST) | `<YYYY-MM-DD>` |
| Operator | `<name>` |
| Rollback commit | `<40-character SHA>` |

## Automated gates

- [ ] Node.js 22で `npm ci` と `npm run check` が成功
- [ ] `npm run doctor`、`npm run test:e2e`、`npm run test:e2e:ranking` が成功
- [ ] コミット対象の `ios/`・`android/` の有無を確認し、ネイティブフォルダを含める場合はExpo設定との同期方法とDoctorの警告を解決した
- [ ] ネイティブを公開する場合、`npm run build:native-bundles` と `npm run check:native-build` が成功
- [ ] `npm run build:web` と `npm run check:web-build` が成功
- [ ] Worker dry-run、全D1 migration、クエリ計画、実Worker/D1統合試験が成功
- [ ] Dependabot、CodeQL/依存監査、Action SHA固定、契約生成、プライバシー宣言検査が成功
- [ ] 公開後にWeb/APIのGit SHA、API v5、Cloudflare心拍、登録・履歴・削除スモークが一致
- [ ] D1 Time Travel bookmark、migration前後のランキング件数、read replication `auto` を記録

CI run URL: `<url>`

`ios/`または`android/`が存在する作業環境では、ネイティブプロジェクトと`app.config.js`の設定が自動同期されない場合があります。Expo Doctorの警告を無視せず、対象ファイルの管理方針を確認してください。これらのディレクトリを自動削除して解決しないでください。

## Web manual check

- [ ] 320 x 568、Pixel相当、デスクトップで文字や操作要素が重ならない
- [ ] ライト・ダーク・OSの動きを減らす設定で全4モードを完了できる
- [ ] 投稿直後の順位に本人の記録が表示され、同名の別利用者は別行になる
- [ ] オフライン開始は端末履歴だけ、開始後の切断は復帰・再接続・表示中の定期再試行で期限内同期される
- [ ] キーボードだけでホーム、ゲーム、ランキング、設定、マイページを操作できる

Browser / OS / result: `<details>`

### Web版のSafari実機確認

上記のビルドと同じWeb版をSafariで開く。ネイティブ版のインストールは不要。端末ごとに「合格 / 不合格 / 未確認」を記録し、不合格時は画面と再現手順を残す。公開ランキングにはテスト投稿しない。

- [ ] 新しいプライベートタブで「島・四国」「週別」を選び、仮名を入力。iPadで全画面と分割表示を往復し、名前・地域・期間が維持され、ランキングが右または下に移ることを確認する。
- [ ] 未入力で開始した時、公開範囲とエラーが両方残り、入力欄に戻れること。変換確定用のEnterでゲームが始まらないこと。以降はマイページの設定からオンラインランキングをオフにしてプレイし、最後にプライベートタブを閉じる。
- [ ] 島モードの回答中に縦→横→縦と回転する。問題と得点が維持され、選択肢と終了ボタンを操作できる。ゲーム領域の幅÷高さは端末全体ではなく余白を除いて 9/20〜4/3。iPadでは利用可能なら分割表示でも確認する。
- [ ] 名前欄に日本語を入力し、変換確定後にキーボードを閉じる。入力内容を確認でき、操作ボタンが画面外に隠れたままにならない。
- [ ] VoiceOverで島の選択肢に移動し回答する。次の問題への切り替わりが分かり、先頭から探し直さずに続けて回答できる。残り10秒以下の案内が毎秒繰り返されず、結果画面からホームへ戻れる。

| 端末 / OS / Safari | 回転 | 文字入力 | VoiceOver | 再現手順・備考 |
| --- | --- | --- | --- | --- |
| iPhone | 未確認 | 未確認 | 未確認 | |
| iPad | 未確認 | 未確認 | 未確認 | |

## iOS physical device

- [ ] VoiceOverの読み順、見出し、選択状態、進捗、誤答通知が理解できる
- [ ] Dynamic Type最大付近で主操作、得点、ランキング、ポリシーが欠けない
- [ ] 振動ON/OFF、ダークモード、動きを減らす、バックグラウンド復帰が正しい
- [ ] 低速・切断・再接続、アプリ再起動、本人履歴・全削除を確認
- [ ] 認証付きAPI通信がリダイレクト先へトークンを送らないことを、採用するネイティブ通信実装と実機で確認
- [ ] EAS production build、署名、App Store privacy回答、審査用メタデータを確認

Device / iOS / tester / result: `<details>`

## Android physical device

- [ ] TalkBackの読み順、見出し、選択状態、進捗、誤答通知が理解できる
- [ ] 最大フォント・表示サイズで主操作、得点、ランキング、ポリシーが欠けない
- [ ] ハードウェア戻る、振動ON/OFF、ダークモード、動きを減らす、復帰が正しい
- [ ] 低速・切断・再接続、アプリ再起動、本人履歴・全削除を確認
- [ ] 認証付きAPI通信がリダイレクト先へトークンを送らないことを、採用するネイティブ通信実装と実機で確認
- [ ] EAS production AAB、署名、Play Data safety回答、審査用メタデータを確認

Device / Android / tester / result: `<details>`

## Operations and privacy

- [ ] `store/privacy-declarations.json`、アプリ内ポリシー、App Store、Google Playの回答が一致
- [ ] `RATE_LIMIT_SALT` と公開資格情報の期限・最小権限を確認
- [ ] GitHub/Cloudflareの各 `MONITOR_ALERT_WEBHOOK_URL` の設定有無と障害・復旧通知を確認
- [ ] `/health.monitor.checkedAt` が25分以内、statusが `healthy` である
- [ ] P0/P1連絡先、ロールバック担当、復元bookmarkへアクセスできる

## Release decision

- [ ] 未解決のP0/P1がない
- [ ] 既知のP2/P3と受容理由を記録した
- [ ] Web / iOS / Androidそれぞれの対象範囲を明示して公開を承認した

Known issues and decision: `<details>`
