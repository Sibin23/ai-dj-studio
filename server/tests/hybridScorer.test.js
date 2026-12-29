const {
  buildAcousticProfile,
  scoreRecommendations,
} = require('../src/recs/hybridScorer');

function track(id, bpm, camelot, energy = 0.6, valence = 0.5) {
  return {
    _id: id,
    title: id,
    artists: ['Test artist'],
    acoustic: { bpm, camelot, energy, valence },
  };
}

describe('hybrid recommendation scoring', () => {
  test('builds a weighted acoustic profile from positive interactions', () => {
    const profile = buildAcousticProfile([
      { type: 'play', track: track('one', 120, '8A', 0.4, 0.5) },
      { type: 'like', track: track('two', 60, '8B', 0.8, 0.7) },
    ]);

    expect(profile.bpm).toBeCloseTo((120 * 0.55 + 120) / 1.55);
    expect(profile.camelot).toBe('8B');
    expect(profile.energy).toBeCloseTo((0.4 * 0.55 + 0.8) / 1.55);
    expect(profile.valence).toBeCloseTo((0.5 * 0.55 + 0.7) / 1.55);
  });

  test('combines acoustic preferences and co-listener activity deterministically', () => {
    const userInteractions = [
      { type: 'like', track: track('seen-track', 120, '8A', 0.7, 0.6) },
    ];
    const candidates = [
      track('acoustic-fit', 60, '8B', 0.7, 0.6),
      track('peer-fit', 100, '8A', 0.1, 0.1),
      track('unrelated', 210, '3B', 0.9, 0.9),
    ];
    const coListenerInteractions = [
      { user: 'peer-a', type: 'like', track: candidates[1] },
      { user: 'peer-a', type: 'play', track: candidates[1] },
      { user: 'peer-b', type: 'completion', track: candidates[1] },
    ];
    const first = scoreRecommendations({
      userId: 'listener',
      userInteractions,
      coListenerInteractions,
      candidateTracks: candidates,
      limit: 3,
    });
    const second = scoreRecommendations({
      userId: 'listener',
      userInteractions,
      coListenerInteractions: [...coListenerInteractions].reverse(),
      candidateTracks: [...candidates].reverse(),
      limit: 3,
    });

    expect(first.map(({ track: resultTrack }) => resultTrack._id))
      .toEqual(second.map(({ track: resultTrack }) => resultTrack._id));
    expect(first[0].track._id).toBe('peer-fit');
    expect(first.find(({ track: resultTrack }) => resultTrack._id === 'peer-fit').breakdown.coListening)
      .toBeGreaterThan(0);
    expect(first.some(({ track: resultTrack }) => resultTrack._id === 'seen-track')).toBe(false);
  });

  test('does not inflate a peer score from duplicate events and rejects malformed candidates', () => {
    const candidate = track('candidate', 100, '8A');
    const result = scoreRecommendations({
      userId: 'listener',
      coListenerInteractions: [
        { user: 'peer', type: 'like', track: candidate },
        { user: 'peer', type: 'like', track: candidate },
        { user: 'listener', type: 'like', track: candidate },
      ],
      candidateTracks: [
        candidate,
        { ...track('bad-energy', 100, '8A'), acoustic: { bpm: 100, camelot: '8A', energy: 1.2, valence: 0.5 } },
      ],
    });

    expect(result).toHaveLength(1);
    expect(result[0].breakdown.coListening).toBe(1);
  });

  test('provides deterministic cold-start results and validates recommendation limits', () => {
    const result = scoreRecommendations({
      userId: 'new-listener',
      candidateTracks: [track('track-b', 90, '7A'), track('track-a', 130, '9B')],
    });
    expect(result.map(({ track: resultTrack }) => resultTrack._id)).toEqual(['track-a', 'track-b']);
    expect(() => scoreRecommendations({ candidateTracks: [], limit: 51 })).toThrow(RangeError);
  });
});
