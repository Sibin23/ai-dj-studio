const mongoose = require('mongoose');
const {
  answerListenerQuestion,
  generateTransitionScript,
} = require('../src/engine/ragService');

const currentTrack = {
  _id: 'track-current',
  title: 'Neon Drift',
  artists: ['Sample'],
  acoustic: { bpm: 120, camelot: '8A' },
};
const nextTrack = {
  _id: 'track-next',
  title: 'Afterglow',
  artists: ['Sample'],
  acoustic: { bpm: 120, camelot: '8A' },
};

describe('timeline-grounded outro scripts', () => {
  test('uses recorded outro cues and cites their exact timeline entry', () => {
    const timeline = [
      {
        type: 'track_started',
        track: { _id: 'track-current', title: 'Neon Drift', artists: ['Sample'] },
        occurredAt: '2025-01-01T00:00:00.000Z',
        metadata: { outroCue: 'Let the final pad ring out.' },
      },
    ];

    const result = generateTransitionScript(currentTrack, nextTrack, timeline, 'lounge-1');

    expect(result.text).toContain('Let the final pad ring out.');
    expect(result.hedged).toBe(false);
    expect(result.sourceEvents).toEqual([{
      sourceId: 'lounge-1:timeline:0',
      loungeId: 'lounge-1',
      timelineIndex: 0,
      type: 'track_started',
      occurredAt: '2025-01-01T00:00:00.000Z',
      trackId: 'track-current',
      track: { title: 'Neon Drift', artists: ['Sample'] },
      excerpt: 'Let the final pad ring out.',
    }]);
  });

  test('hedges when no next-track metadata or recorded outro cue exists', () => {
    const result = generateTransitionScript(currentTrack, nextTrack, [], 'lounge-1');
    expect(result.hedged).toBe(true);
    expect(result.sourceEvents).toEqual([]);
    expect(result.text).toMatch(/No recorded outro cue/);
  });

  test('does not invent transition details when track metadata is missing', () => {
    const result = generateTransitionScript(
      { ...currentTrack, acoustic: null },
      nextTrack,
      [],
      'lounge-1',
    );
    expect(result.hedged).toBe(true);
    expect(result.text).toMatch(/enough track metadata/i);
    expect(result.sourceEvents).toEqual([]);
  });
});

describe('timeline-grounded listener answers', () => {
  test('answers from relevant metadata and returns a timeline citation', () => {
    const timeline = [{
      type: 'track_started',
      track: { _id: 'track-current', title: 'Neon Drift', artists: ['Sample'] },
      occurredAt: '2025-01-01T00:00:00.000Z',
      metadata: { answer: 'The outro cue is a soft fade.' },
    }];

    const result = answerListenerQuestion('What was the outro cue?', timeline, 'lounge-1');

    expect(result.answer).toContain('The outro cue is a soft fade.');
    expect(result.hedged).toBe(false);
    expect(result.sourceEvents[0]).toMatchObject({
      loungeId: 'lounge-1',
      timelineIndex: 0,
      trackId: 'track-current',
      type: 'track_started',
    });
  });

  test('returns a clear hedge and no fabricated citations when nothing matches', () => {
    const result = answerListenerQuestion('Who requested a saxophone solo?', [], 'lounge-1');
    expect(result.hedged).toBe(true);
    expect(result.sourceEvents).toEqual([]);
    expect(result.answer).toMatch(/don't want to guess/);
  });

  test('normalizes Mongoose ObjectIds in populated timeline citations', () => {
    const loungeId = new mongoose.Types.ObjectId();
    const eventId = new mongoose.Types.ObjectId();
    const trackId = new mongoose.Types.ObjectId();
    const timeline = [{
      _id: eventId,
      type: 'track_started',
      track: { _id: trackId, title: 'Neon Drift', artists: ['Sample'] },
      occurredAt: new Date('2025-01-01T00:00:00.000Z'),
    }];

    const result = answerListenerQuestion('Which track started?', timeline, loungeId);

    expect(result.sourceEvents).toHaveLength(1);
    expect(result.sourceEvents[0]).toMatchObject({
      sourceId: String(eventId),
      loungeId: String(loungeId),
      trackId: String(trackId),
      track: { title: 'Neon Drift', artists: ['Sample'] },
    });
  });
});
