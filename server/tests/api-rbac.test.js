process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/ai-dj-studio-tests';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-with-more-than-32-characters';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-with-more-than-32-characters';
process.env.LLM_API_KEY = 'test-llm-key';
process.env.PORT = '3000';
process.env.CORS_ORIGIN = 'http://localhost:5173';

const request = require('supertest');
const mongoose = require('mongoose');
const { createApp } = require('../src/app');
const { createTokenPair } = require('../src/middleware/jwt');
const DJLounge = require('../src/models/DJLounge');
const QueueEvent = require('../src/models/QueueEvent');
const Track = require('../src/models/Track');
const User = require('../src/models/User');
const { writeBuffer } = require('../src/state/writeBuffer');

const roleIds = {
  listener: '507f1f77bcf86cd799439011',
  co_dj: '507f1f77bcf86cd799439012',
  host: '507f1f77bcf86cd799439013',
  admin: '507f1f77bcf86cd799439014',
};
const loungeId = '507f1f77bcf86cd799439021';
const validTrack = {
  title: 'Validated track',
  artists: ['Studio sample'],
  acoustic: { bpm: 120, camelot: '8A', energy: 0.6, valence: 0.5 },
};

function tokenFor(role) {
  return createTokenPair({ id: roleIds[role], role }).accessToken;
}

function analyticsEventQuery() {
  const query = {
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    populate: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue([]),
  };
  return query;
}

describe('admin and session analytics API authorization', () => {
  beforeEach(() => {
    jest.spyOn(User, 'findById').mockImplementation((id) => ({
      select: async () => {
        const role = Object.keys(roleIds).find((candidate) => roleIds[candidate] === String(id));
        return { id: String(id), role, displayName: role };
      },
    }));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test.each(['listener', 'co_dj', 'host'])('denies %s from creating admin tracks', async (role) => {
    const response = await request(createApp())
      .post('/api/v1/tracks')
      .set('Authorization', `Bearer ${tokenFor(role)}`)
      .send(validTrack);
    expect(response.status).toBe(403);
  });

  test('allows admins through to strict acoustic validation and accepts valid metadata', async () => {
    const app = createApp();
    const create = jest.spyOn(Track, 'create').mockResolvedValue({
      id: '507f1f77bcf86cd799439031',
      title: validTrack.title,
      artists: validTrack.artists,
      acoustic: validTrack.acoustic,
    });
    const invalid = await request(app)
      .post('/api/v1/tracks')
      .set('Authorization', `Bearer ${tokenFor('admin')}`)
      .send({ ...validTrack, acoustic: { ...validTrack.acoustic, energy: 1.01 } });
    expect(invalid.status).toBe(400);
    expect(create).not.toHaveBeenCalled();

    const accepted = await request(app)
      .post('/api/v1/tracks')
      .set('Authorization', `Bearer ${tokenFor('admin')}`)
      .send(validTrack);
    expect(accepted.status).toBe(201);
    expect(accepted.body.track.acoustic.camelot).toBe('8A');
  });

  test.each([
    ['zero BPM', { ...validTrack, acoustic: { ...validTrack.acoustic, bpm: 0 } }],
    ['unknown Camelot key', { ...validTrack, acoustic: { ...validTrack.acoustic, camelot: '13A' } }],
    ['negative valence', { ...validTrack, acoustic: { ...validTrack.acoustic, valence: -0.01 } }],
    ['unexpected schema field', { ...validTrack, isAdmin: true }],
  ])('rejects invalid track payload: %s', async (_label, payload) => {
    const response = await request(createApp())
      .post('/api/v1/tracks')
      .set('Authorization', `Bearer ${tokenFor('admin')}`)
      .send(payload);
    expect(response.status).toBe(400);
  });

  test('does not expose uploads or serve unsafe private audio filenames', async () => {
    const app = createApp();
    const token = tokenFor('listener');
    const upload = await request(app)
      .post('/api/v1/uploads')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from('<script>alert(1)</script>'), 'payload.html');
    expect(upload.status).toBe(404);

    for (const filename of [
      '<script>alert(1)</script>.wav',
      '../../package.json.wav',
    ]) {
      const audio = await request(app)
        .get(`/api/local-audio/${encodeURIComponent(filename)}`)
        .set('Authorization', `Bearer ${token}`);
      expect(audio.status).toBe(404);
    }
  });

  test.each([
    ['host', 200],
    ['co_dj', 200],
    ['listener', 403],
    ['admin', 200],
  ])('applies lounge analytics RBAC for %s', async (role, expectedStatus) => {
    const lounge = {
      _id: new mongoose.Types.ObjectId(loungeId),
      name: 'Analytics lounge',
      host: roleIds.host,
      coDjs: [roleIds.co_dj],
      status: 'ended',
    };
    jest.spyOn(DJLounge, 'findById').mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(lounge),
    });
    jest.spyOn(writeBuffer, 'flush').mockResolvedValue();
    jest.spyOn(QueueEvent, 'countDocuments').mockResolvedValue(0);
    jest.spyOn(QueueEvent, 'find').mockReturnValue(analyticsEventQuery());

    const response = await request(createApp())
      .get(`/api/v1/lounges/${loungeId}/analytics`)
      .set('Authorization', `Bearer ${tokenFor(role)}`);
    expect(response.status).toBe(expectedStatus);
    if (expectedStatus === 200) {
      expect(response.body.summary).toHaveProperty('matchedCompletions', 0);
      expect(response.body.queueEvents).toEqual([]);
    }
  });

  test('lists only the authenticated user lounges with their lounge role', async () => {
    const updatedAt = new Date('2026-01-01T00:00:00.000Z');
    const loungeList = [
      {
        _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439041'),
        name: 'Listener room',
        inviteCode: 'ABCDEF0123',
        host: roleIds.host,
        coDjs: [],
        status: 'live',
        updatedAt,
      },
      {
        _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439042'),
        name: 'Co-DJ room',
        inviteCode: 'ABCDEF0124',
        host: roleIds.host,
        coDjs: [roleIds.listener],
        status: 'ended',
        updatedAt,
      },
    ];
    jest.spyOn(DJLounge, 'find').mockReturnValue({
      select: jest.fn().mockReturnThis(),
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(loungeList),
    });

    const response = await request(createApp())
      .get('/api/v1/lounges/mine')
      .set('Authorization', `Bearer ${tokenFor('listener')}`);
    expect(response.status).toBe(200);
    expect(response.body.lounges.map(({ role }) => role)).toEqual(['listener', 'co_dj']);
  });
});
