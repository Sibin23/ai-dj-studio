# AI DJ Studio

AI DJ Studio is a MERN Track A prototype: a React/Vite client and an Express, Socket.io, and Mongoose API backed by MongoDB. It supports DJ lounges, queue voting, timeline-grounded segue/Q&A responses, sentiment, Soundclash, session analytics, and hybrid recommendations.

## Requirements and clean setup

- Node.js 18 or later and npm
- MongoDB reachable by the server
- A provider API key for `LLM_API_KEY` (required by configuration; current segue and Q&A generation use deterministic local code)

From the project root, make a private environment file and fill its placeholders:

```powershell
Copy-Item .env.example .env
```

| Variable | Required value |
| --- | --- |
| `MONGODB_URI` | `mongodb://` or `mongodb+srv://` URI with a database |
| `JWT_ACCESS_SECRET` | Random secret, at least 32 characters |
| `JWT_REFRESH_SECRET` | Different random secret, at least 32 characters |
| `LLM_API_KEY` | Provider key; configuration currently requires it |
| `PORT` | Integer from 1 to 65535 (example: `3000`) |
| `CORS_ORIGIN` | One HTTP(S) origin (example: `http://localhost:5173`) |

`.env` is ignored by [`.gitignore`](./.gitignore); `.env.example` contains placeholders only. Do not commit credentials.

Install dependencies in each package:

```powershell
Set-Location server
npm install
Set-Location ..\client
npm install
Set-Location ..
```

Seed the three sample tracks (and their local WAV references), then start the API in a terminal:

```powershell
Set-Location server
npm run seed:tracks
npm start
```

Start the client in a second terminal:

```powershell
Set-Location client
npm run dev
```

The API listens on `PORT`; the Vite client defaults to port `5173`. `GET /health` returns `200` when MongoDB is connected and `503` when disconnected. There is no Dockerfile or Compose configuration yet; MongoDB and the environment must be provisioned separately.

## Tests and benchmarks

```powershell
Set-Location server
npm test
npm run benchmark:kpis
```

The client has a render-level chat XSS regression test and production build:

```powershell
Set-Location client
npm test
npm run build
```

For live socket, REST, and AI endpoint measurements, first start MongoDB/API, seed tracks, and register at least five distinct test accounts. Then follow [load-test setup](./server/scripts/README.md) and run `npm run loadtest` from `server`. It writes a JSON report to `server/reports/load-test-latest.json`; live tests create a lounge and leave its history in the test database.

## Submission evidence

The captured [two-session walkthrough](./evidence/submission-walkthrough.mp4) is accompanied by its [scenario results and RBAC response](./evidence/walkthrough-results.json), a [five-client clean-room KPI report](./evidence/clean-room-kpi-report.json), the [server test output](./evidence/server-tests.txt), and [client test/build output](./evidence/client-tests-and-build.txt).

## References

- [Architecture and scope](./docs/architecture.md)
- [REST and Socket.io reference](./docs/api-websocket.md)
- [Mongoose schemas and ER diagram](./docs/data-model.md)
- [Test report and retrospective](./docs/test-report.md)
- [Technical walkthrough and defense notes](./docs/technical-walkthrough-defense.md)
- [Postman collection](./postman/AI-DJ-Studio.postman_collection.json)
