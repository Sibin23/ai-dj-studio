const cors = require('cors');
const express = require('express');
const fs = require('node:fs/promises');
const path = require('node:path');
const config = require('./config/env');
const { connection } = require('./config/database');
const authRoutes = require('./routes/auth');
const v1Routes = require('./routes/v1');
const healthRoutes = require('./routes/health');
const { authenticate } = require('./middleware/auth');
const correlationId = require('./middleware/correlationId');
const { logError } = require('./utils/safeLogger');

const audioDirectory = path.resolve(__dirname, '../private/audio');

function createApp() {
  const app = express();
  app.locals.db = connection;
  app.use(correlationId);
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: '1mb' }));
  app.use(healthRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/v1', v1Routes);
  app.get('/api/local-audio/:filename', authenticate, async (req, res, next) => {
    const { filename } = req.params;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.wav$/.test(filename)) {
      return res.status(404).json({ error: 'Audio asset not found' });
    }

    const filePath = path.resolve(audioDirectory, filename);
    if (path.dirname(filePath) !== audioDirectory) {
      return res.status(404).json({ error: 'Audio asset not found' });
    }

    try {
      const file = await fs.stat(filePath);
      if (!file.isFile()) {
        return res.status(404).json({ error: 'Audio asset not found' });
      }
      return res.sendFile(filePath, { headers: { 'Content-Type': 'audio/wav' } }, (error) => {
        if (error) {
          next(error);
        }
      });
    } catch (error) {
      if (error.code === 'ENOENT') {
        return res.status(404).json({ error: 'Audio asset not found' });
      }
      return next(error);
    }
  });
  app.use((error, req, res, next) => {
    if (res.headersSent) {
      return next(error);
    }
    logError('http_request_failed', {
      correlationId: req.correlationId,
      loungeId: req.params && req.params.loungeId,
      operation: 'express_error_handler',
    }, error);
    return res.status(500).json({
      error: 'Internal server error',
      correlationId: req.correlationId,
    });
  });
  return app;
}

module.exports = { createApp };
