const mongoose = require('mongoose');
const { performance } = require('node:perf_hooks');
const DJLounge = require('../models/DJLounge');
const Track = require('../models/Track');
const loungeRooms = require('../state/loungeRooms');
const { answerListenerQuestion, generateTransitionScript } = require('../engine/ragService');
const {
  recordGenerationLatency,
  TARGET_MS: GENERATION_TARGET_MS,
} = require('../engine/latencyTracker');
const {
  getCompatibleCamelotCodes,
  rankSegueCandidates,
} = require('../engine/acousticMatcher');
const { sentimentAggregator } = require('../engine/sentimentAggregator');
const { publishLoungeEvent } = require('../sockets/publisher');
const { writeBuffer } = require('../state/writeBuffer');

const BPM_TOLERANCE = 0.08;
const MAX_SUGGESTIONS = 25;
const TRANSITION_TRACK_FIELDS = 'title artists acoustic';

async function findLoungeWithTimeline(loungeId) {
  return DJLounge.findById(loungeId)
    .select('host coDjs participants status timeline')
    .populate('timeline.track', TRANSITION_TRACK_FIELDS)
    .lean();
}

function isLoungeMember(lounge, user) {
  if (user.role === 'admin' || String(lounge.host) === user.id) {
    return true;
  }
  const isCoDj = Array.isArray(lounge.coDjs) &&
    lounge.coDjs.some((coDj) => String(coDj._id || coDj) === user.id);
  const isParticipant = Array.isArray(lounge.participants) &&
    lounge.participants.some((participantId) => String(participantId) === user.id);
  return isCoDj || isParticipant;
}

async function getSegueRecommendations(req, res, next) {
  const { loungeId } = req.params;
  if (!mongoose.isValidObjectId(loungeId)) {
    return res.status(400).json({ error: 'Invalid lounge ID' });
  }

  const body = req.body || {};
  const limit = body.limit === undefined ? 5 : body.limit;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SUGGESTIONS) {
    return res.status(400).json({ error: `limit must be an integer between 1 and ${MAX_SUGGESTIONS}` });
  }

  try {
    let lounge = await findLoungeWithTimeline(loungeId);
    if (!lounge || lounge.status === 'ended') {
      return res.status(404).json({ error: 'Lounge not found or no longer active' });
    }

    const isHost = String(lounge.host) === req.user.id;
    const isCoDj = Array.isArray(lounge.coDjs) &&
      lounge.coDjs.some((coDj) => String(coDj._id || coDj) === req.user.id);
    if (!isHost && !isCoDj && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only this lounge host or a co-DJ can request segue suggestions' });
    }

    await writeBuffer.flush();
    lounge = await findLoungeWithTimeline(loungeId);
    if (!lounge || lounge.status === 'ended') {
      return res.status(404).json({ error: 'Lounge not found or no longer active' });
    }
    const room = loungeRooms.snapshot(loungeId);
    if (!room || !room.currentTrackId) {
      return res.status(409).json({ error: 'Start a track before requesting segue suggestions' });
    }

    const currentTrack = await Track.findById(room.currentTrackId)
      .select('title artists acoustic')
      .lean();
    if (!currentTrack) {
      return res.status(409).json({ error: 'The current track is unavailable' });
    }

    const generationStartedAt = performance.now();
    const { bpm, camelot } = currentTrack.acoustic || {};
    const compatibleKeys = getCompatibleCamelotCodes(camelot);
    let candidates = [];
    if (Number.isFinite(bpm) && bpm > 0 && compatibleKeys.length > 0) {
      const candidateFilter = {
        _id: { $ne: currentTrack._id },
        $or: [0.5, 1, 2].map((factor) => ({
          'acoustic.camelot': { $in: compatibleKeys },
          'acoustic.bpm': {
            $gte: bpm * factor * (1 - BPM_TOLERANCE),
            $lte: bpm * factor * (1 + BPM_TOLERANCE),
          },
        })),
      };
      candidates = await Track.find(candidateFilter)
        .select('title artists acoustic durationMs audioUrl')
        .lean();
    }

    const recommendations = rankSegueCandidates(currentTrack, candidates, {
      limit,
      sentimentProfile: sentimentAggregator.getMixProfile(loungeId),
    })
      .map(({ track, score, breakdown }) => ({
        trackId: String(track._id),
        title: track.title,
        artists: track.artists,
        acoustic: track.acoustic,
        score,
        breakdown,
      }));
    const nextTrack = recommendations.length > 0
      ? candidates.find((candidate) => String(candidate._id) === recommendations[0].trackId)
      : null;
    const transitionScript = generateTransitionScript(
      currentTrack,
      nextTrack,
      lounge.timeline || [],
      loungeId,
    );
    const generationLatencyMs = Number((performance.now() - generationStartedAt).toFixed(2));
    const latencyStats = recordGenerationLatency('segue', generationLatencyMs);
    const sourceEvents = transitionScript.sourceEvents;

    const latestRoom = loungeRooms.snapshot(loungeId);
    if (!latestRoom || latestRoom.currentTrackId !== String(currentTrack._id)) {
      return res.status(409).json({ error: 'Playback changed while generating the segue; request it again' });
    }

    const io = req.app.get('io');
    const correlationId = req.correlationId;
    publishLoungeEvent(io, loungeId, 'lounge.ai.dj_announcement', {
      loungeId: String(loungeId),
      message: transitionScript.text,
      transitionScript,
      sourceEvents,
      generationLatencyMs,
      generationLatencyP95Ms: latencyStats.p95Ms,
      generationLatencyTargetMs: GENERATION_TARGET_MS,
    }, correlationId);
    publishLoungeEvent(io, loungeId, 'lounge.queue.update', {
      ...latestRoom,
      recommendations,
      sourceEvents,
      generationLatencyMs,
      generationLatencyP95Ms: latencyStats.p95Ms,
      generationLatencyTargetMs: GENERATION_TARGET_MS,
    }, correlationId);

    console.info(JSON.stringify({
      event: 'rag_generation_complete',
      correlationId,
      loungeId: String(loungeId),
      operation: 'segue',
      latencyMs: generationLatencyMs,
      p95Ms: latencyStats.p95Ms,
      sampleCount: latencyStats.sampleCount,
      p95WithinTarget: latencyStats.p95WithinTarget,
      targetMs: GENERATION_TARGET_MS,
    }));

    return res.json({
      currentTrack: {
        trackId: String(currentTrack._id),
        title: currentTrack.title,
        artists: currentTrack.artists,
        acoustic: currentTrack.acoustic,
      },
      recommendations,
      transitionScript,
      sourceEvents,
      generationLatencyMs,
      generationLatencyP95Ms: latencyStats.p95Ms,
      generationLatencyTargetMs: GENERATION_TARGET_MS,
    });
  } catch (error) {
    return next(error);
  }
}

