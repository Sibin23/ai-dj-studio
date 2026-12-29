const WINDOW_MS = 60_000;
const MAX_MESSAGES = 100;
const BURST_WINDOW_MS = 20_000;
const BURST_MIN_MESSAGES = 5;
const BURST_POLARITY_RATIO = 0.7;

const POSITIVE_WORDS = new Set([
  'amazing', 'awesome', 'beautiful', 'banger', 'brilliant', 'enjoy', 'excellent',
  'fire', 'fun', 'good', 'great', 'happy', 'love', 'lovely', 'nice', 'perfect', 'vibe',
  'wonderful', 'yes',
]);
const NEGATIVE_WORDS = new Set([
  'annoying', 'awful', 'bad', 'boring', 'dislike', 'hate', 'horrible', 'mad',
  'sad', 'slow', 'terrible', 'tired', 'ugh', 'worse', 'worst',
]);
const NEGATIONS = new Set(['cannot', 'dont', 'never', 'no', 'not']);

const NEUTRAL_PROFILE = Object.freeze({
  polarity: 'neutral',
  active: false,
  tempoDirection: 'match',
  energyDirection: 'match',
  weights: Object.freeze({ camelot: 0.5, tempo: 0.3, energy: 0.1, valence: 0.1 }),
  expiresAt: null,
});
const BURST_PROFILES = Object.freeze({
  positive: Object.freeze({
    polarity: 'positive',
    active: true,
    tempoDirection: 'faster',
    energyDirection: 'higher',
    weights: Object.freeze({ camelot: 0.45, tempo: 0.35, energy: 0.15, valence: 0.05 }),
  }),
  negative: Object.freeze({
    polarity: 'negative',
    active: true,
    tempoDirection: 'slower',
    energyDirection: 'lower',
    weights: Object.freeze({ camelot: 0.45, tempo: 0.35, energy: 0.15, valence: 0.05 }),
  }),
});

