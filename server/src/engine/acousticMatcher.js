const BPM_TOLERANCE = 0.08;
const BPM_EPSILON = 1e-12;
const CAMELOT_PATTERN = /^(1[0-2]|[1-9])([AB])$/;

function parseCamelot(code) {
  if (typeof code !== 'string') {
    return null;
  }
  const match = CAMELOT_PATTERN.exec(code.trim().toUpperCase());
  if (!match) {
    return null;
  }
  return { number: Number(match[1]), mode: match[2] };
}

function isCamelotCompatible(currentCode, candidateCode) {
  const current = parseCamelot(currentCode);
  const candidate = parseCamelot(candidateCode);
  if (!current || !candidate) {
    return false;
  }

  if (current.number === candidate.number) {
    return true;
  }
  if (current.mode !== candidate.mode) {
    return false;
  }

  const distance = Math.abs(current.number - candidate.number);
  return distance === 1 || distance === 11;
}

function getCompatibleCamelotCodes(code) {
  const current = parseCamelot(code);
  if (!current) {
    return [];
  }
  const previous = current.number === 1 ? 12 : current.number - 1;
  const next = current.number === 12 ? 1 : current.number + 1;
  return [
    `${current.number}${current.mode}`,
    `${current.number}${current.mode === 'A' ? 'B' : 'A'}`,
    `${previous}${current.mode}`,
    `${next}${current.mode}`,
  ];
}

function getTempoDeviation(currentBpm, candidateBpm) {
  if (
    !Number.isFinite(currentBpm) ||
    !Number.isFinite(candidateBpm) ||
    currentBpm <= 0 ||
    candidateBpm <= 0
  ) {
    return null;
  }

  const ratio = candidateBpm / currentBpm;
  return Math.min(
    Math.abs(ratio - 1),
    Math.abs(ratio / 0.5 - 1),
    Math.abs(ratio / 2 - 1),
  );
}

function isBpmCompatible(currentBpm, candidateBpm) {
  const deviation = getTempoDeviation(currentBpm, candidateBpm);
  return deviation !== null && deviation <= BPM_TOLERANCE + BPM_EPSILON;
}

function getCamelotScore(currentCode, candidateCode) {
  const current = parseCamelot(currentCode);
  const candidate = parseCamelot(candidateCode);
  if (!current || !candidate || !isCamelotCompatible(currentCode, candidateCode)) {
    return null;
  }
  if (current.number === candidate.number && current.mode === candidate.mode) {
    return 1;
  }
  if (current.number === candidate.number) {
    return 0.85;
  }
  return 0.75;
}

function isUnitInterval(value) {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}

function trackKey(track) {
  const id = track._id || track.id;
  return id === undefined ? `${track.title || ''}|${track.acoustic.bpm}|${track.acoustic.camelot}` : String(id);
}

function getSentimentWeights(profile) {
  if (!profile || profile.active !== true || !['positive', 'negative'].includes(profile.polarity)) {
    return null;
  }
  const weights = profile.weights;
  if (
    !weights ||
    !['camelot', 'tempo', 'energy', 'valence'].every((key) => Number.isFinite(weights[key]) && weights[key] >= 0) ||
    Math.abs(weights.camelot + weights.tempo + weights.energy + weights.valence - 1) > BPM_EPSILON
  ) {
    return null;
  }
  return weights;
}

function getTempoDirectionScore(currentBpm, candidateBpm, polarity) {
  if (candidateBpm === currentBpm) {
    return 0.5;
  }
  const candidateIsFaster = candidateBpm > currentBpm;
  return polarity === 'positive'
    ? Number(candidateIsFaster)
    : Number(!candidateIsFaster);
}

function rankSegueCandidates(currentTrack, candidates, options = {}) {
  const limit = options.limit === undefined ? Infinity : options.limit;
  if (!(limit === Infinity || (Number.isInteger(limit) && limit >= 0))) {
    throw new RangeError('limit must be a non-negative integer');
  }
  if (!currentTrack || !currentTrack.acoustic || !Array.isArray(candidates)) {
    return [];
  }

  const current = currentTrack.acoustic;
  const sentimentWeights = getSentimentWeights(options.sentimentProfile);
  const sentimentPolarity = sentimentWeights ? options.sentimentProfile.polarity : null;
  if (
    !isBpmCompatible(current.bpm, current.bpm) ||
    !parseCamelot(current.camelot) ||
    !isUnitInterval(current.energy) ||
    !isUnitInterval(current.valence)
  ) {
    return [];
  }

  const currentId = currentTrack._id || currentTrack.id;
  const ranked = [];
  for (const track of candidates) {
    if (!track || !track.acoustic) {
      continue;
    }

    const candidateId = track._id || track.id;
    if (currentId !== undefined && candidateId !== undefined && String(currentId) === String(candidateId)) {
      continue;
    }

    const acoustic = track.acoustic;
    const keyScore = getCamelotScore(current.camelot, acoustic.camelot);
    const tempoDeviation = getTempoDeviation(current.bpm, acoustic.bpm);
    if (
      keyScore === null ||
      tempoDeviation === null ||
      tempoDeviation > BPM_TOLERANCE + BPM_EPSILON ||
      !isUnitInterval(acoustic.energy) ||
      !isUnitInterval(acoustic.valence)
    ) {
      continue;
    }

    const tempoSimilarity = Math.min(1, Math.max(0, 1 - tempoDeviation / BPM_TOLERANCE));
    const energySimilarity = 1 - Math.abs(current.energy - acoustic.energy);
    const valenceSimilarity = 1 - Math.abs(current.valence - acoustic.valence);
    const acousticScore = (energySimilarity + valenceSimilarity) / 2;
    let score;
    let breakdown;
    if (sentimentWeights) {
      const desiredEnergyScore = sentimentPolarity === 'positive'
        ? acoustic.energy
        : 1 - acoustic.energy;
      const directionScore = getTempoDirectionScore(current.bpm, acoustic.bpm, sentimentPolarity);
      const tempoScore = 0.65 * tempoSimilarity + 0.35 * directionScore;
      score = (
        sentimentWeights.camelot * keyScore +
        sentimentWeights.tempo * tempoScore +
        sentimentWeights.energy * desiredEnergyScore +
        sentimentWeights.valence * valenceSimilarity
      );
      breakdown = {
        camelot: Number(keyScore.toFixed(6)),
        bpm: Number(tempoScore.toFixed(6)),
        acoustic: Number(((desiredEnergyScore + valenceSimilarity) / 2).toFixed(6)),
        energy: Number(desiredEnergyScore.toFixed(6)),
        valence: Number(valenceSimilarity.toFixed(6)),
        weights: { ...sentimentWeights },
      };
    } else {
      score = 0.5 * keyScore + 0.3 * tempoSimilarity + 0.2 * acousticScore;
      breakdown = {
        camelot: Number(keyScore.toFixed(6)),
        bpm: Number(tempoSimilarity.toFixed(6)),
        acoustic: Number(acousticScore.toFixed(6)),
      };
    }
    ranked.push({
      track,
      score: Number(score.toFixed(6)),
      breakdown,
    });
  }

  ranked.sort((left, right) => {
    if (left.score !== right.score) {
      return right.score - left.score;
    }
    const leftKey = trackKey(left.track);
    const rightKey = trackKey(right.track);
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
  });

  return ranked.slice(0, limit);
}

module.exports = {
  getCompatibleCamelotCodes,
  isBpmCompatible,
  isCamelotCompatible,
  rankSegueCandidates,
};
