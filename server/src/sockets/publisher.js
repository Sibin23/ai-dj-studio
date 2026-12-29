const { createEnvelope } = require('./envelope');

function publishLoungeEvent(io, loungeId, type, payload, correlationId) {
  if (!io || typeof io.to !== 'function') {
    throw new Error('Socket.io is not available for lounge event publishing');
  }
  const event = createEnvelope(type, payload, correlationId);
  io.to(`lounge:${loungeId}`).emit('lounge:event', event);
  return event;
}

module.exports = { publishLoungeEvent };
