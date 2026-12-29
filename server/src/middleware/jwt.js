const crypto = require('node:crypto');
const config = require('../config/env');

const ISSUER = 'ai-dj-studio';
const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function signToken(payload, secret) {
  const header = encode({ alg: 'HS256', typ: 'JWT' });
  const body = encode(payload);
  const content = `${header}.${body}`;
  const signature = crypto.createHmac('sha256', secret).update(content).digest('base64url');
  return `${content}.${signature}`;
}

function verifyToken(token, secret, expectedType) {
  if (typeof token !== 'string') {
    throw new Error('Invalid token');
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid token');
  }

  const [headerPart, bodyPart, signaturePart] = parts;
  const content = `${headerPart}.${bodyPart}`;
  const expectedSignature = crypto.createHmac('sha256', secret).update(content).digest();
  let actualSignature;
  let header;
  let payload;
  try {
    actualSignature = Buffer.from(signaturePart, 'base64url');
    header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(bodyPart, 'base64url').toString('utf8'));
  } catch {
    throw new Error('Invalid token');
  }

  if (
    actualSignature.length !== expectedSignature.length ||
    !crypto.timingSafeEqual(actualSignature, expectedSignature) ||
    header.alg !== 'HS256' ||
    header.typ !== 'JWT' ||
    payload.iss !== ISSUER ||
    payload.type !== expectedType ||
    typeof payload.sub !== 'string' ||
    !Number.isInteger(payload.exp) ||
    payload.exp <= Math.floor(Date.now() / 1000)
  ) {
    throw new Error('Invalid token');
  }

  return payload;
}

function createTokenPair(user) {
  const now = Math.floor(Date.now() / 1000);
  const refreshJti = crypto.randomUUID();
  const accessToken = signToken({
    sub: user.id,
    role: user.role,
    type: 'access',
    iss: ISSUER,
    iat: now,
    exp: now + ACCESS_TOKEN_TTL_SECONDS,
  }, config.jwtAccessSecret);
  const refreshToken = signToken({
    sub: user.id,
    jti: refreshJti,
    type: 'refresh',
    iss: ISSUER,
    iat: now,
    exp: now + REFRESH_TOKEN_TTL_SECONDS,
  }, config.jwtRefreshSecret);

  return {
    accessToken,
    refreshToken,
    refreshTokenHash: hashRefreshToken(refreshToken),
    refreshTokenExpiresAt: new Date((now + REFRESH_TOKEN_TTL_SECONDS) * 1000),
    accessTokenExpiresIn: ACCESS_TOKEN_TTL_SECONDS,
  };
}

function hashRefreshToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

module.exports = {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  createTokenPair,
  hashRefreshToken,
  signToken,
  verifyToken,
};
