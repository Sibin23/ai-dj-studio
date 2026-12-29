const { reconcileQueueEvents } = require('../src/services/sessionAnalytics');

describe('queue event reconciliation', () => {
  test('matches completions and skips to prior starts and preserves unmatched events', () => {
    const reconciled = reconcileQueueEvents([
      { _id: 'start-1', type: 'started', track: { _id: 'track-a', title: 'A' }, actor: 'host', occurredAt: '2026-01-01T00:00:00Z' },
      { _id: 'start-2', type: 'started', track: { _id: 'track-b', title: 'B' }, actor: 'host', occurredAt: '2026-01-01T00:01:00Z' },
      { _id: 'complete-1', type: 'completed', track: { _id: 'track-a', title: 'A' }, actor: 'host', occurredAt: '2026-01-01T00:02:00Z' },
      { _id: 'skip-1', type: 'skipped', track: { _id: 'track-b', title: 'B' }, actor: 'host', occurredAt: '2026-01-01T00:03:00Z' },
      { _id: 'complete-orphan', type: 'completed', track: { _id: 'track-c', title: 'C' }, actor: 'host', occurredAt: '2026-01-01T00:04:00Z' },
      { _id: 'add-1', type: 'added', track: { _id: 'track-d', title: 'D' }, actor: 'listener', occurredAt: '2026-01-01T00:05:00Z' },
    ]);

    expect(reconciled.counts).toMatchObject({
      added: 1,
      started: 2,
      completed: 2,
      skipped: 1,
      matchedCompletions: 1,
      matchedSkips: 1,
      orphanTerminations: 1,
      openPlays: 0,
    });
    expect(reconciled.timeline.map(({ type }) => type)).toEqual([
      'started', 'started', 'completed', 'skipped', 'completed', 'added',
    ]);
  });

  test('orders equal timestamps deterministically and reports unfinished starts', () => {
    const reconciled = reconcileQueueEvents([
      { _id: 'b', type: 'started', track: 'track-a', actor: 'host', occurredAt: '2026-01-01T00:00:00Z' },
      { _id: 'a', type: 'started', track: 'track-b', actor: 'host', occurredAt: '2026-01-01T00:00:00Z' },
    ]);
    expect(reconciled.timeline.map(({ id }) => id)).toEqual(['a', 'b']);
    expect(reconciled.counts.openPlays).toBe(2);
  });
});
