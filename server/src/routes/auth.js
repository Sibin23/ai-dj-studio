const crypto = require('node:crypto');
const { promisify } = require('node:util');
const express = require('express');
const User = require('../models/User');
const config = require('../config/env');
const { authenticate } = require('../middleware/auth');
const { createTokenPair, hashRefreshToken, verifyToken } = require('../middleware/jwt');

const router = express.Router();
const scrypt = promisify(crypto.scrypt);
const PASSWORD_HASH_BYTES = 64;

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, PASSWORD_HASH_BYTES);
  return `scrypt$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

async function verifyPassword(password, encodedHash) {
  const [algorithm, saltPart, hashPart] = encodedHash.split('$');
  if (algorithm !== 'scrypt' || !saltPart || !hashPart) {
    return false;
  }

  let expectedHash;
  try {
    expectedHash = Buffer.from(hashPart, 'base64url');
  } catch {
    return false;
  }
  if (expectedHash.length !== PASSWORD_HASH_BYTES) {
    return false;
  }

  const actualHash = await scrypt(password, Buffer.from(saltPart, 'base64url'), PASSWORD_HASH_BYTES);
  return crypto.timingSafeEqual(actualHash, expectedHash);
}

function validEmail(value) {
  return typeof value === 'string' &&
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validPassword(value) {
  return typeof value === 'string' && value.length >= 12 && value.length <= 128;
}

function responseWithTokens(user, tokenPair) {
  return {
    user: { id: user.id, displayName: user.displayName, email: user.email, role: user.role },
    accessToken: tokenPair.accessToken,
    accessTokenExpiresIn: tokenPair.accessTokenExpiresIn,
    refreshToken: tokenPair.refreshToken,
  };
}

router.post('/register', async (req, res, next) => {
  const { displayName, email, password } = req.body || {};
  if (
    typeof displayName !== 'string' ||
    displayName.trim().length < 1 ||
    displayName.trim().length > 80 ||
    !validEmail(email) ||
    !validPassword(password)
  ) {
    return res.status(400).json({ error: 'Provide a display name, valid email, and password of 12-128 characters' });
  }

  try {
    const normalizedEmail = email.trim().toLowerCase();
    if (await User.exists({ email: normalizedEmail })) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const user = await User.create({
      displayName: displayName.trim(),
      email: normalizedEmail,
      passwordHash: await hashPassword(password),
      role: 'listener',
    });
    const tokenPair = createTokenPair(user);
    user.refreshTokens.push({
      tokenHash: tokenPair.refreshTokenHash,
      expiresAt: tokenPair.refreshTokenExpiresAt,
    });
    await user.save();
    return res.status(201).json(responseWithTokens(user, tokenPair));
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }
    return next(error);
  }
});

router.post('/login', async (req, res, next) => {
  const { email, password } = req.body || {};
  if (!validEmail(email) || typeof password !== 'string' || password.length > 128) {
    return res.status(400).json({ error: 'Provide a valid email and password' });
  }

  try {
    const user = await User.findOne({ email: email.trim().toLowerCase() }).select('+passwordHash +refreshTokens');
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const tokenPair = createTokenPair(user);
    user.refreshTokens.push({
      tokenHash: tokenPair.refreshTokenHash,
      expiresAt: tokenPair.refreshTokenExpiresAt,
    });
    await user.save();
    return res.json(responseWithTokens(user, tokenPair));
  } catch (error) {
    return next(error);
  }
});

router.post('/refresh', async (req, res, next) => {
  const { refreshToken } = req.body || {};
  let payload;
  try {
    payload = verifyToken(refreshToken, config.jwtRefreshSecret, 'refresh');
  } catch {
    return res.status(401).json({ error: 'Invalid or expired refresh token' });
  }

  try {
    const tokenHash = hashRefreshToken(refreshToken);
    const user = await User.findOneAndUpdate({
      _id: payload.sub,
      refreshTokens: { $elemMatch: { tokenHash, expiresAt: { $gt: new Date() } } },
    }, {
      $pull: { refreshTokens: { tokenHash } },
    }, {
      new: true,
      runValidators: true,
    }).select('+refreshTokens');

    if (!user) {
      return res.status(401).json({ error: 'Invalid or expired refresh token' });
    }

    const tokenPair = createTokenPair(user);
    user.refreshTokens.push({
      tokenHash: tokenPair.refreshTokenHash,
      expiresAt: tokenPair.refreshTokenExpiresAt,
    });
    await user.save();
    return res.json(responseWithTokens(user, tokenPair));
  } catch (error) {
    return next(error);
  }
});

router.post('/logout', authenticate, async (req, res, next) => {
  const { refreshToken } = req.body || {};
  try {
    const payload = verifyToken(refreshToken, config.jwtRefreshSecret, 'refresh');
    if (payload.sub !== req.user.id) {
      return res.status(401).json({ error: 'Invalid refresh token' });
    }

    await User.updateOne({ _id: req.user.id }, {
      $pull: { refreshTokens: { tokenHash: hashRefreshToken(refreshToken) } },
    });
    return res.status(204).end();
  } catch (error) {
    if (error.message === 'Invalid token') {
      return res.status(401).json({ error: 'Invalid refresh token' });
    }
    return next(error);
  }
});

module.exports = router;
