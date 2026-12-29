# Architecture and implemented scope

## System overview

```mermaid
flowchart LR
  Browser[React + Vite client] -->|HTTP / JSON, access JWT| API[Express API]
  Browser -->|Socket.io, access JWT| Gateway[Socket.io lounge gateway]
  API --> Controllers[Routes and controllers]
  Controllers --> Engines[Acoustic matcher, sentiment, RAG, recommendations]
  API --> DB[(Shared Mongoose connection / MongoDB)]
  Gateway --> State[In-memory lounge room state]
  Gateway --> Buffer[Batched write buffer]
  Buffer --> DB
  Controllers --> DB
  Gateway --> Browser
```

The client contains login and lounge controls, including current/next track, invitation details, chat and sentiment display, Soundclash, Q&A, recommendations, dashboard/analytics, and admin track entry. The API is a single Node process. HTTP controllers and Socket.io share the same configured Mongoose connection; Socket.io starts only after that connection is ready.

## Runtime flows

1. **Startup and auth.** Configuration validates MongoDB URI, distinct access/refresh secrets, LLM key presence, port, and a single CORS origin. Auth uses short-lived access JWTs (at most one hour), refresh-token hashes stored per user, rotation on refresh, and revocation on logout. HTTP requests get a validated/generated correlation ID.
2. **Lounge entry.** A host creates a lounge over REST and receives an invite code plus an initial room snapshot. A listener joins by invite code over REST, then joins the Socket.io room `lounge:<loungeId>`. Join/reconnect returns a full snapshot and presence update.
3. **Live room state.** The server is authoritative for the room queue, vote ordering, current track, room participants, mute/typing state, Soundclash, and live sentiment window. Socket events are enveloped and fanned out to the lounge. Queue changes are frozen when the host is offline; a host or admin can transfer host status to an online participant to resume them.
4. **Persistence.** Lounge definitions and timeline, user accounts, tracks, chat, queue events, and interactions use Mongoose models. Socket-driven chat, queue events, timeline entries, and interactions use the write buffer rather than a database write for every vote. AI segue and Q&A requests flush pending events before retrieving timeline citations. The in-memory room state itself is not a durable/distributed state store.
5. **Segue and Q&A.** The segue route reads the current room track and candidate acoustic metadata. Hard filters require a Camelot-compatible key and BPM within ±8% of the current tempo, half-tempo, or double-tempo; eligible tracks are ranked 50% Camelot fit, 30% BPM similarity, and 20% combined energy/valence similarity. A sentiment tone burst replaces those baseline weights with a directional mix profile. The transition script and listener Q&A use local timeline retrieval and return `sourceEvents` citations. Generation is deterministic/local; the configured LLM key is not currently used by an external model client.
6. **Sentiment and battles.** Chat is classified into a rolling positive/neutral/negative window. The score and mix profile are broadcast; a tone burst can change the segue energy/tempo weighting. Soundclash opens a timed vote across 2–4 candidate tracks, tallies one vote per participant, resolves on the server, and splices the winner into the queue.
7. **Recommendations and reporting.** Interactions are recorded for plays, completions, likes, votes, and co-listening. The recommendation service combines acoustic similarity and co-listening history. Session analytics flushes the write buffer, reconciles persisted queue events, and reports event counts and a chronological timeline.

## Deployment shape and limitations

- **Single-process room state:** room queues and live presence are held in memory. Restarting the process loses live room state, and multiple API instances would not share queue state or Socket.io rooms. There is no Redis adapter or external state coordinator.
- **Local deterministic AI:** acoustic matching, sentiment, and timeline-grounded responses run in-process. There is no vector database or external LLM-backed generation in the current request path.
- **Private sample audio:** seeded WAV references are served from a local route. There is no user audio-upload endpoint.
- **No container orchestration:** no Dockerfile or Docker Compose setup is included; MongoDB and environment configuration must be supplied separately.
- **Load target status:** one five-client local clean-room run is archived in the [test report](./test-report.md). Its measurements are smoke/load evidence for this environment, not production capacity claims.

## Main implementation areas

- `server/src/config/`: validated environment and shared database connection
- `server/src/models/`: six Mongoose models and shared enums
- `server/src/routes/`, `controllers/`, `middleware/`: REST, auth, validation, and request correlation
- `server/src/sockets/`, `state/`: Socket.io event gateway, room state, Soundclash, and buffered writes
- `server/src/engine/`, `recs/`: matching, RAG, sentiment, latency tracking, and recommendations
- `client/src/`: React pages/components and API client
- `server/tests/`, `client/tests/`, `server/scripts/`: automated tests, simulations, and KPI tools
