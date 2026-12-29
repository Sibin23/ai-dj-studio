const User = require('../models/User');
const { verifyToken } = require('./jwt');

function sendUnauthorized(res) {
  return res.status(401).json({ error: 'Authentication required' });
}

async function authenticate(req, res, next) {
  const authorization = req.get('authorization') || '';
  const match = /^Bearer ([^\s]+)$/.exec(authorization);
  if (!match) {
    return sendUnauthorized(res);
  }

  try {
    const payload = verifyToken(match[1], require('../config/env').jwtAccessSecret, 'access');
    const user = await User.findById(payload.sub).select('_id role displayName');
    if (!user) {
      return sendUnauthorized(res);
    }

    req.user = { id: user.id, role: user.role, displayName: user.displayName };
    return next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return sendUnauthorized(res);
    }
    if (error.message === 'Invalid token') {
      return sendUnauthorized(res);
    }
    return next(error);
  }
}

function authorize(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return sendUnauthorized(res);
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    return next();
  };
}

module.exports = { authenticate, authorize };
