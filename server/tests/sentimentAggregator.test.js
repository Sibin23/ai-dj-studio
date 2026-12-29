const {
  SentimentAggregator,
  classifySentiment,
} = require('../src/engine/sentimentAggregator');

describe('chat sentiment aggregation', () => {
  test('classifies polarity and handles basic negation', () => {
    expect(classifySentiment('That was a great banger')).toBe('positive');
    expect(classifySentiment('This is boring and awful')).toBe('negative');
    expect(classifySentiment('Not great')).toBe('negative');
    expect(classifySentiment("I don't love it")).toBe('negative');
    expect(classifySentiment('What time is the next track?')).toBe('neutral');
  });

  test('applies energy and tempo weighting only after a deliberate positive burst', () => {
    const aggregator = new SentimentAggregator({
      windowMs: 1000,
      maxMessages: 100,
      burstWindowMs: 200,
      burstMinMessages: 5,
      burstPolarityRatio: 0.7,
    });
    let update;
    for (let index = 0; index < 5; index += 1) {
      update = aggregator.ingestMessage('lounge-1', `user-${index}`, 'Great vibe!', 1000 + index * 10);
    }

    expect(update.toneBurst).toMatchObject({
      polarity: 'positive',
      ratio: 1,
      messageCount: 5,
    });
    expect(update.mixProfile).toMatchObject({
      polarity: 'positive',
      active: true,
      tempoDirection: 'faster',
      energyDirection: 'higher',
      weights: { camelot: 0.45, tempo: 0.35, energy: 0.15, valence: 0.05 },
    });
    expect(aggregator.getSnapshot('lounge-1', 1300).counts.positive).toBe(5);

    const expired = aggregator.getSnapshot('lounge-1', 2100);
    expect(expired.totalMessages).toBe(0);
    expect(expired.mixProfile.polarity).toBe('neutral');
  });

  test('shifts the active mix profile from negative to positive after deliberate bursts', () => {
    const aggregator = new SentimentAggregator({
      windowMs: 5000,
      burstWindowMs: 200,
      burstMinMessages: 5,
      burstPolarityRatio: 0.7,
    });

    let update;
    for (let index = 0; index < 5; index += 1) {
      update = aggregator.ingestMessage('lounge-1', `negative-${index}`, 'This is awful and boring', 1000 + index * 10);
    }
    expect(update.toneBurst.polarity).toBe('negative');
    expect(update.mixProfile).toMatchObject({
      polarity: 'negative',
      tempoDirection: 'slower',
      energyDirection: 'lower',
    });

    for (let index = 0; index < 5; index += 1) {
      update = aggregator.ingestMessage('lounge-1', `positive-${index}`, 'Great vibe!', 2000 + index * 10);
    }
    expect(update.toneBurst.polarity).toBe('positive');
    expect(update.mixProfile).toMatchObject({
      polarity: 'positive',
      tempoDirection: 'faster',
      energyDirection: 'higher',
    });
  });

  test('ignores neutral bursts and bounds the rolling message window', () => {
    const aggregator = new SentimentAggregator({
      windowMs: 1000,
      maxMessages: 5,
      burstWindowMs: 200,
      burstMinMessages: 5,
      burstPolarityRatio: 0.7,
    });
    let update;
    for (let index = 0; index < 5; index += 1) {
      update = aggregator.ingestMessage('lounge-1', `user-${index}`, 'Next track?', 1000 + index * 10);
    }
    expect(update.toneBurst).toBeNull();
    expect(update.totalMessages).toBe(5);

    const pruned = aggregator.ingestMessage('lounge-1', 'user-new', 'Nice track', 2500);
    expect(pruned.totalMessages).toBe(1);
    expect(pruned.counts.positive).toBe(1);
  });
});
