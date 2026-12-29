const dotenv = require('dotenv');
const path = require('node:path');

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const required = [
  'MONGODB_URI',
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'LLM_API_KEY',
  'PORT',
  'CORS_ORIGIN',
];

const missing = required.filter((name) => {
  return typeof process.env[name] !== 'string' || process.env[name].trim() === '';
});

if (missing.length > 0) {
  throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
}

const mongoUri = process.env.MONGODB_URI.trim();
let parsedMongoUri;
try {
  parsedMongoUri = new URL(mongoUri);
} catch {
  throw new Error('MONGODB_URI must be a valid MongoDB connection URI');
}
if (
  !['mongodb:', 'mongodb+srv:'].includes(parsedMongoUri.protocol) ||
  !parsedMongoUri.hostname
) {
  throw new Error('MONGODB_URI must use mongodb:// or mongodb+srv:// and include a host');
}

const jwtAccessSecret = process.env.JWT_ACCESS_SECRET.trim();
const jwtRefreshSecret = process.env.JWT_REFRESH_SECRET.trim();
for (const name of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
  if (process.env[name].trim().length < 32) {
    throw new Error(`${name} must be at least 32 characters long`);
  }
}

if (jwtAccessSecret === jwtRefreshSecret) {
  throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different');
}

if (!/^\d+$/.test(process.env.PORT.trim())) {
  throw new Error('PORT must be an integer between 1 and 65535');
}

const port = Number(process.env.PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535');
}

let corsOrigin;
try {
  const parsedOrigin = new URL(process.env.CORS_ORIGIN.trim());
  if (
    !['http:', 'https:'].includes(parsedOrigin.protocol) ||
    parsedOrigin.origin !== process.env.CORS_ORIGIN.trim().replace(/\/$/, '')
  ) {
    throw new Error();
  }
  corsOrigin = parsedOrigin.origin;
} catch {
  throw new Error('CORS_ORIGIN must be a single HTTP(S) origin without a path');
}

module.exports = Object.freeze({
  mongoUri,
  jwtAccessSecret,
  jwtRefreshSecret,
  llmApiKey: process.env.LLM_API_KEY.trim(),
  port,
  corsOrigin,
});
