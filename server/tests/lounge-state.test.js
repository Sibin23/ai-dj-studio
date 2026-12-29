process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/ai-dj-studio-tests';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-with-more-than-32-characters';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-with-more-than-32-characters';
process.env.LLM_API_KEY = 'test-llm-key';
process.env.PORT = '3000';
process.env.CORS_ORIGIN = 'http://localhost:5173';

const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const test = require('node:test');
const DJLounge = require('../src/models/DJLounge');
const Track = require('../src/models/Track');
const rooms = require('../src/state/loungeRooms');
const { writeBuffer } = require('../src/state/writeBuffer');
const { sentimentAggregator } = require('../src/engine/sentimentAggregator');
const soundclashState = require('../src/state/soundclash');
const { registerLoungeGateway } = require('../src/sockets/loungeGateway');
const { createEnvelope } = require('../src/sockets/envelope');

function createTestRoom(loungeId = 'lounge-1') {
  rooms.clearRooms();
  rooms.createRoom({
    id: loungeId,
    name: 'Test lounge',
    inviteCode: 'ABCDEF0123',
    status: 'waiting',
  }, {
    userId: 'host-1',
    displayName: 'Host',
    role: 'host',
  });
  rooms.joinRoom(loungeId, {
    userId: 'host-1',
    displayName: 'Host',
    role: 'host',
  }, 'host-socket');
  return loungeId;
}

function createGatewayHarness(user, socketId = `socket-${user.id}`) {
  const handlers = new Map();
  const socketEvents = [];
  const roomEvents = [];
  let connectionHandler;
  const socket = {
    id: socketId,
    data: { user, loungeRoles: new Map() },
    on: (name, handler) => handlers.set(name, handler),
    emit: (name, event) => socketEvents.push({ name, event }),
    join: async () => {},
    leave: async () => {},
    to: () => ({ emit: () => {} }),
  };
  const io = {
    on: (name, handler) => {
      if (name === 'connection') connectionHandler = handler;
    },
    to: () => ({ emit: (name, event) => roomEvents.push({ name, event }) }),
  };
  registerLoungeGateway(io);
  connectionHandler(socket);
  return { handlers, io, roomEvents, socket, socketEvents };
}

test('room snapshots synchronize participants, queue, and current track', () => {
  const loungeId = createTestRoom();
  const joined = rooms.joinRoom(loungeId, {
    userId: 'listener-1',
    displayName: 'Listener',
    role: 'listener',
  }, 'socket-1');
  assert.equal(joined.participants.length, 2);
  assert.equal(joined.presenceCount, 2);

  const queued = rooms.enqueueTrack(loungeId, 'track-1');
  assert.deepEqual(queued.queue, ['track-1']);
  const playing = rooms.playNext(loungeId);
  assert.equal(playing.currentTrackId, 'track-1');
  assert.deepEqual(playing.queue, []);

  const afterLeave = rooms.leaveRoom(loungeId, 'listener-1', 'socket-1');
  assert.equal(afterLeave.participants.length, 1);
  assert.equal(afterLeave.queueFrozen, false);
  rooms.clearRooms();
});

test('vote reordering is atomic, idempotent, and uses sparse-position tie breaks', async () => {
  const loungeId = createTestRoom();
  rooms.joinRoom(loungeId, { userId: 'listener-a', role: 'listener' }, 'a');
  rooms.joinRoom(loungeId, { userId: 'listener-b', role: 'listener' }, 'b');
  rooms.joinRoom(loungeId, { userId: 'listener-c', role: 'listener' }, 'c');
  rooms.enqueueTrack(loungeId, 'track-a');
  rooms.enqueueTrack(loungeId, 'track-b');
  rooms.enqueueTrack(loungeId, 'track-c');

  await Promise.all([
    Promise.resolve().then(() => rooms.voteForTrack(loungeId, 'track-b', 'listener-a')),
    Promise.resolve().then(() => rooms.voteForTrack(loungeId, 'track-b', 'listener-b')),
    Promise.resolve().then(() => rooms.voteForTrack(loungeId, 'track-a', 'listener-c')),
  ]);
  assert.deepEqual(rooms.snapshot(loungeId).queue, ['track-b', 'track-a', 'track-c']);

  const duplicateVote = rooms.voteForTrack(loungeId, 'track-b', 'listener-a');
  assert.equal(duplicateVote.changed, false);
  rooms.voteForTrack(loungeId, 'track-a', 'listener-b');
  assert.deepEqual(rooms.snapshot(loungeId).queue, ['track-a', 'track-b', 'track-c']);
  assert.deepEqual(rooms.snapshot(loungeId).queueVotes, [
    { trackId: 'track-a', votes: 2 },
    { trackId: 'track-b', votes: 2 },
    { trackId: 'track-c', votes: 0 },
  ]);
  rooms.clearRooms();
});

