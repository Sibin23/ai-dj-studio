const crypto = require('node:crypto');

function correlationId(req, res, next) {
  const incomingId = req.get('x-correlation-id');
  const id = typeof incomingId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(incomingId)
    ? incomingId
    : crypto.randomUUID();
  const startedAt = Date.now();

  req.correlationId = id;
  res.setHeader('x-correlation-id', id);
  res.once('finish', () => {
    console.info(JSON.stringify({
      correlationId: id,
      method: req.method,
      path: req.path,
      statusCode: res.statusCode,
      durationMs: Date.now() - startedAt,
    }));
  });

  next();
}

module.exports = correlationId;
