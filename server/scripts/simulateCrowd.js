const { performance } = require('node:perf_hooks');
const { io } = require('socket.io-client');
const {
  isBpmCompatible,
  isCamelotCompatible,
} = require('../src/engine/acousticMatcher');

const DEFAULT_BASE_URL = 'http://127.0.0.1:3000';
const MAX_CLIENTS = 25;
const MAX_CHAT_MESSAGES_PER_CLIENT = 20;
const ACK_TIMEOUT_MS = 10_000;

function readConfig() {
  const rawClients = process.env.LOAD_CLIENTS_JSON;
  if (!rawClients) {
    throw new Error('Set LOAD_CLIENTS_JSON to a JSON array of 5-25 registered {email,password} accounts');
  }

  let credentials;
  try {
    credentials = JSON.parse(rawClients);
  } catch {
    throw new Error('LOAD_CLIENTS_JSON must contain valid JSON');
  }
  if (!Array.isArray(credentials) || credentials.length < 5 || credentials.length > MAX_CLIENTS ||
      credentials.some((user) => !user || typeof user.email !== 'string' ||
        typeof user.password !== 'string' || !user.email || !user.password)) {
    throw new Error('LOAD_CLIENTS_JSON must contain 5-25 accounts, each with email and password');
  }

  const chatMessagesPerClient = Number(process.env.LOAD_CHAT_MESSAGES_PER_CLIENT || 5);
  if (!Number.isInteger(chatMessagesPerClient) ||
      chatMessagesPerClient < 1 ||
      chatMessagesPerClient > MAX_CHAT_MESSAGES_PER_CLIENT) {
    throw new Error(`LOAD_CHAT_MESSAGES_PER_CLIENT must be between 1 and ${MAX_CHAT_MESSAGES_PER_CLIENT}`);
  }

  return {
    baseUrl: (process.env.LOAD_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, ''),
    credentials,
    chatMessagesPerClient,
  };
}

