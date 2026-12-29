# HTTP API and Socket.io reference

All examples use `http://localhost:3000`. Except `GET /health`, the REST endpoints require `Authorization: Bearer <accessToken>`. API errors generally use `{ "error": "..." }`. Access tokens are short-lived (no more than one hour); use the refresh endpoint to rotate them.

## Health

| Method and path | Request | Response |
| --- | --- | --- |
| `GET /health` | None | `200 { "status": "ok", "database": "connected", "timestamp": "...", "correlationId": "..." }` when MongoDB is ready; `503` with `"status": "degraded"` while disconnected. |

## Authentication

Base path: `/api/auth`.

| Method and path | Request example | Success |
| --- | --- | --- |
| `POST /register` | `{ "displayName": "Ari", "email": "ari@example.test", "password": "a-long-test-password" }` | `201` with `{ "user": { "id", "displayName", "email", "role" }, "accessToken", "accessTokenExpiresIn", "refreshToken" }`. New accounts are listeners. |
| `POST /login` | `{ "email": "ari@example.test", "password": "a-long-test-password" }` | `200`, same token/user shape as registration. |
| `POST /refresh` | `{ "refreshToken": "<refresh-token>" }` | `200`, same shape with the old refresh token rotated out. |
| `POST /logout` | Auth header and `{ "refreshToken": "<refresh-token>" }` | `204`; revokes that refresh token. |

Registration requires a display name of 1–80 characters, valid email, and password of 12–128 characters. Duplicate email returns `409`; invalid credentials/token return `401`.

## Version 1 REST API

Base path: `/api/v1`. All routes in this section require an access token.

| Method and path | Request / access | Success shape |
| --- | --- | --- |
| `POST /lounges` | `{ "name": "Friday Mix" }`; any authenticated user | `201 { "lounge": { "id", "name", "inviteCode", "status" }, "snapshot": <room snapshot> }`. Name length: 1–100. |
| `POST /lounges/join` | `{ "inviteCode": "A1B2C3D4E5" }`; any authenticated user | `200 { "lounge": { "id", "name", "inviteCode", "status" } }`. Invite code is ten hexadecimal characters; ended/locked inaccessible lounges return `404`. |
| `GET /lounges/mine` | No body | `200 { "lounges": [{ "id", "name", "inviteCode", "status", "updatedAt", "role" }] }`; up to 50. |
| `GET /lounges/:loungeId/analytics` | Host, co-DJ, or admin | `{ "lounge": { "id", "name", "status" }, "summary": { ...counts }, "queueEvents": [...], "truncated": false, "totalEventCount": 0 }`. Reconciles up to the latest 5,000 persisted events after flushing the write buffer. |
| `POST /lounges/:loungeId/ai/segue` | `{ "limit": 5 }` (optional, 1–25); lounge host, co-DJ, or admin; current track must exist | `{ "currentTrack": {...}, "recommendations": [...], "transitionScript": {...}, "sourceEvents": [...], "generationLatencyMs": 1.2, "generationLatencyP95Ms": 2.0, "generationLatencyTargetMs": 3000 }`. |
| `POST /lounges/:loungeId/ai/ask` | `{ "question": "What was the previous track?" }`; lounge member or admin; question 1–1,000 characters | `{ "answer": "...", "sourceEvents": [...], ...latency fields }`. Missing metadata is handled with a hedge/decline rather than an uncited factual answer. |
| `GET /recommendations?limit=10` | Optional integer `limit`, 1–50 | `200 { "recommendations": [...] }`; defaults to 10. |
| `GET /tracks` | No body | `200 { "tracks": [...] }`; sorted by title, max 100. |
| `POST /tracks` | Admin only; track payload below | `201 { "track": { "id", "title", "artists", "acoustic", "durationMs", "audioUrl" } }`. Duplicate external ID returns `409`; invalid fields return `400`. |
| `GET /tracks/:trackId/acoustic-profile` | No body | `{ "trackId", "title", "artists", "acoustic": { "bpm", "camelot", "energy", "valence" } }`. |

Example admin track payload:

```json
{
  "title": "Sample Track",
  "artists": ["Sample Artist"],
  "durationMs": 210000,
  "audioUrl": "/api/local-audio/sample-track.wav",
  "acoustic": { "bpm": 120, "camelot": "8A", "energy": 0.65, "valence": 0.7 }
}
```

