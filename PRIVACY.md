# Privacy inventory

`store/privacy-declarations.json` is the source of truth for App Store, Google Play, and in-app privacy declarations. CI verifies that tracking, advertising, and behavioral analytics remain disabled, that every processed field has a purpose and retention rule, and that the deletion endpoint and iOS Privacy Manifest remain present.

## Processing summary

| Data | Purpose | Public | Retention |
| --- | --- | --- | --- |
| Display name, score, mode, island scope | Public leaderboard | Yes | Server records until player deletion; cached copies as described below |
| SHA-256 player-token hash | Ranking ownership, history, deletion | No | Until the player deletes their data |
| Salted network-abuse hash | Submission rate limiting | No | Expires after 15 minutes; removed by subsequent scheduled cleanup |
| Verified game session | Reject replayed or implausible submissions | No | Until owner deletion or expiry and scheduled cleanup |
| Report and decision log | Review of public names | No | 90 days, then scheduled cleanup; reporter deletion also removes their reports |
| Private block | Hide a player for the person who blocked them | No | Until unblock or owner deletion |
| Enforcement identifier | Apply or restore an operator restriction | No | Until restoration or end of service |

If a stored player token is malformed, the app preserves it instead of replacing it or claiming that remote data was deleted. The player can still play without publishing and should contact the operator about the inaccessible public records. An invalid token cannot by itself prove ownership or recover the original token.

The raw player token remains in SecureStore on native platforms or local storage on the web. The API stores only its SHA-256 owner hash. The rate-limit hash uses a deployment secret and is not reused as the ranking owner identifier. A personalized ranking response adds only `isCurrentPlayer: true` to the requesting player's own row; no owner hash or stable public identifier is returned.

Viewing the leaderboard does not create a player token. Confirmed deletion also removes the owner's active sessions, so a session issued before deletion cannot publish a new score afterward. The current client rejects stale private-history responses after in-app deletion; the cross-tab and timed-out request limitations below still apply.

For deletions after this change is deployed, name snapshots in other players' reports and blocks are replaced with a generic label. Those reports retain their IDs and subject keys until their normal retention expiry; other players' blocks remain until they remove them. Enforcement identifiers remain until a restriction is lifted or the service ends. This change does not retroactively anonymize snapshots belonging to players deleted before deployment.

Deletion leaves an integer data-revision counter on the device, without player name, scores, or a unique player identifier. It prevents results from games started before deletion from being saved afterward. The counter is removed when the browser or app storage is cleared. Cross-tab coordination requires Web Locks; unsupported browsers retain same-tab coordination only.

The current client also orders report and block operations against deletion using the same coordination, waiting until the local request completes, fails, or times out. A timed-out server request may still complete after deletion and recreate data. It cannot remotely stop requests from other devices, copies of the token, or older app versions that do not use this coordination. The server does not revoke a copied bearer token; a holder could create new data with it after deletion.

Online ranking participation is shared across tabs in the same browser profile. Turning it off stops new ranking sessions, score requests, and retries even from tabs opened earlier. It does not recall a request already sent or remove previously published scores. Local score history and public leaderboard browsing remain available. Local history normally retains 200 entries per mode; saving a new game removes the oldest locally stored entries when full. Existing histories above 200 entries are preserved, along with new games. Fetching online history alone does not remove local entries. My Page fetches the newest 100 online entries per mode and combines them with the local history. The pending queue normally holds up to 50 scores, and existing over-limit queues are preserved. When full, existing queued scores are kept and the new score is saved locally if possible. Its public submission status remains unconfirmed. An error is shown if it cannot be saved locally. Unreadable or invalid saved settings do not permit ranking writes.

Up to 50 pending scores remain on the device until accepted submissions are confirmed, unaccepted expired sessions are rejected, or the player turns off online rankings or deletes local data. When offline, pending scores can remain beyond their session expiry. Newly created queue entries do not contain the player token. Legacy entries are sanitized when their token matches the stored identity; if that identity is missing, invalid, or different, a legacy token can remain in device storage to avoid destroying a remaining credential. The app does not automatically restore it.

The device may also store a retry deadline, without a player name, token, or score, to coordinate pending submissions across tabs. It is removed on the first synchronization check after expiry or when the player deletes their data. If local storage is unavailable, the deadline is only held in the current app instance.

Deleting a score does not remotely erase copies on other devices. The edge cache may show old public rankings for up to 30 seconds normally or five minutes during a database outage. These limits do not apply to device snapshots. A device without a working connection can show a previously saved all-time ranking, including names and scores, until that snapshot is replaced or its local data is cleared.

## Release check

Before changing store declarations, compare them field by field with `store/privacy-declarations.json`, the in-app policy, and the current dependencies. Run `npm run verify:privacy`, exercise account deletion against production with the synthetic monitor identity, and retain the store-console review record with the release.
