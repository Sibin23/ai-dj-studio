const { connection } = require('../config/database');

function getHealth(req, res) {
  const database = connection.readyState === 1 ? 'connected' : 'disconnected';
  const status = database === 'connected' ? 'ok' : 'degraded';
  return res.status(database === 'connected' ? 200 : 503).json({
    status,
    database,
    timestamp: new Date().toISOString(),
    correlationId: req.correlationId,
  });
}

module.exports = { getHealth };
