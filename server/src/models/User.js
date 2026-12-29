const { Schema } = require('mongoose');
const { connection } = require('../config/database');
const { roles } = require('./enums');

const refreshTokenSchema = new Schema({
  tokenHash: { type: String, required: true },
  expiresAt: { type: Date, required: true },
}, { _id: false, strict: 'throw' });

const userSchema = new Schema({
  displayName: { type: String, required: true, trim: true, maxlength: 80 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: roles, default: 'listener', required: true },
  avatarUrl: { type: String, trim: true },
  refreshTokens: { type: [refreshTokenSchema], default: [], select: false },
}, {
  timestamps: true,
  strict: 'throw',
});

userSchema.index({ 'refreshTokens.tokenHash': 1 }, { sparse: true });

module.exports = connection.model('User', userSchema);