test('removing a participant removes their votes and re-sorts by the final vote counts', () => {
  const loungeId = createTestRoom();
  for (const [userId, socketId] of [
    ['listener-a', 'a'],
    ['listener-b', 'b'],
    ['listener-c', 'c'],
  ]) {
    rooms.joinRoom(loungeId, { userId, role: 'listener' }, socketId);
  }
  rooms.enqueueTrack(loungeId, 'track-a');
  rooms.enqueueTrack(loungeId, 'track-b');
  rooms.voteForTrack(loungeId, 'track-b', 'listener-a');
  rooms.voteForTrack(loungeId, 'track-b', 'listener-b');
  rooms.voteForTrack(loungeId, 'track-a', 'listener-c');
  assert.deepEqual(rooms.snapshot(loungeId).queue, ['track-b', 'track-a']);

  const removed = rooms.removeParticipant(loungeId, 'listener-b');
  assert.deepEqual(removed.snapshot.queue, ['track-a', 'track-b']);
  assert.deepEqual(removed.snapshot.queueVotes, [
    { trackId: 'track-a', votes: 1 },
    { trackId: 'track-b', votes: 1 },
  ]);
  rooms.clearRooms();
});

test('last host disconnect freezes queue changes until host reconnects', () => {
  const loungeId = createTestRoom();
  rooms.joinRoom(loungeId, { userId: 'host-1', role: 'host' }, 'host-second-socket');
  rooms.joinRoom(loungeId, { userId: 'listener-1', role: 'listener' }, 'listener-socket');
  rooms.enqueueTrack(loungeId, 'track-1');

  const firstDisconnect = rooms.leaveRoom(loungeId, 'host-1', 'host-socket');
  assert.equal(firstDisconnect.hostOnline, true);
  assert.equal(firstDisconnect.queueFrozen, false);

  const hostDisconnected = rooms.leaveRoom(loungeId, 'host-1', 'host-second-socket');
  assert.equal(hostDisconnected.hostOnline, false);
  assert.equal(hostDisconnected.queueFrozen, true);
  assert.equal(rooms.enqueueTrack(loungeId, 'track-2'), null);
  assert.equal(rooms.playNext(loungeId), null);
  assert.equal(rooms.voteForTrack(loungeId, 'track-1', 'listener-1').changed, false);

  const reconnected = rooms.joinRoom(loungeId, {
    userId: 'host-1',
    displayName: 'Host',
    role: 'host',
  }, 'host-reconnected');
  assert.equal(reconnected.hostOnline, true);
  assert.equal(reconnected.queueFrozen, false);
  assert.equal(reconnected.presenceCount, 2);
  assert.equal(rooms.getNextQueuePosition(loungeId), 2048);
  rooms.clearRooms();
});

test('soundclash queue splice puts the winner first and removes other candidates', () => {
  const loungeId = createTestRoom();
  rooms.enqueueTrack(loungeId, 'candidate-loser');
  rooms.enqueueTrack(loungeId, 'keep-track');

  const updated = rooms.spliceQueue(
    loungeId,
    'candidate-winner',
    ['candidate-winner', 'candidate-loser'],
  );
  assert.deepEqual(updated.queue, ['candidate-winner', 'keep-track']);
  assert.deepEqual(updated.queueVotes, [
    { trackId: 'candidate-winner', votes: 0 },
    { trackId: 'keep-track', votes: 0 },
  ]);
  rooms.leaveRoom(loungeId, 'host-1', 'host-socket');
  assert.equal(rooms.spliceQueue(loungeId, 'candidate-loser', ['candidate-loser']), null);
  rooms.clearRooms();
});

