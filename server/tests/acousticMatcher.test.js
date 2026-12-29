const {
  getCompatibleCamelotCodes,
  isBpmCompatible,
  isCamelotCompatible,
  rankSegueCandidates,
} = require('../src/engine/acousticMatcher');

const current = {
  _id: 'current',
  title: 'Current',
  acoustic: { bpm: 120, camelot: '8A', energy: 0.6, valence: 0.5 },
};

function candidate(_id, bpm, camelot, energy = 0.6, valence = 0.5) {
  return {
    _id,
    title: _id,
    acoustic: { bpm, camelot, energy, valence },
  };
}

describe('acoustic compatibility filters', () => {
  test('accepts BPM within eight percent and half/double time equivalents', () => {
    expect(isBpmCompatible(120, 129.6)).toBe(true);
    expect(isBpmCompatible(120, 60)).toBe(true);
    expect(isBpmCompatible(120, 240)).toBe(true);
    expect(isBpmCompatible(120, 130)).toBe(false);
    expect(isBpmCompatible(0, 120)).toBe(false);
  });

  test.each([
    ['120 BPM', 120, true],
    ['+8 percent', 129.6, true],
    ['-8 percent', 110.4, true],
    ['half time', 60, true],
    ['half time upper edge', 64.8, true],
    ['half time lower edge', 55.2, true],
    ['double time', 240, true],
    ['double time upper edge', 259.2, true],
    ['double time lower edge', 220.8, true],
    ['above +8 percent', 130, false],
    ['below -8 percent', 110, false],
    ['half time above tolerance', 65, false],
    ['half time below tolerance', 54, false],
    ['double time above tolerance', 260, false],
    ['double time below tolerance', 215, false],
  ])('applies the BPM segue rule at %s', (_rule, bpm, expected) => {
    const ranked = rankSegueCandidates(current, [candidate(`candidate-${bpm}`, bpm, '8A')]);
    expect(ranked.length > 0).toBe(expected);
  });

  test.each([
    ...Array.from({ length: 12 }, (_, index) => {
      const number = index + 1;
      return [`${number}A`, ['1A', '12A', '2A'].includes(`${number}A`)];
    }),
    ...Array.from({ length: 12 }, (_, index) => {
      const number = index + 1;
      return [`${number}B`, ['1B'].includes(`${number}B`)];
    }),
  ])('applies the Camelot compatibility rule to %s', (camelot, expected) => {
    const ranked = rankSegueCandidates(
      { ...current, acoustic: { ...current.acoustic, camelot: '1A' } },
      [candidate(`candidate-${camelot}`, 120, camelot)],
    );
    expect(ranked.length > 0).toBe(expected);
  });

  test.each([
    ['energy below range', { bpm: 120, camelot: '8A', energy: -0.01, valence: 0.5 }, false],
    ['energy minimum', { bpm: 120, camelot: '8A', energy: 0, valence: 0.5 }, true],
    ['energy maximum', { bpm: 120, camelot: '8A', energy: 1, valence: 0.5 }, true],
    ['energy above range', { bpm: 120, camelot: '8A', energy: 1.01, valence: 0.5 }, false],
    ['valence below range', { bpm: 120, camelot: '8A', energy: 0.5, valence: -0.01 }, false],
    ['valence minimum', { bpm: 120, camelot: '8A', energy: 0.5, valence: 0 }, true],
    ['valence maximum', { bpm: 120, camelot: '8A', energy: 0.5, valence: 1 }, true],
    ['valence above range', { bpm: 120, camelot: '8A', energy: 0.5, valence: 1.01 }, false],
    ['zero BPM', { bpm: 0, camelot: '8A', energy: 0.5, valence: 0.5 }, false],
    ['negative BPM', { bpm: -1, camelot: '8A', energy: 0.5, valence: 0.5 }, false],
    ['invalid Camelot code', { bpm: 120, camelot: '13A', energy: 0.5, valence: 0.5 }, false],
  ])('validates segue acoustic metadata: %s', (_rule, acoustic, expected) => {
    const ranked = rankSegueCandidates(current, [{
      _id: 'candidate',
      title: 'Candidate',
      acoustic,
    }]);
    expect(ranked.length > 0).toBe(expected);
  });

  test('accepts same, adjacent-wheel, and relative Camelot keys', () => {
    expect(isCamelotCompatible('8A', '8A')).toBe(true);
    expect(isCamelotCompatible('8A', '9A')).toBe(true);
    expect(isCamelotCompatible('1A', '12A')).toBe(true);
    expect(isCamelotCompatible('8A', '8B')).toBe(true);
    expect(isCamelotCompatible('8A', '10A')).toBe(false);
    expect(isCamelotCompatible('8A', '9B')).toBe(false);
    expect(getCompatibleCamelotCodes('1A')).toEqual(['1A', '1B', '12A', '2A']);
    expect(getCompatibleCamelotCodes('13A')).toEqual([]);
  });
});

