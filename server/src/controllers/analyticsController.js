const mongoose = require('mongoose');
const DJLounge = require('../models/DJLounge');
const QueueEvent = require('../models/QueueEvent');
const { writeBuffer } = require('../state/writeBuffer');
const { reconcileQueueEvents } = require('../services/sessionAnalytics');

const MAX_ANALYTICS_EVENTS = 5000;

function canViewAnalytics(lounge, user) {
  return user.role === 'admin' ||
    String(lounge.host) === user.id ||
    (Array.isArray(lounge.coDjs) && lounge.coDjs.some((coDj) => String(coDj) === user.id));
}

async function getSessionAnalytics(req, res, next) {
  const { loungeId } = req.params;
  if (!mongoose.isValidObjectId(loungeId)) {
    return res.status(400).json({ error: 'Invalid lounge ID' });
  }

  try {
    const lounge = await DJLounge.findById(loungeId)
      .select('name host coDjs status')
      .lean();
    if (!lounge) {
      return res.status(404).json({ error: 'Lounge not found' });
    }
    if (!canViewAnalytics(lounge, req.user)) {
      return res.status(403).json({ error: 'Only this lounge host, a co-DJ, or an admin can view analytics' });
    }

    await writeBuffer.flush();
    const totalEventCount = await QueueEvent.countDocuments({ lounge: loungeId });
    const queueEvents = await QueueEvent.find({ lounge: loungeId })
      .sort({ occurredAt: -1, _id: -1 })
      .limit(MAX_ANALYTICS_EVENTS)
      .populate('track', 'title')
      .populate('actor', 'displayName')
      .lean();
    const result = reconcileQueueEvents(queueEvents.reverse());
    return res.json({
      lounge: {
        id: String(lounge._id),
        name: lounge.name,
        status: lounge.status,
      },
      summary: result.counts,
      queueEvents: result.timeline,
      truncated: totalEventCount > MAX_ANALYTICS_EVENTS,
      totalEventCount,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = { canViewAnalytics, getSessionAnalytics };
