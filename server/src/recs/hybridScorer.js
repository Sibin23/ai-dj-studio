const INTERACTION_WEIGHTS = Object.freeze({
  like: 1,
  completion: 0.8,
  play: 0.55,
  co_listen: 0.4,
});

function getId(value) {
  if (!value) return null;
  return String(value._id || value.id || value);
}

function getInteractionTrack(interaction) {
  return interaction && interaction.track && typeof interaction.track === 'object'
    ? interaction.track
    : null;
}

function hasValidAcoustic(track) {
  const acoustic = track && track.acoustic;
  return acoustic &&
    Number.isFinite(acoustic.bpm) && acoustic.bpm > 0 &&
    typeof acoustic.camelot === 'string' &&
    Number.isFinite(acoustic.energy) && acoustic.energy >= 0 && acoustic.energy <= 1 &&
    Number.isFinite(acoustic.valence) && acoustic.valence >= 0 && acoustic.valence <= 1;
}

function weightedAverage(observations, key) {
  const totalWeight = observations.reduce((sum, observation) => sum + observation.weight, 0);
  return observations.reduce(
    (sum, observation) => sum + observation.track.acoustic[key] * observation.weight,
    0,
  ) / totalWeight;
}

function normalizeTempo(bpm) {
  let normalized = bpm;
  while (normalized < 70) normalized *= 2;
  while (normalized > 140) normalized /= 2;
  return normalized;
}

function buildAcousticProfile(interactions) {
  const observations = interactions
    .map((interaction) => ({
      track: getInteractionTrack(interaction),
      weight: INTERACTION_WEIGHTS[interaction.type] || 0,
    }))
    .filter((observation) => observation.weight > 0 && hasValidAcoustic(observation.track));
  if (observations.length === 0) return null;

  const keyWeights = new Map();
  for (const observation of observations) {
    const key = observation.track.acoustic.camelot.toUpperCase();
    keyWeights.set(key, (keyWeights.get(key) || 0) + observation.weight);
  }
  const camelot = [...keyWeights.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))[0][0];
  const tempoObservations = observations.map((observation) => ({
    ...observation,
    track: {
      ...observation.track,
      acoustic: {
        ...observation.track.acoustic,
        bpm: normalizeTempo(observation.track.acoustic.bpm),
      },
    },
  }));
  return {
    bpm: weightedAverage(tempoObservations, 'bpm'),
    camelot,
    energy: weightedAverage(observations, 'energy'),
    valence: weightedAverage(observations, 'valence'),
  };
}

function camelotSimilarity(leftCode, rightCode) {
  const left = /^([1-9]|1[0-2])([AB])$/i.exec(leftCode || '');
  const right = /^([1-9]|1[0-2])([AB])$/i.exec(rightCode || '');
  if (!left || !right) return 0;
  const leftNumber = Number(left[1]);
  const rightNumber = Number(right[1]);
  if (leftNumber === rightNumber) return left[2].toUpperCase() === right[2].toUpperCase() ? 1 : 0.85;
  if (left[2].toUpperCase() !== right[2].toUpperCase()) return 0.25;
  const distance = Math.min(Math.abs(leftNumber - rightNumber), 12 - Math.abs(leftNumber - rightNumber));
  return distance === 1 ? 0.75 : 0.25;
}

function acousticSimilarity(profile, track) {
  if (!profile || !hasValidAcoustic(track)) return profile ? 0 : 0.5;
  const logTempoRatio = Math.log2(track.acoustic.bpm / profile.bpm);
  const octaveAdjustment = Math.max(-1, Math.min(1, Math.round(logTempoRatio)));
  const tempoSimilarity = Math.max(0, 1 - Math.abs(logTempoRatio - octaveAdjustment));
  const energySimilarity = 1 - Math.abs(profile.energy - track.acoustic.energy);
  const valenceSimilarity = 1 - Math.abs(profile.valence - track.acoustic.valence);
  return (
    0.35 * camelotSimilarity(profile.camelot, track.acoustic.camelot) +
    0.25 * tempoSimilarity +
    0.2 * energySimilarity +
    0.2 * valenceSimilarity
  );
}

function buildCollaborativeScores(interactions, userId) {
  const userSet = new Set();
  const trackScores = new Map();
  for (const interaction of interactions) {
    const neighborId = getId(interaction.user);
    const trackId = getId(interaction.track);
    const weight = INTERACTION_WEIGHTS[interaction.type] || 0;
    if (!neighborId || neighborId === userId || !trackId || weight === 0) continue;
    userSet.add(neighborId);
    const key = `${neighborId}:${trackId}`;
    trackScores.set(key, Math.max(trackScores.get(key) || 0, weight));
  }

  const scores = new Map();
  for (const [key, weight] of trackScores) {
    const separator = key.indexOf(':');
    const trackId = key.slice(separator + 1);
    scores.set(trackId, (scores.get(trackId) || 0) + weight);
  }
  const denominator = userSet.size * (INTERACTION_WEIGHTS.like || 1);
  if (denominator === 0) return new Map();
  for (const [trackId, score] of scores) {
    scores.set(trackId, score / denominator);
  }
  return scores;
}

function scoreRecommendations({
  userId,
  userInteractions = [],
  coListenerInteractions = [],
  candidateTracks = [],
  limit = 10,
}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new RangeError('limit must be an integer between 1 and 50');
  }
  if (!Array.isArray(userInteractions) || !Array.isArray(coListenerInteractions) ||
      !Array.isArray(candidateTracks)) {
    throw new TypeError('Recommendation inputs must be arrays');
  }

  const normalizedUserId = getId(userId);
  const profile = buildAcousticProfile(userInteractions);
  const collaborativeScores = buildCollaborativeScores(coListenerInteractions, normalizedUserId);
  const previouslySeen = new Set(userInteractions.map((interaction) => getId(interaction.track)).filter(Boolean));
  const ranked = candidateTracks
    .filter((track) => track && getId(track) && !previouslySeen.has(getId(track)) && hasValidAcoustic(track))
    .map((track) => {
      const trackId = getId(track);
      const acoustic = acousticSimilarity(profile, track);
      const collaborative = Math.min(1, collaborativeScores.get(trackId) || 0);
      const score = 0.65 * acoustic + 0.35 * collaborative;
      return {
        track,
        score: Number(score.toFixed(6)),
        breakdown: {
          acoustic: Number(acoustic.toFixed(6)),
          coListening: Number(collaborative.toFixed(6)),
        },
      };
    })
    .sort((left, right) =>
      right.score - left.score ||
      String(left.track.title || '').localeCompare(String(right.track.title || '')) ||
      getId(left.track).localeCompare(getId(right.track)));
  return ranked.slice(0, limit);
}

module.exports = {
  INTERACTION_WEIGHTS,
  acousticSimilarity,
  buildAcousticProfile,
  scoreRecommendations,
};
