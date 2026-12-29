const fs = require('node:fs');
const path = require('node:path');
const {
  classifySentiment,
} = require('../src/engine/sentimentAggregator');
const {
  scoreRecommendations,
} = require('../src/recs/hybridScorer');

const sentimentCases = [
  { text: 'Amazing set, this is a beautiful banger', label: 'positive' },
  { text: 'That groove is awesome and fun', label: 'positive' },
  { text: 'Excellent track, I love this vibe', label: 'positive' },
  { text: 'The mix sounds brilliant and perfect', label: 'positive' },
  { text: 'Lovely melody, I am happy to hear it', label: 'positive' },
  { text: 'This is a wonderful track', label: 'positive' },
  { text: 'Nice transition, that was great', label: 'positive' },
  { text: 'I enjoy this energetic song', label: 'positive' },
  { text: 'Yes, this one is fire', label: 'positive' },
  { text: 'Not bad, I like the beat', label: 'positive' },
  { text: 'This is awful and boring', label: 'negative' },
  { text: 'I hate this annoying track', label: 'negative' },
  { text: 'That transition was horrible', label: 'negative' },
  { text: 'The song sounds terrible and worse now', label: 'negative' },
  { text: 'I feel sad and tired of this', label: 'negative' },
  { text: 'This is the worst mix', label: 'negative' },
  { text: 'Ugh, that was a bad choice', label: 'negative' },
  { text: 'I dislike this slow song', label: 'negative' },
  { text: 'Not great, the transition feels bad', label: 'negative' },
  { text: 'I do not love this song', label: 'negative' },
  { text: 'What track is playing now?', label: 'neutral' },
  { text: 'Can someone share the artist name?', label: 'neutral' },
  { text: 'The next song starts in a minute', label: 'neutral' },
  { text: 'This track is 120 BPM', label: 'neutral' },
  { text: 'Who added this song to the queue?', label: 'neutral' },
  { text: 'I am listening from home tonight', label: 'neutral' },
  { text: 'The artist released an album last year', label: 'neutral' },
  { text: 'Please tell me the current Camelot key', label: 'neutral' },
  { text: 'There are four people in the room', label: 'neutral' },
  { text: 'What time does the session end?', label: 'neutral' },
];

function makeTrack(id, bpm, camelot, energy, valence) {
  return {
    _id: id,
    title: id,
    acoustic: { bpm, camelot, energy, valence },
  };
}

function nextCamelot(number, mode) {
  return `${number === 12 ? 1 : number + 1}${mode}`;
}

function buildHeldOutCase(index) {
  const keyNumber = [3, 7, 11][index];
  const mode = index === 1 ? 'B' : 'A';
  const bpm = [100, 120, 130][index];
  const userId = `heldout-user-${index + 1}`;
  const historyTrack = makeTrack(`history-${index + 1}`, bpm, `${keyNumber}${mode}`, 0.6, 0.6);
  const relevantTracks = [
    makeTrack(`relevant-${index}-1`, bpm, `${keyNumber}${mode}`, 0.6, 0.6),
    makeTrack(`relevant-${index}-2`, bpm * 1.03, nextCamelot(keyNumber, mode), 0.62, 0.62),
    makeTrack(`relevant-${index}-3`, bpm / 2, `${keyNumber}${mode === 'A' ? 'B' : 'A'}`, 0.58, 0.58),
    makeTrack(`relevant-${index}-4`, bpm * 0.97, `${keyNumber}${mode}`, 0.64, 0.6),
    makeTrack(`relevant-${index}-5`, bpm, nextCamelot(keyNumber, mode), 0.56, 0.64),
  ];
  const irrelevantTracks = [
    makeTrack(`irrelevant-${index}-1`, 175, '2B', 0.05, 0.05),
    makeTrack(`irrelevant-${index}-2`, 55, '5A', 0.05, 0.95),
    makeTrack(`irrelevant-${index}-3`, 190, '6B', 0.95, 0.05),
    makeTrack(`irrelevant-${index}-4`, 80, '9B', 0.95, 0.95),
    makeTrack(`irrelevant-${index}-5`, 160, '1A', 0.1, 0.9),
  ];

  return {
    userId,
    userInteractions: [{ user: userId, type: 'like', track: historyTrack }],
    candidateTracks: [...relevantTracks, ...irrelevantTracks],
    coListenerInteractions: relevantTracks.flatMap((track) => [
      { user: `peer-${index}-a`, type: 'like', track },
      { user: `peer-${index}-b`, type: 'completion', track },
    ]),
    relevantTrackIds: relevantTracks.map((track) => track._id),
  };
}

