# Operations

## 本番サービス

| 対象 | URL | 確認 |
| --- | --- | --- |
| Web | https://toyo1621.github.io/StrawberryApp/ | `npm run smoke:web` |
| API/D1 | https://strawberry-rankings-api.toyo1621.workers.dev/health | `npm run smoke:rankings-api` |

目標は月間99.5%のWeb/API到達性です。ランキングAPIが停止してもゲーム本体と端末内保存は利用できるため、ランキング停止とゲーム停止を分けて判断します。

## 監視

- `.github/workflows/monitor-production.yml` は4本の独立したcronを15分間隔に配置し、Webシェル・実JS bundle・ファビコン・5秒以内の応答、全4モード、島9現行スコープと互換用の旧九州、CORS、API v5・release ID、D1接続、ランキングcache hitと読込先メタデータ、API各要求4秒以内を検査します。Webの `release.json`、APIヘルス本文、`x-release-id` が同一Git SHAから公開されたAPI v5かも照合します。専用トークンでゲームセッションを発行し、テストスコアを登録、非公開履歴で確認し、1件以上削除して再取得時の不在まで検証します。
- Cloudflare Workerのscheduled handlerも15分ごとにD1とWebを検査し、`service_heartbeats` の `production` 行へ記録します。HTML・APIバージョン・同一公開パスの起動JSを確認し、JSはHEADで検査します。WebとWorkerのGit SHAが異なる初回は `pending`、同じ不一致が次の検査でも続けば障害通知します。起動JSの欠損や非互換は初回から障害です。
- GitHub側は `/health.monitor` が25分以内に更新されていることを確認します。逆方向は `Record scheduled monitor success` がmainの定期監視成功後に、既存のproduction環境のCloudflare認証で実行作成時刻をD1の `github-schedule-source` に記録します。WorkerからGitHubへの匿名照会は行いません。Cloudflare Cronは成功時刻が60分以内にない場合、別の `github-schedule` 行、構造化ログ、設定済みWebhookへ記録します。Web/API停止とは区別します。
- 欠測時は定期実行の履歴と記録ジョブの成否を確認します。記録だけを復旧するには `gh workflow run record-monitor-success.yml --ref main` を実行します。GitHubの認証付きAPIから直近の成功した定期実行を取得し、元の作成時刻のみを記録します。古い再実行や手動の疎通試験では欠測は消えません。次回のCloudflare Cronで判定を確認します。
- Pages公開workflowはデプロイ直後に同じ検査を行います。
- Worker Observabilityは全リクエストを対象に有効化し、5xxをリクエストID付きJSONログで記録します。
- 公開ランキング応答の `x-rankings-cache`、`x-d1-region`、`x-d1-primary` でcache利用と読込先を切り分けられます。D1 read replicationは公開workflowが `auto` を確認してからWorkerを公開します。
- GitHub側の失敗は `production-monitor` ラベルのIssueを自動作成または追記し、復旧時に自動クローズします。GitHubのリポジトリまたは組織のActions secretとCloudflare Worker secretの各 `MONITOR_ALERT_WEBHOOK_URL` を設定すると、障害・復旧を外部へJSONで通知します。Workerは最後にWebhookが成功した状態を `service_heartbeats` の `*-notification` 行に分けて記録します。配信に失敗した場合は、次のCronでも未配信の状態が続いていれば再送し、成功済みの通知は繰り返しません。
- GitHub側はmainの監視でのみIssueと通知を更新します。障害通知のHTTPS送信で2xxが返ると `production-monitor-notified` ラベルを付けます。通知先設定時にこのラベルがない場合、障害継続中は次回監視で再送し、先に復旧した場合は復旧通知を送らずに閉じます。復旧通知の失敗時はIssueを開いたまま次回の正常確認で再送します。通知先未設定時はIssueのみで運用します。
- 通知の受理直後にラベル付与やIssueのクローズが失敗すると重複配信され得ます。ラベルは手動で変更せず、Issueの状態と通知先の受信履歴を照合してください。HTTP受理は担当者の受信確認ではありません。
- 通知先障害でWorkerの心拍記録を失いません。D1停止中は心拍を保存できなくても、Workerは障害ログを出し、設定済みWebhookへの送信を待ちます。配信成功を保存できない間は重複し得ます。Cloudflare Observabilityでは `production_monitor_failed`、`production_monitor_notification_failed`、5xx、リクエストID、レイテンシを確認します。`production_monitor_heartbeat_read_failed` と `production_monitor_heartbeat_write_failed` は心拍保存経路の調査に使います。
- Webhook送信失敗のログは秘密付きURLを漏らさないためエラー本文を記録しません。通知先の設定・稼働状態は運営者が通知サービス側で確認します。
- API、キャッシュ、定期処理、監視で発生した予期しない例外は本文を記録・通知しません。APIはリクエストID、監視は安全な範囲の障害種別を使い、詳細は各サービスの管理画面で調査します。

