const User = require('../models/User');
const config = require('../config/env');
const { verifyToken } = require('./jwt');
const { createEnvelope } = require('../sockets/envelope');

function authenticateSocket(io) {
  io.use(async (socket, next) => {
    try {
      const payload = verifyToken(socket.handshake.auth && socket.handshake.auth.token, config.jwtAccessSecret, 'access');
      const user = await User.findById(payload.sub).select('_id role displayName');
      if (!user) {
        return next(new Error('Authentication required'));
      }

      socket.data.user = { id: user.id, role: user.role, displayName: user.displayName };
      socket.data.loungeRoles = new Map();
      return next();
    } catch (error) {
      if (error.message === 'Invalid token') {
        return next(new Error('Authentication required'));
      }
      return next(error);
    }
  });
}

function requireSocketRole(...allowedRoles) {
  return (handler) => function roleGuardedEvent(...args) {
    const loungeId = args[0] && args[0].loungeId;
    const role = this.data.loungeRoles && this.data.loungeRoles.get(String(loungeId)) ||
      (this.data.user && this.data.user.role);
    if (!this.data.user || !allowedRoles.includes(role)) {
      const acknowledge = args.find((argument) => typeof argument === 'function');
      const event = createEnvelope('error', {
        code: 'INSUFFICIENT_PERMISSIONS',
        message: 'Insufficient permissions',
      });
      if (acknowledge) {
        acknowledge({ ok: false, event });
      } else {
        this.emit('lounge:event', event);
      }
      return undefined;
    }

    return handler.apply(this, args);
  };
}

module.exports = { authenticateSocket, requireSocketRole };