Only the documented fields are accepted. Artists must be 1–10 non-empty names of at most 120 characters; optional `externalId` is 1–200 characters and `durationMs` is a positive integer. BPM must be positive, Camelot must be one of `1A`–`12A` or `1B`–`12B`, energy and valence must be in `[0,1]`, and the optional audio URL must reference a local WAV asset.

## Local sample audio

`GET /api/local-audio/:filename` serves a seeded WAV file from the server's private local asset directory. Use an authenticated request; arbitrary paths and non-WAV names are not accepted. There is no upload route.

## Socket.io connection and envelope

Connect to the API origin with an access JWT:

```js
const socket = io("http://localhost:3000", {
  auth: { token: accessToken }
});
socket.on("lounge:event", ({ type, payload, timestamp, correlationId }) => {
  // Apply the event/snapshot to the local view.
});
```

The server authenticates the handshake and fetches the account's current role. Most lounge events are sent on `lounge:event` as `{ type, payload, timestamp, correlationId }`. Requests that accept an acknowledgement callback respond as `{ "ok": true, "event": <envelope> }`; failures use `{ "ok": false, "event": { "type": "error", "payload": { "code", "message" }, ... } }`. Without an acknowledgement, failures are emitted on `lounge:event`.

Room membership requires the user to have joined the lounge through REST (or otherwise already be a participant). The transport room name is `lounge:<loungeId>`.

### Client-to-server events

`lounge:join` and `lounge:leave` use an acknowledgement callback. `lounge.sync.ping` returns its pong on a separate event name.

| Event | Roles / requirements | Example payload |
| --- | --- | --- |
| `lounge:join` | Authenticated participant; join by lounge ID | `{ "loungeId": "65f000000000000000000001" }` |
| `lounge:leave` | Must be in room | `{ "loungeId": "65f000000000000000000001" }` |
| `lounge:queue:add` | Any lounge participant; not muted; host online; valid, not-yet-queued track | `{ "loungeId": "...", "trackId": "65f000000000000000000002" }` |
| `lounge:queue:vote` | Any lounge participant; not muted; host online; track must be votable | `{ "loungeId": "...", "trackId": "65f000000000000000000002" }` |
| `lounge:track:playNext` | Host, co-DJ, or admin; not muted; host online; queue non-empty | `{ "loungeId": "..." }` |
| `lounge:track:complete` | Host, co-DJ, or admin; not muted; current track not already completed | `{ "loungeId": "..." }` |
| `lounge:track:like` | Any lounge participant; not muted; current track only | `{ "loungeId": "...", "trackId": "65f000000000000000000002" }` (`trackId` may be omitted to like the current track.) |
| `lounge:chat:send` | Any lounge participant; not muted; trimmed message 1–2,000 characters | `{ "loungeId": "...", "message": "Great transition!" }` |
| `lounge:typing` | Any lounge participant; not muted | `{ "loungeId": "...", "typing": true }` |
| `lounge.sync.ping` | Must be in room; numeric client timestamp | `{ "loungeId": "...", "clientSentAt": 1710000000000 }` |
| `lounge:moderation:mute` | Host, co-DJ, or admin; host cannot be muted | `{ "loungeId": "...", "userId": "65f000000000000000000003", "muted": true }` (`muted` defaults to `true`.) |
| `lounge:moderation:remove` | Host, co-DJ, or admin; co-DJs can only remove non-host/non-co-DJ users | `{ "loungeId": "...", "userId": "65f000000000000000000003" }` |
| `lounge:moderation:lock` | Host or admin | `{ "loungeId": "...", "locked": true }` |
| `lounge:moderation:transfer` | Host or admin; target must be online | `{ "loungeId": "...", "userId": "65f000000000000000000003", "role": "co_dj" }` (`role` is `host` or `co_dj`.) |
| `lounge:soundclash:open` | Host or co-DJ; 2–4 valid distinct track IDs | `{ "loungeId": "...", "candidateTrackIds": ["65f000000000000000000002", "65f000000000000000000004"] }` (the server uses its configured battle duration). |
| `lounge:soundclash:vote` | Lounge participant; one vote during an active battle | `{ "loungeId": "...", "trackId": "65f000000000000000000002" }` |
| `disconnect` (Socket.io lifecycle) | Emitted by the transport when a socket disconnects; no application payload | The server removes that socket, updates presence when it was the user's last socket, and freezes queue/playback if the host went offline. |

On disconnect, a participant remains represented while another socket for that user is connected. If the host's final socket disconnects, queue/playback mutations freeze until host reconnect or an authorized host transfer.

### Server-to-client events