describe('segue ranking', () => {
  test('keeps every simulated segue decision within BPM and Camelot hard constraints', () => {
    const compatibleBpms = [120, 129.6, 110.4, 60, 64.8, 55.2, 240, 259.2, 220.8];
    const compatibleKeys = ['8A', '8B', '7A', '9A'];

    for (let index = 0; index < 24; index += 1) {
      const bpm = compatibleBpms[index % compatibleBpms.length];
      const camelot = compatibleKeys[index % compatibleKeys.length];
      const decisions = rankSegueCandidates(current, [
        candidate(`valid-${index}`, bpm, camelot),
        candidate(`bad-bpm-${index}`, bpm + 10, '1A'),
        candidate(`bad-key-${index}`, 120, '10A'),
      ]);

      expect(decisions.map(({ track }) => track._id)).toContain(`valid-${index}`);
      for (const { track } of decisions) {
        expect(isBpmCompatible(current.acoustic.bpm, track.acoustic.bpm)).toBe(true);
        expect(isCamelotCompatible(current.acoustic.camelot, track.acoustic.camelot)).toBe(true);
      }
    }
  });

  test('hard-filters incompatible BPM and Camelot candidates', () => {
    const result = rankSegueCandidates(current, [
      candidate('bad-tempo', 140, '8A'),
      candidate('bad-key', 120, '10A'),
      candidate('good', 120, '8A'),
    ]);

    expect(result.map(({ track }) => track._id)).toEqual(['good']);
  });

  test('uses the 50/30/20 Camelot, BPM, and acoustic weights', () => {
    const result = rankSegueCandidates(current, [
      candidate('neighbor', 124.8, '9A', 0.6, 0.5),
      candidate('relative', 60, '8B', 0.6, 0.5),
    ]);

    expect(result[0].track._id).toBe('relative');
    expect(result[0].breakdown).toEqual({ camelot: 0.85, bpm: 1, acoustic: 1 });
    expect(result[0].score).toBe(0.925);
    expect(result[1].breakdown).toEqual({ camelot: 0.75, bpm: 0.5, acoustic: 1 });
    expect(result[1].score).toBe(0.725);
  });

  test('sentiment bursts bias compatible segue scores toward faster/higher or slower/lower tracks', () => {
    const candidates = [
      candidate('upbeat', 129, '8A', 0.9, 0.5),
      candidate('downbeat', 111, '8A', 0.1, 0.5),
    ];
    const weights = { camelot: 0.45, tempo: 0.35, energy: 0.15, valence: 0.05 };
    const positive = rankSegueCandidates(current, candidates, {
      sentimentProfile: { polarity: 'positive', active: true, weights },
    });
    const negative = rankSegueCandidates(current, candidates, {
      sentimentProfile: { polarity: 'negative', active: true, weights },
    });

    expect(positive[0].track._id).toBe('upbeat');
    expect(negative[0].track._id).toBe('downbeat');
    expect(positive[0].breakdown.weights).toEqual(weights);
  });

  test('sorts exact-score ties deterministically and applies a result limit', () => {
    const candidates = [
      candidate('track-z', 120, '8A'),
      candidate('track-a', 120, '8A'),
      candidate('track-m', 120, '8A'),
    ];
    const first = rankSegueCandidates(current, candidates, { limit: 2 });
    const second = rankSegueCandidates(current, [...candidates].reverse(), { limit: 2 });

    expect(first.map(({ track }) => track._id)).toEqual(['track-a', 'track-m']);
    expect(second.map(({ track }) => track._id)).toEqual(['track-a', 'track-m']);
  });

  test('does not mutate the source tracks and rejects invalid ranking limits', () => {
    const before = JSON.stringify(current);
    rankSegueCandidates(current, [candidate('compatible', 120, '8A')]);
    expect(JSON.stringify(current)).toBe(before);
    expect(() => rankSegueCandidates(current, [], { limit: -1 })).toThrow(RangeError);
  });
});