test('soundclash queue splice keeps a winner that started playing during the vote', () => {
  const loungeId = createTestRoom();
  rooms.enqueueTrack(loungeId, 'candidate-winner');
  rooms.enqueueTrack(loungeId, 'candidate-loser');
  rooms.enqueueTrack(loungeId, 'keep-track');
  rooms.playNext(loungeId);

  const updated = rooms.spliceQueue(
    loungeId,
    'candidate-winner',
    ['candidate-winner', 'candidate-loser'],
  );
  assert.equal(updated.currentTrackId, 'candidate-winner');
  assert.deepEqual(updated.queue, ['keep-track']);
  rooms.clearRooms();
});

test('socket chat emits sentiment updates and Soundclash votes broadcast live tallies', async (t) => {
  rooms.clearRooms();
  sentimentAggregator.clear();
  const loungeId = new mongoose.Types.ObjectId().toString();
  const hostId = new mongoose.Types.ObjectId().toString();
  const listenerId = new mongoose.Types.ObjectId().toString();
  rooms.createRoom({
    id: loungeId,
    name: 'Gateway test',
    inviteCode: 'ABCDEF0123',
    status: 'live',
  }, { userId: hostId, displayName: 'Host', role: 'host' });
  rooms.joinRoom(loungeId, { userId: hostId, displayName: 'Host', role: 'host' }, 'host-socket');

  const listener = createGatewayHarness({
    id: listenerId,
    role: 'listener',
    displayName: 'Listener',
  });
  listener.socket.data.loungeIds.add(loungeId);
  listener.socket.data.loungeRoles.set(loungeId, 'listener');
  const enqueueChatMessage = writeBuffer.enqueueChatMessage;
  writeBuffer.enqueueChatMessage = () => 'message-id';
  t.after(() => {
    writeBuffer.enqueueChatMessage = enqueueChatMessage;
    sentimentAggregator.clear(loungeId);
    rooms.clearRooms();
  });

  for (let index = 0; index < 5; index += 1) {
    await listener.handlers.get('lounge:chat:send').call(
      listener.socket,
      { loungeId, message: 'Great vibe!' },
    );
  }
  const sentimentEvents = listener.roomEvents
    .filter(({ event }) => event.type === 'lounge.sentiment.score');
  assert.equal(sentimentEvents.length, 5);
  assert.equal(sentimentEvents[4].event.payload.toneBurst.polarity, 'positive');

  const candidateIds = [0, 1].map(() => new mongoose.Types.ObjectId().toString());
  const candidateTracks = candidateIds.map((id, index) => ({
    _id: new mongoose.Types.ObjectId(id),
    title: `Candidate ${index + 1}`,
    artists: [`Artist ${index + 1}`],
    acoustic: { bpm: 120, camelot: '8A', energy: 0.6, valence: 0.5 },
  }));
  const findTracks = Track.find;
  const enqueueInteraction = writeBuffer.enqueueInteraction;
  Track.find = () => ({
    select() { return this; },
    lean: async () => candidateTracks,
  });
  writeBuffer.enqueueInteraction = () => 'interaction-id';
  const host = createGatewayHarness({ id: hostId, role: 'host', displayName: 'Host' });
  host.socket.data.loungeIds.add(loungeId);
  host.socket.data.loungeRoles.set(loungeId, 'host');
  soundclashState.clear(loungeId);
  t.after(() => {
    Track.find = findTracks;
    writeBuffer.enqueueInteraction = enqueueInteraction;
    soundclashState.clear(loungeId);
  });

  let opened;
  await host.handlers.get('lounge:soundclash:open').call(
    host.socket,
    { loungeId, candidateTrackIds: candidateIds },
    (response) => { opened = response; },
  );
  assert.equal(opened.ok, true);

  let voted;
  host.handlers.get('lounge:soundclash:vote').call(
    host.socket,
    { loungeId, trackId: candidateIds[1] },
    (response) => { voted = response; },
  );
  assert.equal(voted.ok, true);
  const tally = host.roomEvents.find(({ event }) => event.type === 'lounge.soundclash.vote.updated');
  assert.equal(tally.event.payload.candidates[1].votes, 1);
  assert.equal(tally.event.payload.voterId, hostId);

  let duplicate;
  host.handlers.get('lounge:soundclash:vote').call(
    host.socket,
    { loungeId, trackId: candidateIds[0] },
    (response) => { duplicate = response; },
  );
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.event.payload.code, 'ALREADY_VOTED');
});

