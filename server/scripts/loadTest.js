const fs = require('node:fs/promises');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { runKpiBenchmarks } = require('./benchmarkKpis');
const { readConfig, requestJson, simulateCrowd, startCrowd } = require('./simulateCrowd');

function readSampleCount(name, fallback) {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < 1 || value > 100) {
    throw new Error(`${name} must be an integer between 1 and 100`);
  }
  return value;
}

function percentile95(samples) {
  const sorted = [...samples].sort((left, right) => left - right);
  return sorted.length
    ? Number(sorted[Math.ceil(sorted.length * 0.95) - 1].toFixed(2))
    : null;
}

async function timeRequests(count, operation) {
  const samples = [];
  const results = [];
  for (let index = 0; index < count; index += 1) {
    const startedAt = performance.now();
    results.push(await operation(index));
    samples.push(performance.now() - startedAt);
  }
  return { samples, results };
}

async function runLoadTest() {
  const config = readConfig();
  const restSampleCount = readSampleCount('LOAD_REST_SAMPLES', 20);
  const aiSampleCount = readSampleCount('LOAD_AI_SAMPLES', 10);
  const reportPath = path.resolve(
    process.env.LOAD_REPORT_PATH || path.join(__dirname, '../reports/load-test-latest.json'),
  );
  let session;

  try {
    session = await startCrowd(config);
    const crowd = await simulateCrowd(session);
    const hostToken = session.clients[0].user.accessToken;
    const rest = await timeRequests(restSampleCount, () =>
      requestJson(config.baseUrl, '/api/v1/tracks', { token: hostToken }));
    const ai = await timeRequests(aiSampleCount, () =>
      requestJson(config.baseUrl, `/api/v1/lounges/${session.loungeId}/ai/segue`, {
        token: hostToken,
        method: 'POST',
        body: { limit: 5 },
      }));
    const benchmark = runKpiBenchmarks();
    const restP95Ms = percentile95(rest.samples);
    const aiP95Ms = percentile95(ai.samples);
    const internalAiP95Ms = percentile95(ai.results.map((result) => result.generationLatencyMs));
    const targets = {
      queueStateSyncDrift: {
        measuredMs: crowd.queueStateSyncDrift.maxMs,
        limitMs: 100,
        passed: crowd.queueStateSyncDrift.maxMs < 100 &&
          crowd.queueStateSyncDrift.finalQueueConsistent,
      },
      socketFanout: {
        measuredP95Ms: crowd.socketFanout.p95Ms,
        limitMs: 500,
        passed: crowd.socketFanout.p95Ms < 500,
      },
      nonAiRest: {
        measuredP95Ms: restP95Ms,
        limitMs: 200,
        passed: restP95Ms < 200,
      },
      aiTransition: {
        measuredEndToEndP95Ms: aiP95Ms,
        measuredServerGenerationP95Ms: internalAiP95Ms,
        limitMs: 3000,
        passed: aiP95Ms < 3000,
      },
      sentimentAccuracy: {
        measured: benchmark.sentiment.accuracy,
        target: benchmark.sentiment.target,
        passed: benchmark.sentiment.passed,
      },
      recommendationPrecisionAt5: {
        measured: benchmark.recommendation.precisionAt5,
        target: benchmark.recommendation.target,
        passed: benchmark.recommendation.passed,
      },
    };
    const report = {
      generatedAt: new Date().toISOString(),
      baseUrl: config.baseUrl,
      loungeId: session.loungeId,
      benchmarkDataNote: benchmark.dataset,
      load: {
        ...crowd,
        nonAiRest: {
          sampleCount: rest.samples.length,
          p95Ms: restP95Ms,
          maxMs: Number(Math.max(...rest.samples).toFixed(2)),
        },
        aiTransition: {
          sampleCount: ai.samples.length,
          endToEndP95Ms: aiP95Ms,
          serverGenerationP95Ms: internalAiP95Ms,
        },
      },
      offlineBenchmarks: benchmark,
      targets,
      passed: Object.values(targets).every((target) => target.passed),
      reportPath,
    };

    await fs.mkdir(path.dirname(reportPath), { recursive: true });
    await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify(report, null, 2));
    return report;
  } finally {
    if (session) session.close();
  }
}

if (require.main === module) {
  runLoadTest().then((report) => {
    if (!report.passed) process.exitCode = 1;
  }).catch((error) => {
    console.error(`Load test failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { percentile95, runLoadTest };