Except `lounge.sync.pong`, these event types are wrapped in the `lounge:event` envelope. Examples below show the `payload`.

| Event type | Payload example / meaning |
| --- | --- |
| `lounge.snapshot` | Full state on join/reconnect: `{ "loungeId": "...", "name": "Friday Mix", "inviteCode": "A1B2C3D4E5", "status": "waiting", "isLocked": false, "hostOnline": true, "queueFrozen": false, "presenceCount": 2, "currentTrackId": null, "currentTrackCompleted": false, "currentTrackLikes": 0, "queue": [], "queueVotes": [], "mutedUserIds": [], "participants": [], "typingUserIds": [] }`. |
| `lounge.participants.updated` | Full room snapshot after presence/participant changes; payload has the same shape shown for `lounge.snapshot`. |
| `lounge.queue.updated` | Full room snapshot after adding a track or applying a Soundclash winner; payload has the same shape shown for `lounge.snapshot`. |
| `lounge.queue.reordered` | Full snapshot plus vote: `{ ...snapshot, "vote": { "interactionId": "...", "trackId": "...", "userId": "..." } }`. |
| `lounge.playback.updated` | Full snapshot after starting the next track; payload has the same shape shown for `lounge.snapshot`. |
| `lounge.playback.completed` | Full snapshot after marking the current track complete; payload has the same shape shown for `lounge.snapshot`. |
| `lounge.track.liked` | `{ "loungeId": "...", "trackId": "...", "userId": "...", "likes": 2, "snapshot": {...} }`. |
| `lounge.chat.created` | `{ "messageId": "...", "sender": { "userId": "...", "displayName": "Ari" }, "message": "Great transition!" }`. |
| `lounge.sentiment.score` | `{ "loungeId": "...", "score": 0.4, "dominant": "positive", "counts": {...}, "mixProfile": {...} }`; rolling-window sentiment and mixing profile. |
| `lounge.typing` | `{ "userId": "...", "displayName": "Ari", "typing": true, "presenceCount": 2 }`. |
| `lounge.sync.pong` | Sent directly as a separate Socket.io event, not `lounge:event`: `{ "type": "lounge.sync.pong", "payload": { "loungeId": "...", "clientSentAt": 1710000000000, "serverReceivedAt": 1710000000002, "serverSentAt": 1710000000002 }, ... }`. |
| `lounge.moderation.mute.updated` | `{ "userId": "...", "muted": true, "snapshot": {...} }`. |
| `lounge.moderation.removed` | Sent to the removed user's sockets: `{ "loungeId": "...", "userId": "...", "message": "You were removed from this lounge" }`. Remaining members receive `lounge.participants.updated`. |
| `lounge.moderation.lock.updated` | `{ "locked": true, "snapshot": {...} }`. |
| `lounge.moderation.role.updated` | `{ "userId": "...", "role": "co_dj", "snapshot": {...} }`. |
| `lounge.soundclash.open` | Battle snapshot: `{ "loungeId": "...", "battleId": "...", "status": "open", "durationMs": 30000, "endsAt": 1710000030000, "candidates": [{ "trackId": "...", "votes": 0 }], "totalVotes": 0 }`. |
| `lounge.soundclash.vote.updated` | Updated battle snapshot, e.g. `{ "loungeId": "...", "battleId": "...", "status": "open", "candidates": [{ "trackId": "...", "votes": 1 }], "totalVotes": 1, "myVote": "..." , "voterId": "..." }`. |
| `lounge.soundclash.resolved` | Resolved battle snapshot, e.g. `{ "loungeId": "...", "battleId": "...", "status": "resolved", "winnerTrackId": "...", "resolvedAt": 1710000030000 }`; queue update follows after winner splice. |
| `lounge.ai.dj_announcement` | `{ "loungeId": "...", "message": "...", "transitionScript": {...}, "sourceEvents": [...], "generationLatencyMs": 1.2, "generationLatencyP95Ms": 2, "generationLatencyTargetMs": 3000 }`. |
| `lounge.queue.update` | Full current snapshot plus AI `recommendations`, `sourceEvents`, and generation latency fields. |
| `error` | `{ "code": "HOST_OFFLINE", "message": "Queue changes are paused until the host reconnects" }`. |

## Importable collection

The repository includes [the Postman collection](../postman/AI-DJ-Studio.postman_collection.json). Set its `baseUrl`, then run Register/Login and Create Lounge to populate its variables. Use an admin token for `POST /api/v1/tracks`.
