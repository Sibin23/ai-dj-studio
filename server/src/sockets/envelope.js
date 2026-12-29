const crypto = require('node:crypto');

function createEnvelope(type, payload, correlationId = crypto.randomUUID()) {
  return {
    type,
    payload,
    timestamp: new Date().toISOString(),
    correlationId,
  };
}

module.exports = { createEnvelope };
