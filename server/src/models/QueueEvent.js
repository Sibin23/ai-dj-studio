const { Schema } = require('mongoose');
const { connection } = require('../config/database');
const { queueEventTypes } = require('./enums');

const queueEventSchema = new Schema({
  lounge: { type: Schema.Types.ObjectId, ref: 'DJLounge', required: true },
  track: { type: Schema.Types.ObjectId, ref: 'Track', required: true },
  actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, enum: queueEventTypes, required: true },
  position: { type: Number, min: 0 },
  occurredAt: { type: Date, default: Date.now, required: true },
}, {
  timestamps: true,
  strict: 'throw',
});

queueEventSchema.index({ lounge: 1, occurredAt: -1 });
queueEventSchema.index({ lounge: 1, type: 1, occurredAt: -1 });

module.exports = connection.model('QueueEvent', queueEventSchema);