async function requestJson(baseUrl, route, { token, method = 'GET', body } = {}) {
  const headers = { accept: 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(new URL(route, `${baseUrl}/`), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const responseText = await response.text();
  let payload = null;
  if (responseText) {
    try {
      payload = JSON.parse(responseText);
    } catch {
      payload = { error: 'Response was not JSON' };
    }
  }
  if (!response.ok) {
    throw new Error(`${method} ${route} failed with HTTP ${response.status}: ${payload?.error || 'request rejected'}`);
  }
  return payload;
}

function emitWithAck(socket, eventName, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${eventName} acknowledgement timed out`)), ACK_TIMEOUT_MS);
    socket.emit(eventName, payload, (response) => {
      clearTimeout(timer);
      if (!response || response.ok !== true) {
        const message = response?.event?.payload?.message || 'Socket event rejected';
        reject(new Error(`${eventName} failed: ${message}`));
        return;
      }
      resolve(response);
    });
  });
}

function connectSocket(baseUrl, token) {
  const socket = io(baseUrl, {
    autoConnect: false,
    auth: { token },
    reconnection: false,
    timeout: ACK_TIMEOUT_MS,
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error('Socket connection timed out'));
    }, ACK_TIMEOUT_MS);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('connect_error', (error) => {
      clearTimeout(timer);
      socket.disconnect();
      reject(new Error(`Socket connection failed: ${error.message}`));
    });
    socket.connect();
  });
}

function chooseSegueChain(tracks) {
  const validTracks = tracks.filter((track) =>
    track && (track._id || track.id) && track.acoustic);
  for (const current of validTracks) {
    const next = validTracks.find((candidate) =>
      candidate !== current &&
      isBpmCompatible(current.acoustic.bpm, candidate.acoustic.bpm) &&
      isCamelotCompatible(current.acoustic.camelot, candidate.acoustic.camelot));
    if (next) {
      const third = validTracks.find((candidate) => candidate !== current && candidate !== next);
      if (third) {
        return [current, next, third];
      }
    }
  }
  throw new Error('At least three tracks and one BPM/Camelot-compatible segue pair are required; run npm run seed:tracks');
}

async function startCrowd(config = readConfig()) {
  const users = await Promise.all(config.credentials.map(async (credential) => {
    const result = await requestJson(config.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: credential,
    });
    return {
      accessToken: result.accessToken,
      user: result.user,
    };
  }));
  const host = users[0];
  const created = await requestJson(config.baseUrl, '/api/v1/lounges', {
    token: host.accessToken,
    method: 'POST',
    body: { name: `Load test ${new Date().toISOString()}` },
  });
  const loungeId = created.lounge.id;
  const inviteCode = created.lounge.inviteCode;

  await Promise.all(users.slice(1).map((user) => requestJson(config.baseUrl, '/api/v1/lounges/join', {
    token: user.accessToken,
    method: 'POST',
    body: { inviteCode },
  })));

  const trackResponse = await requestJson(config.baseUrl, '/api/v1/tracks', {
    token: host.accessToken,
  });
  const selectedTracks = chooseSegueChain(trackResponse.tracks || []);
  const sockets = [];
  const queueStates = new Map();
  const eventReceipts = new Map();
  const sentimentEvents = [];
  const joinSnapshotLatenciesMs = [];
  const clients = [];

  try {
    for (let index = 0; index < users.length; index += 1) {
      const user = users[index];
      const socket = await connectSocket(config.baseUrl, user.accessToken);
      sockets.push(socket);
      socket.on('lounge:event', (event) => {
        if (event.type === 'lounge.sentiment.score') {
          sentimentEvents.push(event.payload);
        }
        if (['lounge.snapshot', 'lounge.queue.updated', 'lounge.queue.reordered'].includes(event.type)) {
          const queue = event.payload && event.payload.queue;
          if (Array.isArray(queue)) queueStates.set(index, [...queue]);
        }
        const eventId = event.type === 'lounge.chat.created'
          ? event.payload?.messageId
          : event.type === 'lounge.queue.reordered'
            ? event.payload?.vote?.interactionId
            : null;
        if (eventId) {
          const key = `${event.type}:${eventId}`;
          if (!eventReceipts.has(key)) eventReceipts.set(key, new Map());
          eventReceipts.get(key).set(index, performance.now());
        }
      });

      const joinStartedAt = performance.now();
      await emitWithAck(socket, 'lounge:join', { loungeId });
      joinSnapshotLatenciesMs.push(performance.now() - joinStartedAt);
      clients.push({ socket, user, index });
    }

    for (const track of selectedTracks) {
      await emitWithAck(clients[0].socket, 'lounge:queue:add', {
        loungeId,
        trackId: String(track._id || track.id),
      });
    }
    await emitWithAck(clients[0].socket, 'lounge:track:playNext', { loungeId });
  } catch (error) {
    sockets.forEach((socket) => socket.disconnect());
    throw error;
  }

  return {
    baseUrl: config.baseUrl,
    clients,
    config,
    eventReceipts,
    loungeId,
    queueStates,
    selectedTracks,
    sentimentEvents,
    joinSnapshotLatenciesMs,
    close() {
      sockets.forEach((socket) => socket.disconnect());
    },
  };
}

function summarizeSamples(samples) {
  const sorted = [...samples].sort((left, right) => left - right);
  if (sorted.length === 0) return { count: 0, p95Ms: null, maxMs: null };
  return {
    count: sorted.length,
    p95Ms: Number(sorted[Math.ceil(sorted.length * 0.95) - 1].toFixed(2)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
  };
}

async function waitForReceipts(session, eventType, eventId, expectedCount) {
  const key = `${eventType}:${eventId}`;
  const deadline = Date.now() + ACK_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const receipts = session.eventReceipts.get(key);
    if (receipts && receipts.size >= expectedCount) {
      return [...receipts.values()];
    }
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error(`Timed out waiting for ${eventType} fan-out to ${expectedCount} clients`);
}

async function sendMeasuredEvent(session, client, eventName, eventType, payload) {
  const startedAt = performance.now();
  const acknowledgement = await emitWithAck(client.socket, eventName, payload);
  const eventPayload = acknowledgement.event.payload;
  const eventId = eventType === 'lounge.chat.created'
    ? eventPayload.messageId
    : eventPayload.vote.interactionId;
  const receipts = await waitForReceipts(session, eventType, eventId, session.clients.length);
  const earliest = Math.min(...receipts);
  const latest = Math.max(...receipts);
  return {
    fanoutMs: latest - startedAt,
    receiptSkewMs: latest - earliest,
  };
}

async function simulateCrowd(session, options = {}) {
  const chatMessagesPerClient = options.chatMessagesPerClient ||
    session.config.chatMessagesPerClient;
  if (!Number.isInteger(chatMessagesPerClient) ||
      chatMessagesPerClient < 1 ||
      chatMessagesPerClient > MAX_CHAT_MESSAGES_PER_CLIENT) {
    throw new RangeError(`chatMessagesPerClient must be between 1 and ${MAX_CHAT_MESSAGES_PER_CLIENT}`);
  }

  const voteTracks = session.selectedTracks.slice(1, 3);
  const voteSamples = await Promise.all(session.clients.flatMap((client) =>
    voteTracks.map((track) => sendMeasuredEvent(
      session,
      client,
      'lounge:queue:vote',
      'lounge.queue.reordered',
      { loungeId: session.loungeId, trackId: String(track._id || track.id) },
    ))));

  const chatSamples = await Promise.all(session.clients.flatMap((client) =>
    Array.from({ length: chatMessagesPerClient }, (_, messageIndex) =>
      sendMeasuredEvent(
        session,
        client,
        'lounge:chat:send',
        'lounge.chat.created',
        {
          loungeId: session.loungeId,
          message: `Great banger, amazing vibe ${client.index}-${messageIndex}`,
        },
      ))));

  const queueSnapshots = [...session.queueStates.values()];
  const finalQueueConsistent = queueSnapshots.length === session.clients.length &&
    queueSnapshots.every((queue) => JSON.stringify(queue) === JSON.stringify(queueSnapshots[0]));
  const receiptSkews = [...voteSamples, ...chatSamples].map(({ receiptSkewMs }) => receiptSkewMs);
  const fanoutLatencies = [...voteSamples, ...chatSamples].map(({ fanoutMs }) => fanoutMs);
  const toneBurstDetected = session.sentimentEvents.some((event) =>
    event.toneBurst && event.toneBurst.polarity === 'positive');
  const presenceCount = session.clients.length;

  return {
    simulatedClients: session.clients.length,
    queueTracksVoted: voteTracks.length,
    concurrentVotes: voteSamples.length,
    chatMessages: chatSamples.length,
    queueStateSyncDrift: {
      ...summarizeSamples(receiptSkews),
      unit: 'ms',
      finalQueueConsistent,
    },
    socketFanout: {
      ...summarizeSamples(fanoutLatencies),
      unit: 'ms',
    },
    joinSnapshot: {
      ...summarizeSamples(session.joinSnapshotLatenciesMs),
      unit: 'ms',
    },
    sentiment: {
      positiveToneBurstDetected: toneBurstDetected,
      latestScore: session.sentimentEvents.length
        ? session.sentimentEvents[session.sentimentEvents.length - 1].score
        : null,
    },
    presenceCount,
  };
}

async function main() {
  const config = readConfig();
  let session;
  try {
    session = await startCrowd(config);
    const metrics = await simulateCrowd(session);
    console.log(JSON.stringify({
      loungeId: session.loungeId,
      note: 'Creates a load-test lounge and leaves its history in the configured database.',
      metrics,
    }, null, 2));
    if (
      metrics.queueStateSyncDrift.maxMs >= 100 ||
      !metrics.queueStateSyncDrift.finalQueueConsistent ||
      metrics.socketFanout.p95Ms >= 500 ||
      metrics.joinSnapshot.maxMs >= 2000 ||
      !metrics.sentiment.positiveToneBurstDetected
    ) {
      process.exitCode = 1;
    }
  } finally {
    if (session) session.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Crowd simulation failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  readConfig,
  requestJson,
  simulateCrowd,
  startCrowd,
  summarizeSamples,
};
