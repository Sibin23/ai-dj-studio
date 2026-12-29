process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/ai-dj-studio-tests';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-with-more-than-32-characters';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-with-more-than-32-characters';
process.env.LLM_API_KEY = 'test-llm-key';
process.env.PORT = '3000';
process.env.CORS_ORIGIN = 'http://localhost:5173';

const Interaction = require('../src/models/Interaction');
const Track = require('../src/models/Track');
const { getRecommendations } = require('../src/recs/recommendationService');

function query(result) {
  return {
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    populate: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue(result),
  };
}

describe('recommendation service data selection', () => {
  afterEach(() => jest.restoreAllMocks());

  test('uses the listener interaction history and explicit co-listeners for hybrid ranking', async () => {
    const userId = '507f1f77bcf86cd799439011';
    const peerId = '507f1f77bcf86cd799439012';
    const seenTrack = {
      _id: '507f1f77bcf86cd799439013',
      title: 'Played track',
      artists: ['One'],
      acoustic: { bpm: 120, camelot: '8A', energy: 0.6, valence: 0.5 },
    };
    const peerTrack = {
      _id: '507f1f77bcf86cd799439014',
      title: 'Peer favorite',
      artists: ['Two'],
      acoustic: { bpm: 124, camelot: '8A', energy: 0.7, valence: 0.6 },
    };
    const userQuery = query([{
      type: 'play',
      track: seenTrack,
      coListeners: [peerId],
    }]);
    const peerQuery = query([{ user: peerId, type: 'like', track: peerTrack }]);
    const candidatesQuery = query([peerTrack]);
    jest.spyOn(Interaction, 'find')
      .mockReturnValueOnce(userQuery)
      .mockReturnValueOnce(peerQuery);
    jest.spyOn(Track, 'find').mockReturnValue(candidatesQuery);

    const result = await getRecommendations(userId, 4);

    expect(Interaction.find.mock.calls[0][0].user).toBe(userId);
    expect(Interaction.find.mock.calls[1][0].user.$in).toEqual([peerId]);
    expect(Track.find.mock.calls[0][0]._id.$nin).toEqual([seenTrack._id]);
    expect(result[0]).toMatchObject({
      trackId: peerTrack._id,
      title: 'Peer favorite',
      breakdown: { acoustic: expect.any(Number), coListening: 1 },
    });
  });
});