function classifySentiment(text) {
  const words = (String(text || '').toLowerCase().match(/[a-z0-9']+/g) || [])
    .map((word) => word.replace(/'/g, ''));
  let positive = 0;
  let negative = 0;

  words.forEach((word, index) => {
    const previousWord = (words[index - 1] || '').replace(/'/g, '');
    const isNegated = NEGATIONS.has(previousWord);
    if (POSITIVE_WORDS.has(word)) {
      if (isNegated) negative += 1;
      else positive += 1;
    } else if (NEGATIVE_WORDS.has(word)) {
      if (isNegated) positive += 1;
      else negative += 1;
    }
  });

  if (positive === negative) {
    return 'neutral';
  }
  return positive > negative ? 'positive' : 'negative';
}

function emptyCounts() {
  return { positive: 0, neutral: 0, negative: 0 };
}

function cloneProfile(profile, expiresAt = null) {
  return {
    ...profile,
    weights: { ...profile.weights },
    expiresAt,
  };
}

class SentimentAggregator {
  constructor(options = {}) {
    this.windowMs = options.windowMs || WINDOW_MS;
    this.maxMessages = options.maxMessages || MAX_MESSAGES;
    this.burstWindowMs = options.burstWindowMs || BURST_WINDOW_MS;
    this.burstMinMessages = options.burstMinMessages || BURST_MIN_MESSAGES;
    this.burstPolarityRatio = options.burstPolarityRatio || BURST_POLARITY_RATIO;
    this.rooms = new Map();
  }

  getRoom(loungeId) {
    const key = String(loungeId);
    if (!this.rooms.has(key)) {
      this.rooms.set(key, {
        messages: [],
        profile: NEUTRAL_PROFILE,
        profileExpiresAt: null,
        lastBurstAt: null,
      });
    }
    return this.rooms.get(key);
  }

  prune(room, now) {
    const cutoff = now - this.windowMs;
    room.messages = room.messages.filter((message) => message.timestamp >= cutoff);
    if (room.messages.length > this.maxMessages) {
      room.messages = room.messages.slice(-this.maxMessages);
    }
    if (room.profileExpiresAt !== null && now >= room.profileExpiresAt) {
      room.profile = NEUTRAL_PROFILE;
      room.profileExpiresAt = null;
    }
  }

  analyze(loungeId, room, now, toneBurst = null) {
    const counts = emptyCounts();
    for (const message of room.messages) {
      counts[message.polarity] += 1;
    }
    const totalMessages = room.messages.length;
    const score = totalMessages === 0
      ? 0
      : (counts.positive - counts.negative) / totalMessages;
    const percentages = totalMessages === 0
      ? { positive: 0, neutral: 0, negative: 0 }
      : Object.fromEntries(Object.entries(counts).map(([polarity, count]) => [
        polarity,
        Math.round((count / totalMessages) * 100),
      ]));
    const dominant = counts.positive > counts.negative
      ? 'positive'
      : counts.negative > counts.positive
        ? 'negative'
        : 'neutral';
    const mixProfile = cloneProfile(room.profile, room.profileExpiresAt);

    return {
      loungeId: String(loungeId),
      windowMs: this.windowMs,
      totalMessages,
      counts,
      percentages,
      score: Number(score.toFixed(3)),
      dominant,
      toneBurst,
      mixProfile,
      generatedAt: now,
    };
  }

  ingestMessage(loungeId, userId, text, timestamp = Date.now()) {
    if (typeof text !== 'string' || !Number.isFinite(timestamp)) {
      throw new TypeError('A chat message and finite timestamp are required');
    }
    const room = this.getRoom(loungeId);
    this.prune(room, timestamp);
    const polarity = classifySentiment(text);
    room.messages.push({ userId: String(userId), polarity, timestamp });
    this.prune(room, timestamp);

    const burstMessages = room.messages.filter(
      (message) => message.timestamp >= timestamp - this.burstWindowMs,
    );
    const burstCounts = emptyCounts();
    for (const message of burstMessages) {
      burstCounts[message.polarity] += 1;
    }
    const positiveRatio = burstMessages.length === 0 ? 0 : burstCounts.positive / burstMessages.length;
    const negativeRatio = burstMessages.length === 0 ? 0 : burstCounts.negative / burstMessages.length;
    const burstPolarity = burstMessages.length >= this.burstMinMessages
      ? positiveRatio >= this.burstPolarityRatio
        ? 'positive'
        : negativeRatio >= this.burstPolarityRatio
          ? 'negative'
          : null
      : null;

    let toneBurst = null;
    if (burstPolarity && (
      room.profile.polarity !== burstPolarity ||
      room.lastBurstAt === null ||
      timestamp - room.lastBurstAt >= this.burstWindowMs
    )) {
      room.profile = BURST_PROFILES[burstPolarity];
      room.profileExpiresAt = timestamp + this.windowMs;
      room.lastBurstAt = timestamp;
      toneBurst = {
        polarity: burstPolarity,
        ratio: Number(Math.max(positiveRatio, negativeRatio).toFixed(2)),
        messageCount: burstMessages.length,
      };
    }

    return this.analyze(loungeId, room, timestamp, toneBurst);
  }

  getSnapshot(loungeId, now = Date.now()) {
    if (!Number.isFinite(now)) {
      throw new TypeError('A finite timestamp is required');
    }
    const room = this.rooms.get(String(loungeId));
    if (!room) {
      return this.analyze(loungeId, {
        messages: [],
        profile: NEUTRAL_PROFILE,
        profileExpiresAt: null,
      }, now);
    }
    this.prune(room, now);
    return this.analyze(loungeId, room, now);
  }

  getMixProfile(loungeId, now = Date.now()) {
    return this.getSnapshot(loungeId, now).mixProfile;
  }

  clear(loungeId) {
    if (loungeId === undefined) {
      this.rooms.clear();
    } else {
      this.rooms.delete(String(loungeId));
    }
  }
}

const sentimentAggregator = new SentimentAggregator();

module.exports = {
  BURST_MIN_MESSAGES,
  BURST_POLARITY_RATIO,
  BURST_WINDOW_MS,
  MAX_MESSAGES,
  NEUTRAL_PROFILE,
  SentimentAggregator,
  sentimentAggregator,
  classifySentiment,
};