function readDataset(envName, fallback, isValid, description) {
  const datasetPath = process.env[envName];
  if (!datasetPath) return { rows: fallback, source: null };
  let rows;
  try {
    rows = JSON.parse(fs.readFileSync(path.resolve(datasetPath), 'utf8'));
  } catch (error) {
    throw new Error(`${envName} could not be read as JSON: ${error.message}`);
  }
  if (!isValid(rows)) {
    throw new Error(`${envName} must contain a non-empty ${description} JSON array`);
  }
  return { rows, source: 'external JSON dataset' };
}

function runKpiBenchmarks() {
  const sentimentData = readDataset(
    'KPI_SENTIMENT_DATASET',
    sentimentCases,
    (rows) => Array.isArray(rows) && rows.length > 0 &&
      rows.every((row) => row && typeof row.text === 'string' &&
        ['positive', 'neutral', 'negative'].includes(row.label)),
    'labeled sentiment',
  );
  const recommendationData = readDataset(
    'KPI_RECOMMENDATION_DATASET',
    [0, 1, 2].map(buildHeldOutCase),
    (rows) => Array.isArray(rows) && rows.length > 0 &&
      rows.every((row) => row && typeof row.userId === 'string' &&
        Array.isArray(row.userInteractions) &&
        Array.isArray(row.coListenerInteractions) &&
        Array.isArray(row.candidateTracks) &&
        row.candidateTracks.length >= 5 &&
        Array.isArray(row.relevantTrackIds) && row.relevantTrackIds.length > 0),
    'held-out recommendation cases',
  );
  const sentimentCorrect = sentimentData.rows.filter(
    ({ text, label }) => classifySentiment(text) === label,
  ).length;
  const sentimentAccuracy = sentimentCorrect / sentimentData.rows.length;
  const heldOutCases = recommendationData.rows;
  const recommendationPrecisions = heldOutCases.map((benchmarkCase) => {
    const ranked = scoreRecommendations({
      userId: benchmarkCase.userId,
      userInteractions: benchmarkCase.userInteractions,
      coListenerInteractions: benchmarkCase.coListenerInteractions,
      candidateTracks: benchmarkCase.candidateTracks,
      limit: 5,
    });
    const relevant = new Set(benchmarkCase.relevantTrackIds);
    const hits = ranked.filter(({ track }) => relevant.has(String(track._id))).length;
    return hits / 5;
  });
  const recommendationPrecisionAt5 = recommendationPrecisions.reduce(
    (sum, precision) => sum + precision,
    0,
  ) / recommendationPrecisions.length;

  return {
    dataset: {
      sentiment: sentimentData.source || 'built-in labeled sanity set',
      recommendation: recommendationData.source || 'synthetic held-out recommendation cases',
    },
    sentiment: {
      correct: sentimentCorrect,
      total: sentimentData.rows.length,
      accuracy: Number(sentimentAccuracy.toFixed(4)),
      target: 0.85,
      passed: sentimentAccuracy >= 0.85,
    },
    recommendation: {
      cases: heldOutCases.length,
      precisionAt5ByCase: recommendationPrecisions.map((value) => Number(value.toFixed(4))),
      precisionAt5: Number(recommendationPrecisionAt5.toFixed(4)),
      target: 0.6,
      passed: recommendationPrecisionAt5 >= 0.6,
    },
  };
}

if (require.main === module) {
  const report = runKpiBenchmarks();
  console.log(JSON.stringify(report, null, 2));
  if (!report.sentiment.passed || !report.recommendation.passed) {
    process.exitCode = 1;
  }
}

module.exports = { runKpiBenchmarks };
