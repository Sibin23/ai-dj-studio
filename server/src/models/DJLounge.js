const { Schema } = require('mongoose');
const { connection } = require('../config/database');
const { loungeStatuses, loungeTimelineTypes } = require('./enums');

const timelineEntrySchema = new Schema({
  type: { type: String, required: true, enum: loungeTimelineTypes },
  actor: { type: Schema.Types.ObjectId, ref: 'User' },
  track: { type: Schema.Types.ObjectId, ref: 'Track' },
  occurredAt: { type: Date, default: Date.now, required: true },
  metadata: { type: Schema.Types.Mixed },
}, { strict: 'throw' });

const loungeSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  inviteCode: { type: String, required: true, unique: true, uppercase: true, trim: true },
  host: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  coDjs: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  participants: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  mutedUsers: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  isLocked: { type: Boolean, default: false, required: true },
  status: { type: String, enum: loungeStatuses, default: 'waiting', required: true },
  timeline: { type: [timelineEntrySchema], default: [] },
}, {
  timestamps: true,
  strict: 'throw',
});

loungeSchema.index({ status: 1, updatedAt: -1 });
loungeSchema.index({ host: 1, status: 1 });

module.exports = connection.model('DJLounge', loungeSchema);
