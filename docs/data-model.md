# Data model

All six models use the shared Mongoose connection. Schemas use strict validation (`strict: 'throw'`), preventing undeclared fields from being silently persisted. ObjectId references are logical references; MongoDB does not enforce foreign keys or automatic cascades.

## Entity relationship diagram

```mermaid
erDiagram
  USER ||--o{ DJ_LOUNGE : hosts
  USER }o--o{ DJ_LOUNGE : coDJs_and_participants
  USER ||--o{ QUEUE_EVENT : acts
  USER ||--o{ CHAT_MESSAGE : sends
  USER ||--o{ INTERACTION : performs
  USER }o--o{ INTERACTION : co_listens
  DJ_LOUNGE ||--o{ QUEUE_EVENT : records
  DJ_LOUNGE ||--o{ CHAT_MESSAGE : contains
  DJ_LOUNGE ||--o{ INTERACTION : contextualizes
  TRACK ||--o{ QUEUE_EVENT : referenced_by
  TRACK ||--o{ INTERACTION : referenced_by
  DJ_LOUNGE }o--o{ TRACK : timeline_embeds
```

`DJLounge.timeline` is an embedded array, not a separate collection. Each timeline entry may reference a user and track and may contain mixed metadata.

## Models and validation

| Model | Fields and constraints |
| --- | --- |
| **User** | `displayName` required, trimmed, max 80; `email` required, trimmed/lowercased, unique; `passwordHash` required and excluded from normal queries; `role` required enum, default `listener`; optional trimmed `avatarUrl`; `refreshTokens[]` embeds required `tokenHash` and `expiresAt`, excluded from normal queries. Has timestamps. |
| **Track** | `title` required, trimmed, max 200; `artists` required and non-empty; optional unique sparse `externalId`, `durationMs` >= 1, and local-WAV-only `audioUrl`; required nested `acoustic` with `bpm > 0`, `camelot` in 24 Camelot codes, `energy` and `valence` each 0–1. Has timestamps. |
| **DJLounge** | Required trimmed `name` (max 100), unique uppercase `inviteCode`, required `host` ref; `coDjs[]`, `participants[]`, `mutedUsers[]` user refs; `isLocked` defaults false; status enum defaults `waiting`; embedded `timeline[]` entries have a Mongoose subdocument ID, required enum `type`, optional `actor` and `track` refs, `occurredAt` defaulting to now, and optional mixed `metadata`. Has timestamps. |
| **QueueEvent** | Required lounge, track, actor refs; required event type; optional nonnegative `position`; required `occurredAt` defaults to now. Has timestamps. |
| **ChatMessage** | Required lounge and sender refs; required trimmed `message` length 1–2,000. Has timestamps. |
| **Interaction** | Required user and lounge refs; optional track ref; `coListeners[]` user refs; required type enum; `createdAt` defaults to now. |

### Enum values

- User roles: `listener`, `co_dj`, `host`, `admin`
- Lounge statuses: `waiting`, `live`, `paused`, `ended`
- Queue event types: `added`, `removed`, `reordered`, `started`, `completed`, `skipped`
- Lounge timeline types: `created`, `started`, `paused`, `resumed`, `ended`, `track_added`, `track_removed`, `track_reordered`, `track_started`, `track_completed`, `track_skipped`
- Interaction types: `request`, `play`, `completion`, `like`, `co_listen`, `dislike`, `skip`, `vote`

Camelot codes are `1A` through `12A` and `1B` through `12B`.

## Indexes

| Model / collection | Index | Purpose |
| --- | --- | --- |
| `users` | Unique `email` (schema field) | Account lookup and duplicate prevention |
| `users` | Sparse `refreshTokens.tokenHash` | Refresh-token lookup/revocation |
| `tracks` | Sparse unique `externalId` (schema field) | External catalog identity |
| `tracks` | `acoustic.camelot`, `acoustic.energy`, `acoustic.bpm` | Acoustic candidate matching |
| `tracks` | `acoustic.valence`, `acoustic.energy` | Mood similarity |
| `tracks` | `acoustic.camelot`, `acoustic.bpm` | Key/tempo candidate filtering |
| `DJLounge` | Unique `inviteCode` (schema field) | Invite lookup and collision prevention |
| `DJLounge` | `status`, `updatedAt` descending | Status/time listing |
| `DJLounge` | `host`, `status` | Host lounge lookup |
| `QueueEvent` | `lounge`, `occurredAt` descending | Lounge event history |
| `QueueEvent` | `lounge`, `type`, `occurredAt` descending | Type-filtered history |
| `ChatMessage` | `lounge`, `createdAt` descending | Lounge chat history |
| `Interaction` | `lounge`, `type`, `createdAt` descending | Lounge interaction history |
| `Interaction` | `user`, `type`, `createdAt` descending | User recommendation history |
| `Interaction` | `coListeners`, `createdAt` descending | Co-listening lookup |
