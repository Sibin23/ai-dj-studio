const {
  clear,
  openBattle,
  recordVote,
  resolveBattle,
  setQueueSplicePending,
} = require('../src/state/soundclash');

const candidates = [
  { trackId: 'track-a', title: 'A', artists: ['One'] },
  { trackId: 'track-b', title: 'B', artists: ['Two'] },
  { trackId: 'track-c', title: 'C', artists: ['Three'] },
];

describe('Soundclash battle state', () => {
  beforeEach(() => clear());

  test('requires two to four unique candidates and rejects concurrent battles', () => {
    expect(openBattle('lounge-1', [candidates[0]], 'host', 1000).code)
      .toBe('INVALID_CANDIDATES');
    expect(openBattle('lounge-1', candidates, 'host', 1000, 30_000).ok).toBe(true);
    expect(openBattle('lounge-1', candidates.slice(0, 2), 'host', 1001).code)
      .toBe('BATTLE_IN_PROGRESS');
  });

  test('tracks one vote per participant and resolves live tallies server-side', () => {
    openBattle('lounge-1', candidates, 'host', 1000, 30_000);
    expect(recordVote('lounge-1', 'user-a', 'track-b', 2000).battle.candidates[1].votes).toBe(1);
    expect(recordVote('lounge-1', 'user-a', 'track-a', 2001).code).toBe('ALREADY_VOTED');
    recordVote('lounge-1', 'user-b', 'track-b', 2002);
    recordVote('lounge-1', 'user-c', 'track-c', 2003);

    expect(resolveBattle('lounge-1', 29_999)).toBeNull();
    const resolved = resolveBattle('lounge-1', 31_000);
    expect(resolved.status).toBe('resolved');
    expect(resolved.winnerTrackId).toBe('track-b');
    expect(resolved.candidates.map((candidate) => candidate.votes)).toEqual([0, 2, 1]);
  });

  test('uses original candidate order for ties and can hold a splice while queue is frozen', () => {
    openBattle('lounge-1', candidates, 'host', 1000, 1000);
    recordVote('lounge-1', 'user-a', 'track-c', 1100);
    recordVote('lounge-1', 'user-b', 'track-b', 1101);

    const resolved = resolveBattle('lounge-1', 2000);
    expect(resolved.winnerTrackId).toBe('track-b');
    expect(setQueueSplicePending('lounge-1', true).queueSplicePending).toBe(true);
    expect(setQueueSplicePending('lounge-1', false).queueSplicePending).toBe(false);
  });
});