test('play, completion, like, and co-listener activity is batched as interactions', (t) => {
  rooms.clearRooms();
  const loungeId = new mongoose.Types.ObjectId().toString();
  const hostId = new mongoose.Types.ObjectId().toString();
  const listenerId = new mongoose.Types.ObjectId().toString();
  const trackId = new mongoose.Types.ObjectId().toString();
  rooms.createRoom({
    id: loungeId,
    name: 'Interaction room',
    inviteCode: 'ABCDEF0123',
    status: 'live',
  }, { userId: hostId, displayName: 'Host', role: 'host' });
  rooms.joinRoom(loungeId, { userId: hostId, displayName: 'Host', role: 'host' }, 'host-room-socket');
  rooms.joinRoom(loungeId, { userId: listenerId, displayName: 'Listener', role: 'listener' }, 'listener-room-socket');
  rooms.enqueueTrack(loungeId, trackId);

  const interactions = [];
  const queueEvents = [];
  const enqueueInteraction = writeBuffer.enqueueInteraction;
  const enqueueQueueEvent = writeBuffer.enqueueQueueEvent;
  writeBuffer.enqueueInteraction = (interaction) => {
    interactions.push(interaction);
    return `interaction-${interactions.length}`;
  };
  writeBuffer.enqueueQueueEvent = (event) => {
    queueEvents.push(event);
    return `queue-event-${queueEvents.length}`;
  };
  const host = createGatewayHarness({ id: hostId, role: 'host', displayName: 'Host' });
  host.socket.data.loungeIds.add(loungeId);
  host.socket.data.loungeRoles.set(loungeId, 'host');
  const listener = createGatewayHarness({ id: listenerId, role: 'listener', displayName: 'Listener' });
  listener.socket.data.loungeIds.add(loungeId);
  listener.socket.data.loungeRoles.set(loungeId, 'listener');
  t.after(() => {
    writeBuffer.enqueueInteraction = enqueueInteraction;
    writeBuffer.enqueueQueueEvent = enqueueQueueEvent;
    rooms.clearRooms();
  });

  host.handlers.get('lounge:track:playNext').call(host.socket, { loungeId });
  assert.deepEqual(interactions.slice(0, 2).map(({ user, type, coListeners }) => ({
    user,
    type,
    coListeners,
  })), [
    { user: hostId, type: 'play', coListeners: [listenerId] },
    { user: listenerId, type: 'co_listen', coListeners: [hostId] },
  ]);
  assert.equal(queueEvents[0].type, 'started');

  let completed;
  host.handlers.get('lounge:track:complete').call(
    host.socket,
    { loungeId },
    (response) => { completed = response; },
  );
  assert.equal(completed.ok, true);
  assert.equal(queueEvents[1].type, 'completed');
  assert.deepEqual(interactions.slice(2).map(({ type }) => type), ['completion', 'completion']);
  assert.equal(rooms.snapshot(loungeId).currentTrackCompleted, true);

  listener.handlers.get('lounge:track:like').call(listener.socket, { loungeId, trackId });
  listener.handlers.get('lounge:track:like').call(listener.socket, { loungeId, trackId });
  assert.equal(interactions.filter(({ type }) => type === 'like').length, 1);
  assert.equal(rooms.snapshot(loungeId).currentTrackLikes, 1);
});

