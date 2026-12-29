const crypto = require('node:crypto');
const SAFE_CONFIGURATION_ERRORS = [
  /^Missing required environment variables: (?:[A-Z_]+(?:, )?)+$/,
  /^MONGODB_URI must (?:be a valid MongoDB connection URI|use mongodb:\/\/ or mongodb\+srv:\/\/ and include a host)$/,
  /^JWT_(?:ACCESS|REFRESH)_SECRET must be at least 32 characters long$/,
  /^JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different$/,
  /^PORT must be an integer between 1 and 65535$/,
  /^CORS_ORIGIN must be a single HTTP\(S\) origin without a path$/,
];

function safeIdentifier(value) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return undefined;
  }
  const identifier = String(value);
  return /^[A-Za-z0-9._:-]{1,128}$/.test(identifier) ? identifier : undefined;
}

function createErrorRecord(event, context = {}, error) {
  const record = {
    timestamp: new Date().toISOString(),
    level: 'error',
    event: safeIdentifier(event) || 'operation_failed',
    correlationId: safeIdentifier(context.correlationId) || crypto.randomUUID(),
  };
  const operation = safeIdentifier(context.operation);
  const loungeId = safeIdentifier(context.loungeId);
  const errorType = safeIdentifier(error && error.name);
  const errorCode = safeIdentifier(error && error.code);
  const errorMessage = error && error.message;
  const safeConfigurationError = typeof errorMessage === 'string' &&
    SAFE_CONFIGURATION_ERRORS.some((pattern) => pattern.test(errorMessage));

  if (operation) record.operation = operation;
  if (loungeId) record.loungeId = loungeId;
  if (errorType) record.errorType = errorType;
  if (errorCode) record.errorCode = errorCode;
  if (safeConfigurationError) record.errorSummary = errorMessage;
  return record;
}

function logError(event, context, error) {
  const record = createErrorRecord(event, context, error);
  console.error(JSON.stringify(record));
  return record.correlationId;
}

module.exports = { createErrorRecord, logError };
