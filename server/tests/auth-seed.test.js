process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/ai-dj-studio-tests';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-with-more-than-32-characters';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-with-more-than-32-characters';
process.env.LLM_API_KEY = 'test-llm-key';
process.env.PORT = '3000';
process.env.CORS_ORIGIN = 'http://localhost:5173';

const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const mongoose = require('mongoose');
const test = require('node:test');
const { createApp } = require('../src/app');
const DJLounge = require('../src/models/DJLounge');
const Track = require('../src/models/Track');
const User = require('../src/models/User');
const loungeRooms = require('../src/state/loungeRooms');
const {
  ACCESS_TOKEN_TTL_SECONDS,
  createTokenPair,
  verifyToken,
} = require('../src/middleware/jwt');
const { requireSocketRole } = require('../src/middleware/socketAuth');
const { assertSegueChain, tracks } = require('../scripts/seedTracks');

test('access tokens are valid for no more than one hour', () => {
  const tokenPair = createTokenPair({ id: 'user-id', role: 'listener' });
  const payload = verifyToken(tokenPair.accessToken, process.env.JWT_ACCESS_SECRET, 'access');
  assert.ok(payload.exp - payload.iat <= 60 * 60);
  assert.ok(payload.exp - payload.iat <= ACCESS_TOKEN_TTL_SECONDS);
  assert.throws(() => verifyToken(tokenPair.accessToken, 'wrong-secret-with-at-least-32-chars', 'access'));
  assert.throws(() => verifyToken(tokenPair.accessToken, process.env.JWT_ACCESS_SECRET, 'refresh'));
});

test('socket event role guard rejects unauthorized roles and allows authorized roles', () => {
  let called = false;
  const handler = requireSocketRole('host')(function eventHandler() {
    called = true;
  });
  let acknowledgement;
  const socket = {
    data: { user: { role: 'listener' } },
    emit() {},
  };
  handler.call(socket, (response) => {
    acknowledgement = response;
  });
  assert.equal(acknowledgement.ok, false);
  assert.equal(acknowledgement.event.type, 'error');
  assert.equal(acknowledgement.event.payload.code, 'INSUFFICIENT_PERMISSIONS');
  assert.equal(called, false);

  socket.data.user.role = 'host';
  handler.call(socket);
  assert.equal(called, true);

  socket.data.user.role = 'listener';
  socket.data.loungeRoles = new Map([['lounge-1', 'host']]);
  called = false;
  handler.call(socket, { loungeId: 'lounge-1' });
  assert.equal(called, true);
});

test('seed tracks form a BPM-compatible adjacent Camelot chain', () => {
  assert.doesNotThrow(() => assertSegueChain(tracks));
  assert.equal(tracks.length >= 3, true);
  assert.throws(() => assertSegueChain([
    tracks[0],
    { ...tracks[1], acoustic: { ...tracks[1].acoustic, bpm: 200 } },
  ]));
});

