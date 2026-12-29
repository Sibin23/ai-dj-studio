const crypto = require('node:crypto');
const DJLounge = require('../models/DJLounge');
const loungeRooms = require('../state/loungeRooms');

async function generateInviteCode() {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const inviteCode = crypto.randomBytes(5).toString('hex').toUpperCase();
    if (!(await DJLounge.exists({ inviteCode }))) {
      return inviteCode;
    }
  }
  throw new Error('Unable to allocate a unique lounge invite code');
}

async function createLounge(req, res, next) {
  const body = req.body || {};
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 100) {
    return res.status(400).json({ error: 'Lounge name must be between 1 and 100 characters' });
  }

  try {
    const inviteCode = await generateInviteCode();
    const lounge = await DJLounge.create({
      name,
      inviteCode,
      host: req.user.id,
      participants: [req.user.id],
      status: 'waiting',
    });
    const snapshot = loungeRooms.createRoom(lounge, {
      userId: req.user.id,
      displayName: req.user.displayName,
      role: 'host',
    });
    return res.status(201).json({
      lounge: {
        id: lounge.id,
        name: lounge.name,
        inviteCode: lounge.inviteCode,
        status: lounge.status,
      },
      snapshot,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ error: 'Invite code collision; please retry' });
    }
    return next(error);
  }
}

async function joinLounge(req, res, next) {
  const body = req.body || {};
  const inviteCode = typeof body.inviteCode === 'string'
    ? body.inviteCode.trim().toUpperCase()
    : '';
  if (!/^[A-F0-9]{10}$/.test(inviteCode)) {
    return res.status(400).json({ error: 'Provide a valid 10-character invite code' });
  }

  try {
    const lounge = await DJLounge.findOneAndUpdate(
      {
        inviteCode,
        status: { $ne: 'ended' },
        $or: [
          { isLocked: { $ne: true } },
          { participants: req.user.id },
          { host: req.user.id },
          { coDjs: req.user.id },
        ],
      },
      { $addToSet: { participants: req.user.id } },
      { new: true },
    );
    if (!lounge) {
      return res.status(404).json({ error: 'Lounge not found or no longer active' });
    }

    loungeRooms.ensureRoom(lounge, {
      userId: lounge.host,
      displayName: 'Host',
      role: 'host',
    });
    return res.json({
      lounge: {
        id: lounge.id,
        name: lounge.name,
        inviteCode: lounge.inviteCode,
        status: lounge.status,
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function listMyLounges(req, res, next) {
  try {
    const lounges = await DJLounge.find({
      $or: [
        { host: req.user.id },
        { coDjs: req.user.id },
        { participants: req.user.id },
      ],
    })
      .select('name inviteCode host coDjs status updatedAt')
      .sort({ updatedAt: -1 })
      .limit(50)
      .lean();
    return res.json({
      lounges: lounges.map((lounge) => ({
        id: String(lounge._id),
        name: lounge.name,
        inviteCode: lounge.inviteCode,
        status: lounge.status,
        updatedAt: lounge.updatedAt,
        role: String(lounge.host) === req.user.id
          ? 'host'
          : Array.isArray(lounge.coDjs) && lounge.coDjs.some((coDj) => String(coDj) === req.user.id)
            ? 'co_dj'
            : 'listener',
      })),
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = { createLounge, joinLounge, listMyLounges };
