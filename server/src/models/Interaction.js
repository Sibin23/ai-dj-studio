const { Schema } = require('mongoose');
const { connection } = require('../config/database');
const { interactionTypes } = require('./enums');

const interactionSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  lounge: { type: Schema.Types.ObjectId, ref: 'DJLounge', required: true },
  track: { type: Schema.Types.ObjectId, ref: 'Track' },
  coListeners: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  type: { type: String, enum: interactionTypes, required: true },
  createdAt: { type: Date, default: Date.now, required: true },
}, {
  strict: 'throw',
});

interactionSchema.index({ lounge: 1, type: 1, createdAt: -1 });
interactionSchema.index({ user: 1, type: 1, createdAt: -1 });
interactionSchema.index({ coListeners: 1, createdAt: -1 });

module.exports = connection.model('Interaction', interactionSchema);
