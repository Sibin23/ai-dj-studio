const express = require('express');
const { authenticate, authorize } = require('../middleware/auth');
const { createLounge, joinLounge, listMyLounges } = require('../controllers/loungeController');
const { createTrack, getAcousticProfile, listTracks } = require('../controllers/trackController');
const { getSessionAnalytics } = require('../controllers/analyticsController');
const { getRecommendedTracks } = require('../controllers/recommendationController');
const {
  answerLoungeQuestion,
  getSegueRecommendations,
} = require('../controllers/segueController');

const router = express.Router();

router.use(authenticate);
router.post('/lounges', createLounge);
router.post('/lounges/join', joinLounge);
router.get('/lounges/mine', listMyLounges);
router.get('/lounges/:loungeId/analytics', getSessionAnalytics);
router.post('/lounges/:loungeId/ai/segue', getSegueRecommendations);
router.post('/lounges/:loungeId/ai/ask', answerLoungeQuestion);
router.get('/recommendations', getRecommendedTracks);
router.get('/tracks', listTracks);
router.post('/tracks', authorize('admin'), createTrack);
router.get('/tracks/:trackId/acoustic-profile', getAcousticProfile);

module.exports = router;
