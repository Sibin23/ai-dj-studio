const WINDOW_SIZE = 1000;
const TARGET_MS = 3000;
const samplesByOperation = new Map();

function recordGenerationLatency(operation, latencyMs) {
  if (typeof operation !== 'string' || !operation || !Number.isFinite(latencyMs) || latencyMs < 0) {
    throw new TypeError('A named operation and non-negative finite latency are required');
  }

  const samples = samplesByOperation.get(operation) || [];
  samples.push(latencyMs);
  if (samples.length > WINDOW_SIZE) {
    samples.shift();
  }
  samplesByOperation.set(operation, samples);

  const orderedSamples = [...samples].sort((left, right) => left - right);
  const p95Index = Math.ceil(orderedSamples.length * 0.95) - 1;
  const p95Ms = orderedSamples[p95Index];
  return {
    sampleCount: orderedSamples.length,
    p95Ms,
    p95WithinTarget: p95Ms < TARGET_MS,
  };
}

function clearGenerationLatencySamples() {
  samplesByOperation.clear();
}

module.exports = {
  TARGET_MS,
  clearGenerationLatencySamples,
  recordGenerationLatency,
};
