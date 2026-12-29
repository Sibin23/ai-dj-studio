const { Schema } = require('mongoose');
const { connection } = require('../config/database');

const chatMessageSchema = new Schema({
  lounge: { type: Schema.Types.ObjectId, ref: 'DJLounge', required: true },
  sender: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  message: { type: String, required: true, trim: true, minlength: 1, maxlength: 2000 },
}, {
  timestamps: true,
  strict: 'throw',
});

chatMessageSchema.index({ lounge: 1, createdAt: -1 });

module.exports = connection.model('ChatMessage', chatMessageSchema);
