const { createServer } = require('node:http');
const { createApp } = require('./app');
const { connectDatabase, connection } = require('./config/database');
const config = require('./config/env');
const { attachSocketServer } = require('./sockets');
const { writeBuffer } = require('./state/writeBuffer');
const { logError } = require('./utils/safeLogger');

async function startServer() {
  await connectDatabase();

  const app = createApp();
  const httpServer = createServer(app);
  const io = attachSocketServer(httpServer);
  app.set('io', io);

  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(config.port, resolve);
  });
  writeBuffer.start();

  return { httpServer, io };
}

if (require.main === module) {
  startServer().then(({ httpServer, io }) => {
    const shutdown = async () => {
      io.close();
      await new Promise((resolve) => httpServer.close(resolve));
      await writeBuffer.stop();
      await connection.close();
    };

    const handleShutdown = () => {
      shutdown().catch((error) => {
        logError('server_shutdown_failed', { operation: 'shutdown' }, error);
        connection.close();
      });
    };
    process.once('SIGINT', handleShutdown);
    process.once('SIGTERM', handleShutdown);
  }).catch((error) => {
    logError('server_startup_failed', { operation: 'startup' }, error);
    connection.close().finally(() => {
      process.exitCode = 1;
    });
  });
}

module.exports = { startServer };
