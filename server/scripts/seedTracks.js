const path = require('node:path');
const { connectDatabase, connection } = require('../src/config/database');
const Track = require('../src/models/Track');

const tracks = [
  {
    externalId: 'sample-groove-120-8a',
    title: 'Neon Drift',
    artists: ['AI DJ Studio Sample'],
    durationMs: 180000,
    audioUrl: '/api/local-audio/neon-drift.wav',
    acoustic: { bpm: 120, camelot: '8A', energy: 0.62, valence: 0.55 },
  },
  {
    externalId: 'sample-groove-125-9a',
    title: 'Midnight Current',
    artists: ['AI DJ Studio Sample'],
    durationMs: 180000,
    audioUrl: '/api/local-audio/midnight-current.wav',
    acoustic: { bpm: 125, camelot: '9A', energy: 0.68, valence: 0.61 },
  },
  {
    externalId: 'sample-groove-130-10a',
    title: 'Aurora Steps',
    artists: ['AI DJ Studio Sample'],
    durationMs: 180000,
    audioUrl: '/api/local-audio/aurora-steps.wav',
    acoustic: { bpm: 130, camelot: '10A', energy: 0.73, valence: 0.66 },
  },
];

function assertSegueChain(seedTracks) {
  for (let index = 1; index < seedTracks.length; index += 1) {
    const previous = seedTracks[index - 1].acoustic;
    const current = seedTracks[index].acoustic;
    const tempoRatio = current.bpm / previous.bpm;
    const tempoCompatible = Math.abs(tempoRatio - 1) <= 0.08 ||
      Math.abs(tempoRatio - 0.5) <= 0.04 ||
      Math.abs(tempoRatio - 2) <= 0.08;
    const [previousNumber, previousMode] = [Number(previous.camelot.slice(0, -1)), previous.camelot.slice(-1)];
    const [currentNumber, currentMode] = [Number(current.camelot.slice(0, -1)), current.camelot.slice(-1)];
    const wheelDistance = Math.abs(previousNumber - currentNumber);
    const keyCompatible = previousMode === currentMode &&
      (wheelDistance === 1 || wheelDistance === 11);

    if (!tempoCompatible || !keyCompatible) {
      throw new Error(`Incompatible segue: ${seedTracks[index - 1].title} -> ${seedTracks[index].title}`);
    }
  }
}

async function seedTracks() {
  assertSegueChain(tracks);
  await connectDatabase();

  try {
    for (const track of tracks) {
      await Track.updateOne(
        { externalId: track.externalId },
        { $set: track },
        { upsert: true, runValidators: true, setDefaultsOnInsert: true },
      );
    }

    console.info(`Seeded ${tracks.length} compatible sample tracks and audio references from ${path.resolve(__dirname, '../private/audio')}`);
  } finally {
    await connection.close();
  }
}

if (require.main === module) {
  seedTracks().catch((error) => {
    console.error('Track seeding failed:', error);
    connection.close().finally(() => {
      process.exitCode = 1;
    });
  });
}

module.exports = { assertSegueChain, seedTracks, tracks };
