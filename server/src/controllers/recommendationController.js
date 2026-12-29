const { getRecommendations } = require('../recs/recommendationService');

async function getRecommendedTracks(req, res, next) {
  const rawLimit = req.query.limit;
  const limit = rawLimit === undefined
    ? 10
    : typeof rawLimit === 'string' && /^\d+$/.test(rawLimit)
      ? Number(rawLimit)
      : Number.NaN;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    return res.status(400).json({ error: 'limit must be an integer between 1 and 50' });
  }

  try {
    const recommendations = await getRecommendations(req.user.id, limit);
    return res.json({ recommendations });
  } catch (error) {
    return next(error);
  }
}

module.exports = { getRecommendedTracks };