test('local audio route is private and request logs carry a correlation ID', async (t) => {
  const socketEvents = [];
  const app = createApp();
  app.set('io', {
    to: (room) => ({
      emit: (channel, event) => socketEvents.push({ room, channel, event }),
    }),
  });
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));

  const healthResponse = await fetch(`http://127.0.0.1:${server.address().port}/health`);
  assert.equal(healthResponse.status, 503);
  const healthBody = await healthResponse.json();
  assert.equal(healthBody.database, 'disconnected');
  assert.equal(healthBody.correlationId, healthResponse.headers.get('x-correlation-id'));

  const tokenLikeCorrelationId = 'eyJhbGci.secret-like-value';
  const previousInfo = console.info;
  const requestLogs = [];
  console.info = (line) => requestLogs.push(line);
  let protectedHealth;
  try {
    protectedHealth = await fetch(
      `http://127.0.0.1:${server.address().port}/health`,
      { headers: { 'x-correlation-id': tokenLikeCorrelationId } },
    );
    await protectedHealth.text();
  } finally {
    console.info = previousInfo;
  }
  assert.notEqual(protectedHealth.headers.get('x-correlation-id'), tokenLikeCorrelationId);
  assert.equal(requestLogs.some((line) => line.includes(tokenLikeCorrelationId)), false);

  const url = `http://127.0.0.1:${server.address().port}/api/local-audio/neon-drift.wav`;
  const unauthorized = await fetch(url);
  assert.equal(unauthorized.status, 401);
  assert.match(unauthorized.headers.get('x-correlation-id'), /^[0-9a-f-]{36}$/);

  const findById = User.findById;
  User.findById = () => ({ select: async () => ({ id: 'sample-user', role: 'listener' }) });
  t.after(() => {
    User.findById = findById;
  });
  const token = createTokenPair({ id: 'sample-user', role: 'listener' }).accessToken;
  const authorized = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(authorized.status, 200);
  assert.match(authorized.headers.get('content-type'), /audio\/wav/);
  assert.ok((await authorized.arrayBuffer()).byteLength > 44);

  const originalExists = DJLounge.exists;
  const originalCreate = DJLounge.create;
  const originalFindOneAndUpdate = DJLounge.findOneAndUpdate;
  const originalLoungeFindById = DJLounge.findById;
  const originalFindById = Track.findById;
  const originalTrackFind = Track.find;
  DJLounge.exists = async () => null;
  DJLounge.create = async (data) => ({ ...data, _id: 'lounge-created', id: 'lounge-created' });
  Track.findById = () => ({
    select: async () => ({
      id: '507f1f77bcf86cd799439011',
      title: 'Neon Drift',
      artists: ['AI DJ Studio Sample'],
      acoustic: { bpm: 120, camelot: '8A', energy: 0.62, valence: 0.55 },
    }),
  });
  t.after(() => {
    DJLounge.exists = originalExists;
    DJLounge.create = originalCreate;
    DJLounge.findOneAndUpdate = originalFindOneAndUpdate;
    DJLounge.findById = originalLoungeFindById;
    Track.findById = originalFindById;
    Track.find = originalTrackFind;
    loungeRooms.clearRooms();
  });

  const createResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/lounges`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ name: 'Two browser lounge' }),
  });
  assert.equal(createResponse.status, 201);
  const created = await createResponse.json();
  assert.match(created.lounge.inviteCode, /^[A-F0-9]{10}$/);
  assert.equal(created.snapshot.participants[0].role, 'host');

  DJLounge.findOneAndUpdate = async () => ({
    id: 'lounge-created',
    name: 'Two browser lounge',
    inviteCode: created.lounge.inviteCode,
    status: 'waiting',
    host: 'host-id',
  });
  const joinResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/lounges/join`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ inviteCode: created.lounge.inviteCode.toLowerCase() }),
  });
  assert.equal(joinResponse.status, 200);
  assert.equal((await joinResponse.json()).lounge.id, 'lounge-created');

  const profileResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/tracks/507f1f77bcf86cd799439011/acoustic-profile`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(profileResponse.status, 200);
  assert.equal((await profileResponse.json()).acoustic.camelot, '8A');

  const segueLoungeId = new mongoose.Types.ObjectId().toString();
  const currentTrackId = new mongoose.Types.ObjectId().toString();
  const bestTrackId = new mongoose.Types.ObjectId().toString();
  const incompatibleTrackId = new mongoose.Types.ObjectId().toString();
  let segueCandidateFilter;
  loungeRooms.createRoom({
    _id: segueLoungeId,
    name: 'Segue room',
    inviteCode: 'ABCDEF0123',
    status: 'live',
  }, { userId: 'sample-user', displayName: 'Sample User', role: 'host' });
  loungeRooms.joinRoom(segueLoungeId, {
    userId: 'sample-user',
    displayName: 'Sample User',
    role: 'host',
  }, 'segue-host-socket');
  loungeRooms.enqueueTrack(segueLoungeId, currentTrackId);
  loungeRooms.playNext(segueLoungeId);
  DJLounge.findById = () => ({
    select: () => ({
      populate: () => ({
        lean: async () => ({
          host: 'sample-user',
          coDjs: [],
          participants: ['sample-user'],
          status: 'live',
          timeline: [{
            type: 'track_started',
            track: {
              _id: currentTrackId,
              title: 'Current track',
              artists: ['Sample'],
            },
            occurredAt: new Date('2025-01-01T00:00:00.000Z'),
            metadata: { outroCue: 'The outro cue is a soft fade.' },
          }],
        }),
      }),
    }),
  });
  Track.findById = () => ({
    select: () => ({
      lean: async () => ({
        _id: currentTrackId,
        title: 'Current track',
        artists: ['Sample'],
        acoustic: { bpm: 120, camelot: '8A', energy: 0.6, valence: 0.5 },
      }),
    }),
  });
  Track.find = (filter) => {
    segueCandidateFilter = filter;
    return {
      select: () => ({
        lean: async () => [
          {
            _id: bestTrackId,
            title: 'Compatible track',
            artists: ['Sample'],
            acoustic: { bpm: 120, camelot: '8A', energy: 0.1, valence: 0.1 },
          },
          {
            _id: incompatibleTrackId,
            title: 'Wrong key',
            artists: ['Sample'],
            acoustic: { bpm: 120, camelot: '10A', energy: 0.6, valence: 0.5 },
          },
        ],
      }),
    };
  };
  const segueResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/lounges/${segueLoungeId}/ai/segue`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ limit: 3 }),
  });
  assert.equal(segueResponse.status, 200);
  const segueData = await segueResponse.json();
  assert.equal(segueData.currentTrack.trackId, currentTrackId);
  assert.deepEqual(segueData.recommendations.map((track) => track.trackId), [bestTrackId]);
  assert.deepEqual(
    segueCandidateFilter.$or.map((clause) => clause['acoustic.bpm']),
    [0.5, 1, 2].map((factor) => ({
      $gte: 120 * factor * 0.92,
      $lte: 120 * factor * 1.08,
    })),
  );
  assert.ok(segueCandidateFilter.$or.every((clause) =>
    clause['acoustic.camelot'].$in.includes('8A') &&
    clause['acoustic.camelot'].$in.includes('9A')));
  assert.match(segueData.transitionScript.text, /soft fade/);
  assert.equal(segueData.sourceEvents[0].timelineIndex, 0);
  assert.ok(segueData.generationLatencyMs < 3000);
  assert.ok(segueData.generationLatencyP95Ms < 3000);
  assert.deepEqual(socketEvents.map(({ room, event }) => [room, event.type]), [
    [`lounge:${segueLoungeId}`, 'lounge.ai.dj_announcement'],
    [`lounge:${segueLoungeId}`, 'lounge.queue.update'],
  ]);
  assert.deepEqual(loungeRooms.snapshot(segueLoungeId).queue, []);

  const answerResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/lounges/${segueLoungeId}/ai/ask`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ question: 'What was the outro cue?' }),
  });
  assert.equal(answerResponse.status, 200);
  const answerData = await answerResponse.json();
  assert.match(answerData.answer, /soft fade/);
  assert.equal(answerData.sourceEvents[0].trackId, currentTrackId);
  assert.ok(answerData.generationLatencyMs < 3000);
  assert.ok(answerData.generationLatencyP95Ms < 3000);
});