async function answerLoungeQuestion(req, res, next) {
  const { loungeId } = req.params;
  if (!mongoose.isValidObjectId(loungeId)) {
    return res.status(400).json({ error: 'Invalid lounge ID' });
  }

  const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
  if (!question || question.length > 1000) {
    return res.status(400).json({ error: 'question must contain between 1 and 1000 characters' });
  }

  try {
    let lounge = await findLoungeWithTimeline(loungeId);
    if (!lounge || lounge.status === 'ended') {
      return res.status(404).json({ error: 'Lounge not found or no longer active' });
    }
    if (!isLoungeMember(lounge, req.user)) {
      return res.status(403).json({ error: 'Join this lounge before asking a question' });
    }

    await writeBuffer.flush();
    lounge = await findLoungeWithTimeline(loungeId);
    if (!lounge || lounge.status === 'ended') {
      return res.status(404).json({ error: 'Lounge not found or no longer active' });
    }
    const generationStartedAt = performance.now();
    const result = answerListenerQuestion(question, lounge.timeline || [], loungeId);
    const generationLatencyMs = Number((performance.now() - generationStartedAt).toFixed(2));
    const latencyStats = recordGenerationLatency('listener_question', generationLatencyMs);
    console.info(JSON.stringify({
      event: 'rag_generation_complete',
      correlationId: req.correlationId,
      loungeId: String(loungeId),
      operation: 'listener_question',
      latencyMs: generationLatencyMs,
      p95Ms: latencyStats.p95Ms,
      sampleCount: latencyStats.sampleCount,
      p95WithinTarget: latencyStats.p95WithinTarget,
      targetMs: GENERATION_TARGET_MS,
    }));

    return res.json({
      ...result,
      generationLatencyMs,
      generationLatencyP95Ms: latencyStats.p95Ms,
      generationLatencyTargetMs: GENERATION_TARGET_MS,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = { answerLoungeQuestion, getSegueRecommendations };
