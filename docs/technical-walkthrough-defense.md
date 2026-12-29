# Technical walkthrough and defense

## Two-minute fallback

Keep these files open before the review:

- [35-second two-session walkthrough](../evidence/submission-walkthrough.mp4)
- [Walkthrough results and RBAC proof](../evidence/walkthrough-results.json)
- [Test report and retrospective](./test-report.md)
- [Captured server tests](../evidence/server-tests.txt) and [client tests/build](../evidence/client-tests-and-build.txt)
- [Five-client KPI report](../evidence/clean-room-kpi-report.json)
- [Importable Postman collection](../postman/AI-DJ-Studio.postman_collection.json)

| Time | Show |
| --- | --- |
| 0:00–0:35 | Play the recording: two sessions, vote reorder, sentiment burst, segue and cited Q&A, Soundclash, and the listener's rejected admin request. |
| 0:35–0:55 | Open the results JSON. Point to queue before/after, sentiment score, source-event citations, Soundclash winner, and the `403` RBAC result. |
| 0:55–1:15 | Show the captured tests: 112 Jest, 19 Node, one client XSS test, and the successful client build. |
| 1:15–1:35 | Show the KPI report and its sample counts. The five-client local latency/sync checks passed; sentiment and recommendation scores use built-in/synthetic data, not a representative evaluation set. |
| 1:35–2:00 | Use the payloads below to orient the reviewer, then give the short design rationale for state, vote ordering, and acoustic constraints. |

The recording, JSON, reports, and sample requests do not need a running API or an available browser port. If a local port is occupied, do not stop another process to force the live demo; switch to these artifacts. If a live run is still useful, choose an unused `PORT`, match `CORS_ORIGIN` to the browser origin, and set the client's `VITE_API_URL` to that API URL before starting Vite.

The current segue and Q&A path is deterministic local code and does not call an external LLM, so provider rate limits do not affect those flows. Startup still requires a non-empty `LLM_API_KEY` setting; the local demo can use a placeholder because no provider request is made.

## Paste-ready payload shapes

Use fresh IDs from the seeded database and a valid access token; the IDs below are illustrative.

Create a lounge:

```http
POST /api/v1/lounges
Authorization: Bearer <accessToken>
Content-Type: application/json

{"name":"Defense Mix"}
```

Ask for a segue or a timeline-grounded answer:

```http
POST /api/v1/lounges/<loungeId>/ai/segue
Authorization: Bearer <hostAccessToken>
Content-Type: application/json

{"limit":5}
```

```http
POST /api/v1/lounges/<loungeId>/ai/ask
Authorization: Bearer <listenerAccessToken>
Content-Type: application/json

{"question":"Which track was started?"}
```

Socket vote, chat, and Soundclash event payloads:

```js
socket.emit("lounge:queue:vote", { loungeId, trackId }, acknowledge);
socket.emit("lounge:chat:send", { loungeId, message: "Great transition!" }, acknowledge);
socket.emit("lounge:soundclash:open", {
  loungeId,
  candidateTrackIds: [trackIdA, trackIdB]
}, acknowledge);
socket.emit("lounge:soundclash:vote", { loungeId, trackId: trackIdA }, acknowledge);
```

The listener denial proof is `POST /api/v1/tracks` with a listener token; the endpoint is admin-only and returned HTTP `403` in the captured run. The [API/WebSocket reference](./api-websocket.md) documents full role requirements and event envelopes.

## Design choices to defend

### In-memory room and sentiment state, batched persistence

The server needs an authoritative room snapshot and immediate ordering/presence updates for Socket.io events. The room map and rolling sentiment window keep that active state cheap to update. Sentiment retains up to 100 messages from the last 60 seconds; a tone burst needs at least five messages in 20 seconds with at least 70% sharing a polarity, then its mix profile expires after the window. Persistence is for history and analytics, not a synchronous database round trip for every vote or chat message: `writeBuffer` batches queue events, chat, interactions, and timeline entries every 1.5 seconds or at 50 pending records, and segue/analytics reads flush first. A failed flush is re-queued for retry.

This is deliberately a single-process prototype. A restart loses active room/sentiment state, and multiple API instances would diverge. For production, move room coordination to a shared store (for example Redis with an adapter) and define durable recovery before horizontal scaling; batching alone does not provide durable room state.

### Deterministic concurrent votes

Each vote mutation is synchronous in the server's event loop: validate membership/state, add the voter to that track's `Set`, then sort before producing the snapshot. A voter can only count once per track. The comparator orders by vote count descending, then the track's original sparse enqueue position, then track ID as a final stable tie-break. Every client receives the server's resulting snapshot instead of independently reordering its own queue. This is deterministic within the single authoritative process; it is not a distributed lock across multiple API instances.

### Hard BPM and Camelot filters before ranking

The matcher first excludes transitions outside the BPM tolerance (including half/double-time equivalents) or outside compatible Camelot keys. Compatible keys are the same code, same-number relative major/minor, or a neighboring same-mode key around the wheel, including the 1/12 wrap. Only eligible tracks enter the default 50% key, 30% tempo, and 20% energy/valence ranking. A high score therefore cannot make a musically invalid transition eligible. A deliberate sentiment burst can change ranking weights and preferred energy/tempo direction, but does not bypass the hard filters.

### Scope and evidence limits

The running AI path is deterministic and timeline-grounded; no external LLM client or vector database is implemented. Likewise, room state is single-process, user audio uploads and container orchestration are out of scope. These are documented scope cuts, not hidden production capabilities. The five-client KPI report is one local run, and its sentiment/recommendation checks use fixture/synthetic data; neither is a production capacity or model-quality guarantee.
