# Load and KPI benchmarks

Run all live load tests only against an isolated local/test database. The crowd runner creates a new lounge and persists queue, chat, and interaction history; it does not delete test data.

## Live Socket.io and API load

1. Start MongoDB, seed compatible tracks with `npm run seed:tracks`, and start the API with `npm start`.
2. Register at least five distinct test accounts with `POST /api/auth/register`.
3. Set the base URL and account credentials in the shell. Do not commit credentials:

   ```powershell
   $env:LOAD_BASE_URL = "http://127.0.0.1:3000"
   $env:LOAD_CLIENTS_JSON = '[{"email":"load1@example.test","password":"replace-me-1"},{"email":"load2@example.test","password":"replace-me-2"},{"email":"load3@example.test","password":"replace-me-3"},{"email":"load4@example.test","password":"replace-me-4"},{"email":"load5@example.test","password":"replace-me-5"}]'
   ```

4. Run `npm run simulate:crowd` for concurrent votes, chat bursts, join snapshots, and Socket.io fan-out, or `npm run loadtest` for those actions plus REST, AI segue, and offline KPI benchmarks.

`loadtest` writes `reports/load-test-latest.json` by default. Override the destination with `LOAD_REPORT_PATH`. The load is bounded to 5-25 clients and 1-20 chat messages per client. The reported queue sync drift is the maximum receipt skew of a queue update across connected clients; fan-out latency is measured from emit to last client receipt. AI P95 is reported both end-to-end and from the server's generation field.

## Sentiment and recommendation KPIs

`npm run benchmark:kpis` runs without a server. Its built-in sentiment examples and synthetic recommendation cases are sanity checks, not a production-quality estimate. For real evaluation sets, provide JSON files:

- `KPI_SENTIMENT_DATASET`: array of `{ "text": "...", "label": "positive|neutral|negative" }`
- `KPI_RECOMMENDATION_DATASET`: array of cases with `userId`, `userInteractions`, `coListenerInteractions`, `candidateTracks` (at least five), and relevant candidate IDs in `relevantTrackIds`.

For recommendation cases, interaction rows use the production scorer shape, for example `{ "type": "like", "track": { "_id": "...", "acoustic": { "bpm": 120, "camelot": "8A", "energy": 0.6, "valence": 0.5 } } }`. Candidate tracks need `_id` and valid acoustic metadata. The benchmark reports mean Precision@5 across cases.

The shareable Postman collection is `../../postman/AI-DJ-Studio.postman_collection.json`. Configure its `baseUrl`, then use Register/Login and Create Lounge to populate its collection variables. Use an admin token for the admin-only track request.
