const { Server } = require('socket.io');
const config = require('../config/env');
const { connection } = require('../config/database');
const { authenticateSocket } = require('../middleware/socketAuth');
const { registerLoungeGateway } = require('./loungeGateway');

function attachSocketServer(httpServer) {
  if (connection.readyState !== 1) {
    throw new Error('The shared MongoDB connection must be ready before Socket.io starts');
  }

  const io = new Server(httpServer, {
    cors: { origin: config.corsOrigin },
  });
  authenticateSocket(io);
  registerLoungeGateway(io);
  return io;
}

module.exports = { attachSocketServer };
