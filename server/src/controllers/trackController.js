const mongoose = require('mongoose');
const Track = require('../models/Track');
const { camelotCodes } = require('../models/enums');

const TRACK_FIELDS = new Set(['title', 'artists', 'externalId', 'durationMs', 'audioUrl', 'acoustic']);

function validateTrackPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return 'Track data must be an object';
  }
  const unexpectedFields = Object.keys(body).filter((field) => !TRACK_FIELDS.has(field));
  if (unexpectedFields.length > 0) {
    return `Unexpected track fields: ${unexpectedFields.join(', ')}`;
  }
  if (typeof body.title !== 'string' || body.title.trim().length === 0 || body.title.trim().length > 200) {
    return 'title must contain 1-200 characters';
  }
  if (
    !Array.isArray(body.artists) ||
    body.artists.length === 0 ||
    body.artists.length > 10 ||
    body.artists.some((artist) => typeof artist !== 'string' || artist.trim().length === 0 || artist.trim().length > 120)
  ) {
    return 'artists must contain 1-10 non-empty names of at most 120 characters';
  }
  if (body.acoustic === null || typeof body.acoustic !== 'object' || Array.isArray(body.acoustic)) {
    return 'acoustic must be an object';
  }
  const acousticFields = new Set(['bpm', 'camelot', 'energy', 'valence']);
  if (Object.keys(body.acoustic).some((field) => !acousticFields.has(field))) {
    return 'acoustic may contain only bpm, camelot, energy, and valence';
  }
  const { bpm, camelot, energy, valence } = body.acoustic;
  if (typeof bpm !== 'number' || !Number.isFinite(bpm) || bpm <= 0) {
    return 'acoustic.bpm must be a positive finite number';
  }
  if (!camelotCodes.includes(camelot)) {
    return 'acoustic.camelot must be one of the 24 Camelot codes';
  }
  if (typeof energy !== 'number' || !Number.isFinite(energy) || energy < 0 || energy > 1) {
    return 'acoustic.energy must be between 0 and 1';
  }
  if (typeof valence !== 'number' || !Number.isFinite(valence) || valence < 0 || valence > 1) {
    return 'acoustic.valence must be between 0 and 1';
  }
  if (body.durationMs !== undefined && (!Number.isInteger(body.durationMs) || body.durationMs < 1)) {
    return 'durationMs must be a positive integer';
  }
  if (body.externalId !== undefined &&
      (typeof body.externalId !== 'string' || body.externalId.trim().length === 0 || body.externalId.length > 200)) {
    return 'externalId must contain 1-200 characters';
  }
  if (body.audioUrl !== undefined &&
      (typeof body.audioUrl !== 'string' || !/^\/api\/local-audio\/[A-Za-z0-9][A-Za-z0-9._-]*\.wav$/.test(body.audioUrl))) {
    return 'audioUrl must reference a local WAV asset';
  }
  return null;
}

async function getAcousticProfile(req, res, next) {
  const { trackId } = req.params;
  if (!mongoose.isValidObjectId(trackId)) {
    return res.status(400).json({ error: 'Invalid track ID' });
  }

  try {
    const track = await Track.findById(trackId).select('title artists acoustic');
    if (!track) {
      return res.status(404).json({ error: 'Track not found' });
    }
    return res.json({
      trackId: track.id,
      title: track.title,
      artists: track.artists,
      acoustic: track.acoustic,
    });
  } catch (error) {
    return next(error);
  }
}

async function listTracks(req, res, next) {
  try {
    const tracks = await Track.find().select('title artists acoustic durationMs audioUrl').sort({ title: 1 }).limit(100);
    return res.json({ tracks });
  } catch (error) {
    return next(error);
  }
}

async function createTrack(req, res, next) {
  const validationError = validateTrackPayload(req.body);
  if (validationError) {
    return res.status(400).json({ error: validationError });
  }

  const trackData = {
    ...req.body,
    title: req.body.title.trim(),
    artists: req.body.artists.map((artist) => artist.trim()),
  };
  if (req.body.externalId !== undefined) trackData.externalId = req.body.externalId.trim();

  try {
    const track = await Track.create(trackData);
    return res.status(201).json({
      track: {
        id: track.id,
        title: track.title,
        artists: track.artists,
        acoustic: track.acoustic,
        durationMs: track.durationMs,
        audioUrl: track.audioUrl,
      },
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ error: 'A track with that external ID already exists' });
    }
    if (error.name === 'ValidationError' || error.name === 'StrictModeError') {
      return res.status(400).json({ error: 'Track data failed schema validation' });
    }
    return next(error);
  }
}

module.exports = { createTrack, getAcousticProfile, listTracks, validateTrackPayload };