test('moderation state tracks locks, mutes, typing, and host transfers', () => {
  const loungeId = createTestRoom();
  rooms.joinRoom(loungeId, { userId: 'listener-1', displayName: 'Listener', role: 'listener' }, 'listener-socket');
  rooms.enqueueTrack(loungeId, 'track-1');

  rooms.setRoomLocked(loungeId, true);
  rooms.setTyping(loungeId, 'listener-1', true);
  assert.deepEqual(rooms.snapshot(loungeId).typingUserIds, ['listener-1']);
  rooms.setUserMuted(loungeId, 'listener-1', true);
  assert.equal(rooms.snapshot(loungeId).isLocked, true);
  assert.equal(rooms.canVoteForTrack(loungeId, 'track-1', 'listener-1'), false);
  assert.deepEqual(rooms.snapshot(loungeId).typingUserIds, []);

  const transferred = rooms.transferHost(loungeId, 'listener-1');
  assert.equal(transferred.hostOnline, true);
  assert.equal(transferred.queueFrozen, false);
  assert.equal(transferred.participants.find((entry) => entry.userId === 'host-1').role, 'co_dj');
  assert.equal(transferred.participants.find((entry) => entry.userId === 'listener-1').role, 'host');
  assert.deepEqual(rooms.getParticipantSocketIds(loungeId, 'listener-1'), ['listener-socket']);
  rooms.clearRooms();
});

test('mid-session join sends a complete snapshot in under two seconds', async (t) => {
  rooms.clearRooms();
  const loungeId = new mongoose.Types.ObjectId().toString();
  const hostId = new mongoose.Types.ObjectId().toString();
  const listenerId = new mongoose.Types.ObjectId().toString();
  const currentTrackId = new mongoose.Types.ObjectId().toString();
  const queuedTrackId = new mongoose.Types.ObjectId().toString();
  const lounge = {
    _id: new mongoose.Types.ObjectId(loungeId),
    name: 'Snapshot test',
    inviteCode: 'ABCDEF0123',
    status: 'live',
    isLocked: false,
    mutedUsers: [],
    host: { _id: new mongoose.Types.ObjectId(hostId), displayName: 'Host' },
    coDjs: [],
    participants: [new mongoose.Types.ObjectId(hostId), new mongoose.Types.ObjectId(listenerId)],
  };
  rooms.createRoom(lounge, { userId: hostId, displayName: 'Host', role: 'host' });
  rooms.joinRoom(loungeId, { userId: hostId, displayName: 'Host', role: 'host' }, 'host-socket');
  rooms.enqueueTrack(loungeId, currentTrackId);
  rooms.enqueueTrack(loungeId, queuedTrackId);
  rooms.playNext(loungeId);
  const findById = DJLounge.findById;
  DJLounge.findById = () => ({
    populate: () => ({ lean: async () => lounge }),
  });
  t.after(() => {
    DJLounge.findById = findById;
    rooms.clearRooms();
  });

  const socketEvents = new Map();
  const emitted = [];
  let connectionHandler;
  const socket = {
    id: 'snapshot-socket',
    data: {
      user: { id: listenerId, role: 'listener', displayName: 'Listener' },
      loungeRoles: new Map(),
    },
    on: (name, handler) => socketEvents.set(name, handler),
    emit: (name, event) => emitted.push({ name, event }),
    join: async () => {},
    leave: async () => {},
    to: () => ({ emit: () => {} }),
  };
  const io = {
    on: (name, handler) => {
      if (name === 'connection') connectionHandler = handler;
    },
    to: () => ({ emit: () => {} }),
  };
  registerLoungeGateway(io);
  connectionHandler(socket);

  let acknowledgement;
  const startedAt = performance.now();
  await socketEvents.get('lounge:join')({ loungeId }, (response) => {
    acknowledgement = response;
  });
  const elapsedMs = performance.now() - startedAt;

  assert.equal(acknowledgement.ok, true);
  assert.ok(elapsedMs < 2000, `snapshot took ${elapsedMs}ms`);
  assert.ok(emitted.some(({ name, event }) =>
    name === 'lounge:event' &&
    event.type === 'lounge.snapshot' &&
    event.payload.loungeId === loungeId &&
    event.payload.currentTrackId === currentTrackId &&
    event.payload.queue[0] === queuedTrackId &&
    event.payload.presenceCount === 2 &&
    Array.isArray(event.payload.participants)));

  const clientSentAt = Date.now() - 25;
  socketEvents.get('lounge.sync.ping')({ loungeId, clientSentAt });
  const pong = emitted.find(({ name }) => name === 'lounge.sync.pong');
  assert.equal(pong.event.type, 'lounge.sync.pong');
  assert.equal(pong.event.payload.clientSentAt, clientSentAt);
  assert.ok(pong.event.payload.serverSentAt >= pong.event.payload.serverReceivedAt);
});

