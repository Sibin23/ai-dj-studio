# Test report and retrospective

## Verification summary

Latest recorded validation for the implementation:

| Area | Result |
| --- | --- |
| Server Jest suite | **112 tests passed** |
| Server Node test suite | **19 tests passed** |
| Client chat/XSS regression | **Passed**; script-shaped chat text renders as text in the real `BanterFeed` component |
| Client production build | **Passed** |
| Clean-room setup | **Passed** from a separate source copy without the existing `.env` or `node_modules`; both packages installed, tracks seeded, API `/health` returned `200` with MongoDB connected, and React/Vite served and authenticated successfully on the README ports |
| Live submission walkthrough | **Passed**; two browser sessions, live queue reorder, positive sentiment burst, segue/Q&A citations, Soundclash resolution/queue splice, and an observed listener `403` for admin track creation |
| Built-in sentiment sanity set | **30/30 labeled examples (100%)** |
| Built-in recommendation sanity set | **Precision@5 = 1.00 across 3 synthetic cases** |
| Live crowd/API/AI load run | **Passed target checks** in a five-client local run: 10 concurrent votes, 25 chat messages, 20 REST samples, and 10 segue samples |

The [walkthrough video](../evidence/submission-walkthrough.mp4), [scenario results and RBAC proof](../evidence/walkthrough-results.json), [clean-room KPI report](../evidence/clean-room-kpi-report.json), and captured [server](../evidence/server-tests.txt) and [client](../evidence/client-tests-and-build.txt) output are included in `evidence/`. The sentiment and recommendation figures are offline sanity checks using built-in labeled/synthetic cases, not held-out production evaluation; they do not establish model generalization.

## PRD KPI status

| Target | Current evidence | Status |
| --- | --- | --- |
| Queue state sync drift < 100 ms | Max receipt skew **0.78 ms**, 35 measured events; final queue consistent. | Met in this local run |
| Socket.io fan-out < 500 ms | P95 **12.60 ms**, 35 measured events. | Met in this local run |
| Non-AI REST P95 < 200 ms | P95 **4.91 ms**, 20 requests. | Met in this local run |
| AI segue generation P95 < 3 s | End-to-end P95 **14.09 ms** and server generation P95 **3.24 ms**, 10 requests. | Met in this local run |
| Sentiment accuracy >= 85% | Built-in labeled sanity set: **30/30 (100%)**. | Fixture check passes; not a representative evaluation |
| Recommendation Precision@5 >= 0.6 | Three synthetic cases: **1.00**. | Synthetic check passes; not a held-out evaluation |

The live measurements are a single Windows 10.0.26300 / Node v23.9.0 / npm 11.2.0 run against an isolated local MongoDB database, with five generated test accounts; they are not a capacity guarantee. The crowd runner creates a lounge and persists test history; it does not clean up generated data. Repeat using the isolated-database instructions in [`server/scripts/README.md`](../server/scripts/README.md), and supply representative labeled sentiment and held-out recommendation datasets before interpreting model-quality KPIs.

## Coverage highlights

Automated checks cover queue voting and deterministic ordering, join/reconnect snapshots, disconnect behavior, acoustic hard constraints and ranking, sentiment shifts, timeline citation/hedging, four-role REST/socket authorization, validation and sanitization, and structured log redaction. Tests include simulated segue decisions and negative/positive chat bursts. The offline benchmark command is `npm run benchmark:kpis` from `server`; the live simulator and report steps are in the load-test guide.

## Retrospective and scope deviations

- The application has a deterministic local acoustic matcher and timeline-grounded response service. External LLM generation and vector-search RAG were not integrated; `LLM_API_KEY` is nevertheless required by startup configuration.
- Live rooms are in-memory and single-process. They are not shared across instances, and room state is not a durable restart-recovery mechanism. A host disconnect freezes queue/playback mutations rather than promoting someone implicitly.
- Sample WAV serving exists, but user uploads do not.
- No Dockerfile/Compose configuration was delivered.
- A separate source-copy check installed both packages, seeded three tracks, started the API and React client using README setup, and authenticated a fresh browser session. The five-client load run passed the configured latency/sync thresholds in this local environment; it is not a production-scale benchmark.
- The Git history includes the completed-project snapshot and this defense-prep documentation update on `main`, plus a separate baseline checkpoint outside its ancestry; it is not a full incremental development history. Audits found no tracked `.env`, `node_modules`, `dist`, `build`, or `coverage` paths and no high-confidence credential-pattern matches. The local root `.env` is ignored and untracked.
- Prior dependency review noted two critical MongoDB-driver advisories through the current Mongoose dependency tree. No forced breaking major upgrade was made; dependency remediation should be planned and verified separately.

## Recommended next steps

1. Re-run setup and tests from the tagged commit when preparing a release on another machine.
2. Repeat load testing at 10–25 clients and with representative datasets/workloads; archive each report with sample counts and environment details.
3. Evaluate sentiment and recommendations against a labeled dataset and held-out interaction set, not built-in synthetic examples.
4. Decide whether production deployment requires durable/distributed lounge state, external AI generation, audio uploads, and container orchestration.
5. Recover the original incremental development history if it must be preserved; do not reconstruct it from the final snapshot. Remediate the MongoDB advisory through a tested dependency upgrade.
