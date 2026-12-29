const { Schema } = require('mongoose');
const { connection } = require('../config/database');
const { camelotCodes } = require('./enums');

const acousticSchema = new Schema({
  bpm: { type: Number, required: true, min: Number.MIN_VALUE },
  camelot: { type: String, required: true, enum: camelotCodes },
  energy: { type: Number, required: true, min: 0, max: 1 },
  valence: { type: Number, required: true, min: 0, max: 1 },
}, {
  _id: false,
  strict: 'throw',
});

const trackSchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 200 },
  artists: { type: [String], required: true, validate: [(artists) => artists.length > 0, 'At least one artist is required'] },
  externalId: { type: String, trim: true, unique: true, sparse: true },
  durationMs: { type: Number, min: 1 },
  audioUrl: { type: String, trim: true, match: /^\/api\/local-audio\/[A-Za-z0-9][A-Za-z0-9._-]*\.wav$/ },
  acoustic: { type: acousticSchema, required: true },
}, {
  timestamps: true,
  strict: 'throw',
});

trackSchema.index({ 'acoustic.camelot': 1, 'acoustic.energy': 1, 'acoustic.bpm': 1 });
trackSchema.index({ 'acoustic.valence': 1, 'acoustic.energy': 1 });
trackSchema.index({ 'acoustic.camelot': 1, 'acoustic.bpm': 1 });

module.exports = connection.model('Track', trackSchema);