test('reconnect restores a snapshot without duplicating participant join broadcasts', async (t) => {
  rooms.clearRooms();
  const loungeId = new mongoose.Types.ObjectId().toString();
  const hostId = new mongoose.Types.ObjectId().toString();
  const listenerId = new mongoose.Types.ObjectId().toString();
  const lounge = {
    _id: new mongoose.Types.ObjectId(loungeId),
    name: 'Reconnect test',
    inviteCode: 'ABCDEF0123',
    status: 'live',
    isLocked: false,
    mutedUsers: [],
    host: { _id: new mongoose.Types.ObjectId(hostId), displayName: 'Host' },
    coDjs: [],
    participants: [new mongoose.Types.ObjectId(hostId), new mongoose.Types.ObjectId(listenerId)],
  };
  rooms.createRoom(lounge, { userId: hostId, displayName: 'Host', role: 'host' });
  const findById = DJLounge.findById;
  const updateOne = DJLounge.updateOne;
  DJLounge.findById = () => ({
    populate: () => ({ lean: async () => lounge }),
  });
  DJLounge.updateOne = async () => ({ acknowledged: true });
  t.after(() => {
    DJLounge.findById = findById;
    DJLounge.updateOne = updateOne;
    rooms.clearRooms();
  });

  const makeListener = (socketId) => createGatewayHarness({
    id: listenerId,
    role: 'listener',
    displayName: 'Listener',
  }, socketId);
  const join = async (harness) => {
    let acknowledgement;
    await harness.handlers.get('lounge:join')({ loungeId }, (response) => {
      acknowledgement = response;
    });
    return acknowledgement;
  };
  const initialSocket = makeListener('initial-listener');
  assert.equal((await join(initialSocket)).ok, true);
  assert.equal(initialSocket.roomEvents.filter(({ event }) =>
    event.type === 'lounge.participants.updated').length, 1);

  await initialSocket.handlers.get('disconnect')();
  const reconnectSocket = makeListener('reconnected-listener');
  assert.equal((await join(reconnectSocket)).ok, true);
  assert.equal(reconnectSocket.roomEvents.filter(({ event }) =>
    event.type === 'lounge.participants.updated').length, 1);

  const updateCount = reconnectSocket.roomEvents.filter(({ event }) =>
    event.type === 'lounge.participants.updated').length;
  assert.equal((await join(reconnectSocket)).ok, true);
  assert.equal(reconnectSocket.roomEvents.filter(({ event }) =>
    event.type === 'lounge.participants.updated').length, updateCount);
  assert.equal(reconnectSocket.socketEvents.filter(({ event }) =>
    event.type === 'lounge.snapshot').length, 2);

  const participantIds = rooms.snapshot(loungeId).participants.map(({ userId }) => userId);
  assert.equal(participantIds.filter((userId) => userId === listenerId).length, 1);
  assert.equal(new Set(participantIds).size, participantIds.length);
});

test('socket role matrix restricts DJ playback and host-only room locking', async (t) => {
  const loungeId = createTestRoom();
  const updateOne = DJLounge.updateOne;
  DJLounge.updateOne = async () => ({ acknowledged: true });
  t.after(() => {
    DJLounge.updateOne = updateOne;
    rooms.clearRooms();
  });

  for (const role of ['listener', 'co_dj', 'host', 'admin']) {
    const harness = createGatewayHarness({
      id: `role-${role}`,
      role,
      displayName: role,
    });
    harness.socket.data.loungeIds.add(loungeId);
    harness.socket.data.loungeRoles.set(loungeId, role);

    let lockResponse;
    await harness.handlers.get('lounge:moderation:lock').call(
      harness.socket,
      { loungeId, locked: true },
      (response) => { lockResponse = response; },
    );
    const mayLock = ['host', 'admin'].includes(role);
    assert.equal(lockResponse.ok, mayLock, `${role} lock permission`);
    if (!mayLock) {
      assert.equal(lockResponse.event.payload.code, 'INSUFFICIENT_PERMISSIONS');
    }

    let playbackResponse;
    harness.handlers.get('lounge:track:playNext').call(
      harness.socket,
      { loungeId },
      (response) => { playbackResponse = response; },
    );
    const mayControlPlayback = ['co_dj', 'host', 'admin'].includes(role);
    assert.equal(playbackResponse.ok, false);
    assert.equal(
      playbackResponse.event.payload.code,
      mayControlPlayback ? 'QUEUE_EMPTY' : 'INSUFFICIENT_PERMISSIONS',
      `${role} playback permission`,
    );
  }
});

