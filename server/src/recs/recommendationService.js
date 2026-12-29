const Interaction = require('../models/Interaction');
const Track = require('../models/Track');
const { scoreRecommendations } = require('./hybridScorer');

const USER_HISTORY_LIMIT = 500;
const CO_LISTENER_LIMIT = 5000;
const CANDIDATE_LIMIT = 200;
const PREFERENCE_TYPES = ['play', 'completion', 'like', 'co_listen'];
const SESSION_TYPES = ['play', 'completion', 'co_listen'];
const TRACK_FIELDS = 'title artists acoustic durationMs audioUrl';

async function getRecommendations(userId, limit = 10) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new RangeError('limit must be an integer between 1 and 50');
  }

  const userInteractions = await Interaction.find({
    user: userId,
    type: { $in: PREFERENCE_TYPES },
    track: { $ne: null },
  })
    .sort({ createdAt: -1 })
    .limit(USER_HISTORY_LIMIT)
    .populate('track', TRACK_FIELDS)
    .lean();
  const coListenerIds = [...new Set(userInteractions.flatMap((interaction) =>
    (interaction.coListeners || []).map(String),
  ))].filter((coListenerId) => coListenerId !== String(userId));

  let coListenerInteractions = [];
  if (coListenerIds.length > 0) {
    coListenerInteractions = await Interaction.find({
      user: { $in: coListenerIds },
      type: { $in: PREFERENCE_TYPES },
      track: { $ne: null },
    })
      .sort({ createdAt: -1 })
      .limit(CO_LISTENER_LIMIT)
      .populate('track', 'title artists acoustic')
      .lean();
  }

  const previouslySeenTrackIds = userInteractions
    .map((interaction) => interaction.track && String(interaction.track._id))
    .filter(Boolean);
  const candidateTracks = await Track.find({
    _id: { $nin: previouslySeenTrackIds },
  })
    .select(TRACK_FIELDS)
    .sort({ title: 1 })
    .limit(CANDIDATE_LIMIT)
    .lean();
  return scoreRecommendations({
    userId,
    userInteractions,
    coListenerInteractions,
    candidateTracks,
    limit,
  }).map(({ track, score, breakdown }) => ({
    trackId: String(track._id),
    title: track.title,
    artists: track.artists,
    acoustic: track.acoustic,
    score,
    breakdown,
  }));
}

module.exports = { getRecommendations };