監視の欠測を調べるときは、[定期監視の実行履歴](https://github.com/toyo1621/StrawberryApp/actions/workflows/monitor-production.yml?query=event%3Aschedule)で連続する実行の時刻差を記録し、同時点の `/health.monitor.checkedAt` と分けて評価します。Cron式や最後のジョブの成功だけでは実行間隔を証明できません。健全なWeb/API応答は観測時点の証拠であり、欠測中の稼働も停止も証明しません。

初動目安:

| 優先度 | 例 | 初動目標 |
| --- | --- | --- |
| P0 | データ消失・漏えい、全機能停止 | 即時、公開停止も検討 |
| P1 | API/D1停止、投稿不能が継続 | 1時間以内 |
| P2 | 一部モード、表示、同期の不具合 | 1営業日以内 |
| P3 | 軽微な文言・運用改善 | 次回リリース |

## 障害対応

1. GitHub Actionsの直近monitor/deploy runとCloudflareのWorker logsを確認します。
2. `/health` が失敗する場合はWorker自体かD1接続かを切り分けます。成功時も `monitor.status`、`monitor.checkedAt` を確認し、`unhealthy` または25分超ならCloudflare scheduled eventとPagesを調べます。
3. `/health` は成功し `/rankings` だけ失敗する場合はクエリ、スキーマ、対象モードを確認します。
4. `x-rankings-cache: stale` が続く場合はD1 read queryを確認します。`miss` が集中する場合は対象スコープ、実行colo、直前の投稿・削除による失効を確認します。
5. Pagesだけ失敗する場合は直近artifact、base URL、API環境変数を確認します。
6. 影響範囲、開始時刻、暫定対応、復旧時刻を記録します。
7. 復旧後にWeb/APIスモークを実行し、4モード読込と登録・履歴・削除の往復確認を行います。

クライアントは開始後のAPI障害時に最大50件を端末へ保持し、起動・アプリ復帰・Webのオンライン復帰時と、アプリ表示中30秒ごとに3件ずつ同期します。間隔と15分のセッション期限は `contracts/rankings.json` からクライアントとWorkerへ生成します。期限はサーバー時刻で判断し、端末時計だけで投稿を打ち切りません。同じ投稿IDを再利用するため、タイムアウト後は期限を過ぎても受理済みか照合でき、二重登録されません。セッションがない記録や、サーバーで未受理のまま期限切れと確認された記録は公開せず端末履歴だけに残します。

公開ランキングは既定30件を実行colo内で30秒fresh、最大5分の障害時snapshotとして保持します。同一キーの同時cold readは1つのD1 queryへ集約します。投稿は同じスコープの4期間、本人削除は旧九州を含む全52キーを同一coloで失効します。Cache APIはcolo単位のため、別coloでは通常最長30秒、D1障害中のstale fallbackで最長5分、投稿・削除の反映が遅れる可能性があります。D1障害が5分を超える、または保存snapshotがない場合はランキングだけ一時エラーとなり、ゲームと端末履歴は継続します。

## バックアップと復元

Webの事前検査・ビルド・容量確認が通ってから、Worker公開workflowがD1 migration直前のTime Travel bookmark、適用履歴、ランキング件数を取得します。未知の履歴や適用順の不一致は移行前に停止し、移行後はリポジトリの全履歴が適用済みと確認してからWorkerを公開します。ランク表を変更しないと監査したSQLのSHA-256が一致する移行だけの場合（移行なしを含む）は件数差を記録にとどめ、それ以外は件数差で停止します。GitHub Actions Step Summaryに復元手順を残します。

公開後のSHA・API互換性待ちは `.github/workflows/deploy-worker.yml` の `API_WAIT_*` が正本です。Worker側の待機とスモークを通過した成果物だけをPagesへ公開します。

前後の件数差だけで不整合とは判断しません。計測間に通常の投稿や本人削除もあり得ます。件数差で止まったときは、適用済みmigrationとその区間の書き込み・削除を照合します。復元は障害を確認し、復元点以降の正常な書き込みへの影響を確認してから判断します。

```bash
npx wrangler d1 time-travel info strawberry-rankings \
  --config worker/wrangler.toml --json
npx wrangler d1 time-travel restore strawberry-rankings \
  --config worker/wrangler.toml --bookmark <bookmark>
```

Time Travelの利用可能期間はCloudflareプランに依存するため、長期保管が必要な変更では `wrangler d1 export` も暗号化した管理領域へ取得します。SQLには公開名が含まれるためIssue、CI artifact、リポジトリへ添付しません。復元は書込停止、対象bookmark、モード・地域別件数を確認してから実行し、直後にAPI smokeを行います。

`score_submission_buckets` と `game_sessions` は短期データです。復元後に期限切れ行を削除でき、ランキング本体の件数照合とは分けて扱います。`service_heartbeats` は監視の最新状態だけなので、復元後の次回scheduled eventで上書きされます。

## ロールバック

- UI不具合: 原因コミットをrevertして `main` へpushし、Pagesのpost-deploy smokeまで確認します。
- Worker不具合: Cloudflareの直前成功versionへ戻すか、直前コミットをrelease tag付きで再公開し、`x-release-id` とAPI smokeを照合します。
- D1不具合: 書き込みを止めるWorkerへ戻し、workflow記録の事前bookmarkからTime Travel復元します。
- `RATE_LIMIT_SALT` 漏えい: 新しいランダム値へローテーションし、Cloudflare tokenも影響範囲に応じて失効します。

## 定期作業

- 毎週: monitor失敗、Worker 5xx、依存監査結果を確認。
- 毎週: Dependabot PRと `service_heartbeats.checked_at` の連続性を確認。
- リリース時: D1バックアップ、変更順序、スモーク、ロールバック対象コミットを記録。
- リリース時: `npx wrangler d1 info strawberry-rankings --json` で `read_replication.mode = auto` を確認。
- 四半期: Cloudflare/GitHubトークン、GitHubセキュリティ設定、ストア資格情報、プライバシー記載、依存更新を棚卸し。

専用APM、24時間オンコール、月間SLOの自動集計はMVPの範囲外です。GitHub run履歴とCloudflare心拍が月間99.5%到達性目標を振り返る最小証拠で、単一要求のWeb 5秒/API 4秒閾値を強制します。ただしGitHub scheduleは遅延し得るため、厳密なSLA証明には使いません。利用規模や重要度が上がった時点で、独立監視サービスとエラー率・p95集計を追加します。