test('socket failures share a lounge correlation ID and omit raw error details', async (t) => {
  const loungeId = createTestRoom();
  const harness = createGatewayHarness({
    id: 'host-1',
    role: 'host',
    displayName: 'Host',
  });
  harness.socket.data.loungeIds.add(loungeId);
  harness.socket.data.loungeRoles.set(loungeId, 'host');
  const trackExists = Track.exists;
  const consoleError = console.error;
  const logEntries = [];
  Track.exists = async () => {
    throw new Error('private database connection detail');
  };
  console.error = (line) => logEntries.push(line);
  t.after(() => {
    Track.exists = trackExists;
    console.error = consoleError;
    rooms.clearRooms();
  });

  let response;
  await harness.handlers.get('lounge:queue:add').call(
    harness.socket,
    {
      loungeId,
      trackId: new mongoose.Types.ObjectId().toString(),
    },
    (acknowledgement) => { response = acknowledgement; },
  );

  const logRecord = JSON.parse(logEntries[0]);
  assert.equal(response.event.correlationId, logRecord.correlationId);
  assert.equal(logRecord.loungeId, loungeId);
  assert.equal(logRecord.operation, 'queue_add');
  assert.equal(JSON.stringify(logRecord).includes('private database connection detail'), false);
});

test('chat validates message bounds and safely carries markup as text', async (t) => {
  const loungeId = createTestRoom();
  const userId = new mongoose.Types.ObjectId().toString();
  const harness = createGatewayHarness({
    id: userId,
    role: 'listener',
    displayName: 'Listener',
  });
  harness.socket.data.loungeIds.add(loungeId);
  harness.socket.data.loungeRoles.set(loungeId, 'listener');
  const enqueueChatMessage = writeBuffer.enqueueChatMessage;
  const messages = [];
  writeBuffer.enqueueChatMessage = (message) => {
    messages.push(message);
    return 'message-xss-check';
  };
  t.after(() => {
    writeBuffer.enqueueChatMessage = enqueueChatMessage;
    sentimentAggregator.clear(loungeId);
    rooms.clearRooms();
  });

  const payload = '<script>alert("stored-xss")</script>';
  let accepted;
  harness.handlers.get('lounge:chat:send').call(
    harness.socket,
    { loungeId, message: payload },
    (response) => { accepted = response; },
  );
  assert.equal(accepted.ok, true);
  assert.equal(messages[0].message, payload);
  assert.equal(accepted.event.payload.message, payload);

  for (const message of ['', ' '.repeat(2001)]) {
    let rejected;
    harness.handlers.get('lounge:chat:send').call(
      harness.socket,
      { loungeId, message },
      (response) => { rejected = response; },
    );
    assert.equal(rejected.ok, false);
    assert.equal(rejected.event.payload.code, 'INVALID_MESSAGE');
  }
  assert.equal(messages.length, 1);
});

test('socket envelopes carry the agreed event fields', () => {
  const envelope = createEnvelope('lounge.snapshot', { loungeId: 'room-1' }, 'trace-1');
  assert.deepEqual(Object.keys(envelope), ['type', 'payload', 'timestamp', 'correlationId']);
  assert.equal(envelope.type, 'lounge.snapshot');
  assert.equal(envelope.payload.loungeId, 'room-1');
  assert.equal(envelope.correlationId, 'trace-1');
  assert.ok(Number.isFinite(Date.parse(envelope.timestamp)));
});
