const {
  clearGenerationLatencySamples,
  recordGenerationLatency,
} = require('../src/engine/latencyTracker');

describe('generation latency tracking', () => {
  beforeEach(() => clearGenerationLatencySamples());

  test('reports a rolling nearest-rank P95 per operation and checks the 3-second target', () => {
    let stats;
    for (let latencyMs = 1; latencyMs <= 20; latencyMs += 1) {
      stats = recordGenerationLatency('segue', latencyMs);
    }

    expect(stats).toEqual({
      sampleCount: 20,
      p95Ms: 19,
      p95WithinTarget: true,
    });
    expect(recordGenerationLatency('listener_question', 3000)).toEqual({
      sampleCount: 1,
      p95Ms: 3000,
      p95WithinTarget: false,
    });
  });

  test('rejects invalid measurements', () => {
    expect(() => recordGenerationLatency('', 20)).toThrow(TypeError);
    expect(() => recordGenerationLatency('segue', Number.NaN)).toThrow(TypeError);
    expect(() => recordGenerationLatency('segue', -1)).toThrow(TypeError);
  });
});
