const mongoose = require('mongoose');
const DJLounge = require('../models/DJLounge');
const Track = require('../models/Track');
const loungeRooms = require('../state/loungeRooms');
const { writeBuffer } = require('../state/writeBuffer');
const { requireSocketRole } = require('../middleware/socketAuth');
const { createEnvelope } = require('./envelope');
const { sentimentAggregator } = require('../engine/sentimentAggregator');
const soundclashState = require('../state/soundclash');
const { logError } = require('../utils/safeLogger');

const PARTICIPANT_ROLES = ['listener', 'co_dj', 'host', 'admin'];
const DJ_ROLES = ['co_dj', 'host', 'admin'];
const MODERATOR_ROLES = ['co_dj', 'host', 'admin'];
const HOST_ROLES = ['host', 'admin'];
const SOUNDCLASH_DURATION_MS = soundclashState.DEFAULT_DURATION_MS;
const soundclashTimers = new Map();

function roomName(loungeId) {
  return `lounge:${loungeId}`;
}

function sendFailure(socket, acknowledge, code, message, correlationId) {
  const event = createEnvelope('error', { code, message }, correlationId);
  if (typeof acknowledge === 'function') {
    acknowledge({ ok: false, event });
  } else {
    socket.emit('lounge:event', event);
  }
}

function logSocketFailure(operation, loungeId, error) {
  return logError('socket_operation_failed', {
    operation,
    loungeId: loungeId === undefined ? undefined : String(loungeId),
  }, error);
}

function sendSuccess(acknowledge, event) {
  if (typeof acknowledge === 'function') {
    acknowledge({ ok: true, event });
  }
}

function broadcastSnapshot(io, loungeId, type) {
  const currentSnapshot = loungeRooms.snapshot(loungeId);
  if (!currentSnapshot) {
    return null;
  }
  const event = createEnvelope(type, currentSnapshot);
  io.to(roomName(loungeId)).emit('lounge:event', event);
  return event;
}

function isSocketInLounge(socket, loungeId) {
  return socket.data.loungeIds.has(String(loungeId));
}

function getOnlineCoListeners(snapshot, userId) {
  return snapshot.participants
    .filter((participant) => participant.online && participant.userId !== String(userId))
    .map((participant) => participant.userId);
}

function enqueueSessionInteractions(loungeId, trackId, type, actorUserId, snapshot) {
  const activeUsers = snapshot.participants
    .filter((participant) => participant.online)
    .map((participant) => participant.userId);
  for (const userId of activeUsers) {
    const interactionType = type === 'play' && userId !== String(actorUserId)
      ? 'co_listen'
      : type;
    writeBuffer.enqueueInteraction({
      user: userId,
      lounge: loungeId,
      track: trackId,
      type: interactionType,
      coListeners: activeUsers.filter((coListenerId) => coListenerId !== userId),
    });
  }
}

function syncSocketRole(io, loungeId, userId, role) {
  for (const socketId of loungeRooms.getParticipantSocketIds(loungeId, userId)) {
    const memberSocket = io.sockets.sockets.get(socketId);
    if (memberSocket) {
      memberSocket.data.loungeRoles.set(String(loungeId), role);
    }
  }
}

function clearSoundclashTimer(loungeId) {
  const timer = soundclashTimers.get(String(loungeId));
  if (timer) {
    clearTimeout(timer);
    soundclashTimers.delete(String(loungeId));
  }
}

function scheduleSoundclashResolution(io, loungeId, battle) {
  clearSoundclashTimer(loungeId);
  const delay = Math.max(0, battle.endsAt - Date.now());
  const timer = setTimeout(() => resolveSoundclash(io, loungeId, battle.battleId), delay);
  timer.unref();
  soundclashTimers.set(String(loungeId), timer);
}

function applySoundclashSplice(loungeId, battle) {
  if (!loungeRooms.canMutateQueue(loungeId)) {
    return null;
  }
  const before = loungeRooms.snapshot(loungeId);
  const winnerTrackId = battle.winnerTrackId;
  const candidateTrackIds = battle.candidates.map((candidate) => candidate.trackId);
  const winnerWasQueued = before.queue.includes(winnerTrackId);
  const updatedSnapshot = loungeRooms.spliceQueue(loungeId, winnerTrackId, candidateTrackIds);
  if (!updatedSnapshot) {
    return null;
  }

  if (before.currentTrackId !== winnerTrackId) {
    writeBuffer.enqueueQueueEvent({
      lounge: loungeId,
      track: winnerTrackId,
      actor: battle.startedBy,
      type: winnerWasQueued ? 'reordered' : 'added',
      position: 0,
    });
    writeBuffer.enqueueTimelineEntry({
      lounge: loungeId,
      track: winnerTrackId,
      actor: battle.startedBy,
      type: winnerWasQueued ? 'track_reordered' : 'track_added',
    });
  }
  for (const candidateTrackId of candidateTrackIds) {
    if (candidateTrackId !== winnerTrackId && before.queue.includes(candidateTrackId)) {
      writeBuffer.enqueueQueueEvent({
        lounge: loungeId,
        track: candidateTrackId,
        actor: battle.startedBy,
        type: 'removed',
      });
      writeBuffer.enqueueTimelineEntry({
        lounge: loungeId,
        track: candidateTrackId,
        actor: battle.startedBy,
        type: 'track_removed',
      });
    }
  }
  return updatedSnapshot;
}

function broadcastResolvedBattle(io, loungeId, battle, queueSnapshot) {
  const event = createEnvelope('lounge.soundclash.resolved', {
    ...battle,
    queueSnapshot,
    queueSplicePending: battle.queueSplicePending,
  });
  io.to(roomName(loungeId)).emit('lounge:event', event);
  if (!battle.queueSplicePending && queueSnapshot) {
    broadcastSnapshot(io, loungeId, 'lounge.queue.updated');
  }
  return event;
}

function resolveSoundclash(io, loungeId, battleId) {
  const currentBattle = soundclashState.getBattle(loungeId);
  if (!currentBattle || currentBattle.status !== 'open' || currentBattle.battleId !== battleId) {
    return null;
  }
  if (Date.now() < currentBattle.endsAt) {
    scheduleSoundclashResolution(io, loungeId, currentBattle);
    return null;
  }

  clearSoundclashTimer(loungeId);
  const resolvedBattle = soundclashState.resolveBattle(loungeId, Date.now());
  if (!resolvedBattle) {
    return null;
  }
  soundclashState.setQueueSplicePending(loungeId, true);
  const queueSnapshot = applySoundclashSplice(
    loungeId,
    soundclashState.getBattle(loungeId),
  );
  const finalBattle = soundclashState.setQueueSplicePending(loungeId, !queueSnapshot);
  return broadcastResolvedBattle(io, loungeId, finalBattle, queueSnapshot || loungeRooms.snapshot(loungeId));
}

function applyPendingSoundclashSplice(io, loungeId) {
  const battle = soundclashState.getBattle(loungeId);
  if (!battle || battle.status !== 'resolved' || !battle.queueSplicePending) {
    return null;
  }
  const queueSnapshot = applySoundclashSplice(loungeId, battle);
  if (!queueSnapshot) {
    return null;
  }
  const finalBattle = soundclashState.setQueueSplicePending(loungeId, false);
  broadcastResolvedBattle(io, loungeId, finalBattle, queueSnapshot);
  return queueSnapshot;
}

function registerLoungeGateway(io) {
  io.on('connection', (socket) => {
    socket.data.loungeIds = new Set();
    socket.data.sync = { lastPingAt: null, clockOffsetMs: null };

    socket.on('lounge:join', async (payload = {}, acknowledge) => {
      const loungeId = payload && payload.loungeId;
      if (!mongoose.isValidObjectId(loungeId)) {
        return sendFailure(socket, acknowledge, 'INVALID_LOUNGE_ID', 'A valid lounge ID is required');
      }

      try {
        const lounge = await DJLounge.findById(loungeId).populate('host', 'displayName').lean();
        if (!lounge || lounge.status === 'ended') {
          return sendFailure(socket, acknowledge, 'LOUNGE_NOT_FOUND', 'Lounge is unavailable');
        }

        const isHost = String(lounge.host && lounge.host._id) === socket.data.user.id;
        const isCoDj = Array.isArray(lounge.coDjs) &&
          lounge.coDjs.some((coDj) => String(coDj._id || coDj) === socket.data.user.id);
        const isParticipant = Array.isArray(lounge.participants) &&
          lounge.participants.some((participantId) => String(participantId) === socket.data.user.id);
        const isAdmin = socket.data.user.role === 'admin';
        if (lounge.isLocked && !isHost && !isCoDj && !isParticipant && !isAdmin) {
          return sendFailure(socket, acknowledge, 'LOUNGE_LOCKED', 'This lounge is locked');
        }
        if (!isHost && !isCoDj && !isParticipant && !isAdmin) {
          const code = lounge.isLocked ? 'LOUNGE_LOCKED' : 'INVITE_REQUIRED';
          const message = lounge.isLocked
            ? 'This lounge is locked'
            : 'Join the lounge with its invite code first';
          return sendFailure(socket, acknowledge, code, message);
        }

        const loungeRole = isHost ? 'host' : isCoDj ? 'co_dj' : socket.data.user.role;
        loungeRooms.ensureRoom(lounge, lounge.host && {
          userId: lounge.host._id,
          displayName: lounge.host.displayName,
          role: 'host',
        });
        const wasOnline = loungeRooms.snapshot(loungeId).participants.some(
          (participant) => participant.userId === socket.data.user.id && participant.online,
        );
        if (loungeRooms.isUserMuted(loungeId, socket.data.user.id) ||
            (Array.isArray(lounge.mutedUsers) && lounge.mutedUsers.some((id) => String(id) === socket.data.user.id))) {
          loungeRooms.setUserMuted(loungeId, socket.data.user.id, true);
        }
        const joinedSnapshot = loungeRooms.joinRoom(loungeId, {
          ...socket.data.user,
          role: loungeRole,
        }, socket.id);
        if (!joinedSnapshot) {
          return sendFailure(socket, acknowledge, 'LOUNGE_NOT_FOUND', 'Lounge state is unavailable');
        }

        const channel = roomName(loungeId);
        await socket.join(channel);
        socket.data.loungeIds.add(String(loungeId));
        socket.data.loungeRoles.set(String(loungeId), loungeRole);
        applyPendingSoundclashSplice(io, loungeId);

        const currentSnapshot = loungeRooms.snapshot(loungeId);
        const snapshotEvent = createEnvelope('lounge.snapshot', currentSnapshot);
        socket.emit('lounge:event', snapshotEvent);
        sendSuccess(acknowledge, snapshotEvent);
        socket.emit('lounge:event', createEnvelope(
          'lounge.sentiment.score',
          sentimentAggregator.getSnapshot(loungeId),
        ));
        const battleSnapshot = soundclashState.getBattle(loungeId, socket.data.user.id);
        if (battleSnapshot) {
          const battleEventType = battleSnapshot.status === 'open'
            ? 'lounge.soundclash.open'
            : 'lounge.soundclash.resolved';
          socket.emit('lounge:event', createEnvelope(battleEventType, {
            ...battleSnapshot,
            queueSnapshot: currentSnapshot,
          }));
        }
        if (!wasOnline) {
          broadcastSnapshot(io, loungeId, 'lounge.participants.updated');
        }
      } catch (error) {
        const correlationId = logSocketFailure('lounge_join', loungeId, error);
        sendFailure(socket, acknowledge, 'LOUNGE_JOIN_FAILED', 'Unable to join lounge', correlationId);
      }
    });

    socket.on('lounge:leave', async (payload = {}, acknowledge) => {
      const loungeId = payload && payload.loungeId;
      if (!isSocketInLounge(socket, loungeId)) {
        return sendFailure(socket, acknowledge, 'NOT_IN_LOUNGE', 'Join the lounge before leaving it');
      }

      try {
        const wasLastSocket = !loungeRooms.hasOtherSockets(loungeId, socket.data.user.id, socket.id);
        const wasTyping = wasLastSocket && loungeRooms.isTyping(loungeId, socket.data.user.id);
        if (wasLastSocket) {
          loungeRooms.setTyping(loungeId, socket.data.user.id, false);
        }
        if (wasTyping) {
          socket.to(roomName(loungeId)).emit('lounge:event', createEnvelope('lounge.typing', {
            userId: socket.data.user.id,
            displayName: socket.data.user.displayName,
            typing: false,
          }));
        }
        await socket.leave(roomName(loungeId));
        socket.data.loungeIds.delete(String(loungeId));
        socket.data.loungeRoles.delete(String(loungeId));
        const currentSnapshot = loungeRooms.leaveRoom(loungeId, socket.data.user.id, socket.id);
        if (currentSnapshot && !currentSnapshot.participants.some((participant) => participant.userId === socket.data.user.id)) {
          await DJLounge.updateOne({ _id: loungeId }, {
            $pull: { participants: socket.data.user.id },
          });
        }
        const event = createEnvelope('lounge.participants.updated', currentSnapshot);
        io.to(roomName(loungeId)).emit('lounge:event', event);
        sendSuccess(acknowledge, event);
      } catch (error) {
        const correlationId = logSocketFailure('lounge_leave', loungeId, error);
        sendFailure(socket, acknowledge, 'LOUNGE_LEAVE_FAILED', 'Unable to leave lounge', correlationId);
      }
    });

    socket.on('lounge:queue:add', requireSocketRole(...PARTICIPANT_ROLES)(async function addToQueue(payload = {}, acknowledge) {
      const loungeId = payload && payload.loungeId;
      const trackId = payload && payload.trackId;
      if (!isSocketInLounge(this, loungeId)) {
        return sendFailure(this, acknowledge, 'NOT_IN_LOUNGE', 'Join the lounge before changing its queue');
      }
      if (!loungeRooms.canMutateQueue(loungeId)) {
        return sendFailure(this, acknowledge, 'HOST_OFFLINE', 'Queue changes are paused until the host reconnects');
      }
      if (loungeRooms.isUserMuted(loungeId, this.data.user.id)) {
        return sendFailure(this, acknowledge, 'USER_MUTED', 'Muted participants cannot change the queue');
      }
      if (!mongoose.isValidObjectId(trackId)) {
        return sendFailure(this, acknowledge, 'INVALID_TRACK_ID', 'A valid track ID is required');
      }

      try {
        const trackExists = await Track.exists({ _id: trackId });
        if (!trackExists) {
          return sendFailure(this, acknowledge, 'TRACK_NOT_FOUND', 'Track not found');
        }
        const currentSnapshot = loungeRooms.snapshot(loungeId);
        if (!loungeRooms.canMutateQueue(loungeId)) {
          return sendFailure(this, acknowledge, 'HOST_OFFLINE', 'Queue changes are paused until the host reconnects');
        }
        if (currentSnapshot.queue.includes(String(trackId))) {
          return sendFailure(this, acknowledge, 'TRACK_ALREADY_QUEUED', 'Track is already in the queue');
        }
        const position = loungeRooms.getNextQueuePosition(loungeId);
        writeBuffer.enqueueQueueEvent({
          lounge: loungeId,
          track: trackId,
          actor: this.data.user.id,
          type: 'added',
          position,
        });
        writeBuffer.enqueueTimelineEntry({
          lounge: loungeId,
          track: trackId,
          actor: this.data.user.id,
          type: 'track_added',
        });
        const updatedSnapshot = loungeRooms.enqueueTrack(loungeId, trackId);
        if (!updatedSnapshot) {
          return sendFailure(this, acknowledge, 'TRACK_ALREADY_QUEUED', 'Track is already in the queue');
        }
        const event = broadcastSnapshot(io, loungeId, 'lounge.queue.updated');
        sendSuccess(acknowledge, event);
      } catch (error) {
        const correlationId = logSocketFailure('queue_add', loungeId, error);
        sendFailure(this, acknowledge, 'QUEUE_UPDATE_FAILED', 'Unable to update lounge queue', correlationId);
      }
    }));

    socket.on('lounge:queue:vote', requireSocketRole(...PARTICIPANT_ROLES)(function voteForQueueTrack(payload = {}, acknowledge) {
      const loungeId = payload && payload.loungeId;
      const trackId = payload && payload.trackId;
      if (!isSocketInLounge(this, loungeId)) {
        return sendFailure(this, acknowledge, 'NOT_IN_LOUNGE', 'Join the lounge before voting');
      }
      if (!loungeRooms.canMutateQueue(loungeId)) {
        return sendFailure(this, acknowledge, 'HOST_OFFLINE', 'Queue changes are paused until the host reconnects');
      }
      if (loungeRooms.isUserMuted(loungeId, this.data.user.id)) {
        return sendFailure(this, acknowledge, 'USER_MUTED', 'Muted participants cannot vote');
      }
      if (!mongoose.isValidObjectId(trackId)) {
        return sendFailure(this, acknowledge, 'INVALID_TRACK_ID', 'A valid track ID is required');
      }
      if (!loungeRooms.canVoteForTrack(loungeId, trackId, this.data.user.id)) {
        return sendFailure(this, acknowledge, 'VOTE_NOT_ALLOWED', 'This track cannot be voted on by this participant');
      }

      try {
        const interactionId = writeBuffer.enqueueInteraction({
          user: this.data.user.id,
          lounge: loungeId,
          track: trackId,
          type: 'vote',
        });
        const result = loungeRooms.voteForTrack(loungeId, trackId, this.data.user.id);
        writeBuffer.enqueueTimelineEntry({
          lounge: loungeId,
          track: trackId,
          actor: this.data.user.id,
          type: 'track_reordered',
        });
        const event = createEnvelope('lounge.queue.reordered', {
          ...result.snapshot,
          vote: { interactionId, trackId, userId: this.data.user.id },
        });
        io.to(roomName(loungeId)).emit('lounge:event', event);
        sendSuccess(acknowledge, event);
      } catch (error) {
        const correlationId = logSocketFailure('queue_vote', loungeId, error);
        sendFailure(this, acknowledge, 'VOTE_FAILED', 'Unable to record vote', correlationId);
      }
    }));

    socket.on('lounge:track:playNext', requireSocketRole(...DJ_ROLES)(function startNextTrack(payload = {}, acknowledge) {
      const loungeId = payload && payload.loungeId;
      if (!isSocketInLounge(this, loungeId)) {
        return sendFailure(this, acknowledge, 'NOT_IN_LOUNGE', 'Join the lounge before changing playback');
      }
      if (!loungeRooms.canMutateQueue(loungeId)) {
        return sendFailure(this, acknowledge, 'HOST_OFFLINE', 'Playback changes are paused until the host reconnects');
      }
      if (loungeRooms.isUserMuted(loungeId, this.data.user.id)) {
        return sendFailure(this, acknowledge, 'USER_MUTED', 'Muted participants cannot change playback');
      }

      const beforePlayback = loungeRooms.snapshot(loungeId);
      if (!beforePlayback || beforePlayback.queue.length === 0) {
        return sendFailure(this, acknowledge, 'QUEUE_EMPTY', 'There are no queued tracks');
      }
      try {
        writeBuffer.enqueueQueueEvent({
          lounge: loungeId,
          track: beforePlayback.queue[0],
          actor: this.data.user.id,
          type: 'started',
          position: 0,
        });
        writeBuffer.enqueueTimelineEntry({
          lounge: loungeId,
          track: beforePlayback.queue[0],
          actor: this.data.user.id,
          type: 'track_started',
        });
        enqueueSessionInteractions(
          loungeId,
          beforePlayback.queue[0],
          'play',
          this.data.user.id,
          beforePlayback,
        );
        const currentSnapshot = loungeRooms.playNext(loungeId);
        const event = createEnvelope('lounge.playback.updated', currentSnapshot);
        io.to(roomName(loungeId)).emit('lounge:event', event);
        sendSuccess(acknowledge, event);
      } catch (error) {
        const correlationId = logSocketFailure('playback_next', loungeId, error);
        sendFailure(this, acknowledge, 'PLAYBACK_UPDATE_FAILED', 'Unable to start the next track', correlationId);
      }
    }));

    socket.on('lounge:track:complete', requireSocketRole(...DJ_ROLES)(function completeCurrentTrack(payload = {}, acknowledge) {
      const loungeId = payload && payload.loungeId;
      if (!isSocketInLounge(this, loungeId)) {
        return sendFailure(this, acknowledge, 'NOT_IN_LOUNGE', 'Join the lounge before completing a track');
      }
      if (!loungeRooms.canMutateQueue(loungeId)) {
        return sendFailure(this, acknowledge, 'HOST_OFFLINE', 'Playback changes are paused until the host reconnects');
      }
      if (loungeRooms.isUserMuted(loungeId, this.data.user.id)) {
        return sendFailure(this, acknowledge, 'USER_MUTED', 'Muted participants cannot complete a track');
      }

      const beforePlayback = loungeRooms.snapshot(loungeId);
      if (!beforePlayback || !beforePlayback.currentTrackId) {
        return sendFailure(this, acknowledge, 'NO_CURRENT_TRACK', 'There is no current track to complete');
      }
      if (beforePlayback.currentTrackCompleted) {
        return sendFailure(this, acknowledge, 'TRACK_ALREADY_COMPLETED', 'The current track was already completed');
      }

      try {
        writeBuffer.enqueueQueueEvent({
          lounge: loungeId,
          track: beforePlayback.currentTrackId,
          actor: this.data.user.id,
          type: 'completed',
        });
        writeBuffer.enqueueTimelineEntry({
          lounge: loungeId,
          track: beforePlayback.currentTrackId,
          actor: this.data.user.id,
          type: 'track_completed',
        });
        enqueueSessionInteractions(
          loungeId,
          beforePlayback.currentTrackId,
          'completion',
          this.data.user.id,
          beforePlayback,
        );
        const currentSnapshot = loungeRooms.markCurrentTrackCompleted(loungeId);
        const event = createEnvelope('lounge.playback.completed', currentSnapshot);
        io.to(roomName(loungeId)).emit('lounge:event', event);
        sendSuccess(acknowledge, event);
      } catch (error) {
        const correlationId = logSocketFailure('playback_complete', loungeId, error);
        sendFailure(this, acknowledge, 'TRACK_COMPLETION_FAILED', 'Unable to record track completion', correlationId);
      }
    }));

    socket.on('lounge:track:like', requireSocketRole(...PARTICIPANT_ROLES)(function likeCurrentTrack(payload = {}, acknowledge) {
      const loungeId = payload && payload.loungeId;
      if (!isSocketInLounge(this, loungeId)) {
        return sendFailure(this, acknowledge, 'NOT_IN_LOUNGE', 'Join the lounge before liking a track');
      }
      if (loungeRooms.isUserMuted(loungeId, this.data.user.id)) {
        return sendFailure(this, acknowledge, 'USER_MUTED', 'Muted participants cannot like tracks');
      }
      const beforePlayback = loungeRooms.snapshot(loungeId);
      const trackId = payload.trackId || (beforePlayback && beforePlayback.currentTrackId);
      if (!beforePlayback || !trackId || !mongoose.isValidObjectId(trackId) ||
          String(trackId) !== beforePlayback.currentTrackId) {
        return sendFailure(this, acknowledge, 'INVALID_TRACK', 'Like the track that is currently playing');
      }

      try {
        if (loungeRooms.canLikeCurrentTrack(loungeId, this.data.user.id, trackId)) {
          writeBuffer.enqueueInteraction({
            user: this.data.user.id,
            lounge: loungeId,
            track: trackId,
            type: 'like',
            coListeners: getOnlineCoListeners(beforePlayback, this.data.user.id),
          });
        }
        const result = loungeRooms.likeCurrentTrack(loungeId, this.data.user.id, trackId);
        const event = createEnvelope('lounge.track.liked', {
          loungeId: String(loungeId),
          trackId: String(trackId),
          userId: this.data.user.id,
          likes: result.likes,
          snapshot: result.snapshot,
        });
        io.to(roomName(loungeId)).emit('lounge:event', event);
        sendSuccess(acknowledge, event);
      } catch (error) {
        const correlationId = logSocketFailure('track_like', loungeId, error);
        sendFailure(this, acknowledge, 'TRACK_LIKE_FAILED', 'Unable to record track like', correlationId);
      }
    }));

    socket.on('lounge:chat:send', requireSocketRole(...PARTICIPANT_ROLES)(function sendChatMessage(payload = {}, acknowledge) {
      const loungeId = payload && payload.loungeId;
      const message = typeof (payload && payload.message) === 'string' ? payload.message.trim() : '';
      if (!isSocketInLounge(this, loungeId)) {
        return sendFailure(this, acknowledge, 'NOT_IN_LOUNGE', 'Join the lounge before sending a message');
      }
      if (loungeRooms.isUserMuted(loungeId, this.data.user.id)) {
        return sendFailure(this, acknowledge, 'USER_MUTED', 'Muted participants cannot send messages');
      }
      if (!message || message.length > 2000) {
        return sendFailure(this, acknowledge, 'INVALID_MESSAGE', 'Message must contain 1-2000 characters');
      }

      try {
        const messageId = writeBuffer.enqueueChatMessage({
          lounge: loungeId,
          sender: this.data.user.id,
          message,
        });
        const event = createEnvelope('lounge.chat.created', {
          messageId,
          sender: {
            userId: this.data.user.id,
            displayName: this.data.user.displayName,
          },
          message,
        });
        io.to(roomName(loungeId)).emit('lounge:event', event);
        const sentiment = sentimentAggregator.ingestMessage(
          loungeId,
          this.data.user.id,
          message,
          Date.now(),
        );
        io.to(roomName(loungeId)).emit(
          'lounge:event',
          createEnvelope('lounge.sentiment.score', sentiment),
        );
        sendSuccess(acknowledge, event);
      } catch (error) {
        const correlationId = logSocketFailure('chat_send', loungeId, error);
        sendFailure(this, acknowledge, 'CHAT_MESSAGE_FAILED', 'Unable to send message', correlationId);
      }
    }));

    socket.on('lounge:typing', function updateTyping(payload = {}, acknowledge) {
      const loungeId = payload && payload.loungeId;
      if (!isSocketInLounge(this, loungeId)) {
        return sendFailure(this, acknowledge, 'NOT_IN_LOUNGE', 'Join the lounge before sending typing status');
      }
      if (loungeRooms.isUserMuted(loungeId, this.data.user.id)) {
        return sendFailure(this, acknowledge, 'USER_MUTED', 'Muted participants cannot send typing status');
      }
      const typing = payload.typing === true;
      loungeRooms.setTyping(loungeId, this.data.user.id, typing);
      const event = createEnvelope('lounge.typing', {
        userId: this.data.user.id,
        displayName: this.data.user.displayName,
        typing,
        presenceCount: loungeRooms.snapshot(loungeId).presenceCount,
      });
      this.to(roomName(loungeId)).emit('lounge:event', event);
      sendSuccess(acknowledge, event);
    });

    socket.on('lounge.sync.ping', (payload = {}) => {
      const loungeId = payload && payload.loungeId;
      if (!isSocketInLounge(socket, loungeId) || !Number.isFinite(payload.clientSentAt)) {
        return;
      }
      const serverReceivedAt = Date.now();
      const serverSentAt = Date.now();
      socket.data.sync = {
        lastPingAt: serverSentAt,
        clientSentAt: payload.clientSentAt,
      };
      socket.emit('lounge.sync.pong', createEnvelope('lounge.sync.pong', {
        loungeId: String(loungeId),
        clientSentAt: payload.clientSentAt,
        serverReceivedAt,
        serverSentAt,
      }));
    });

    socket.on('lounge:moderation:mute', requireSocketRole(...MODERATOR_ROLES)(async function muteParticipant(payload = {}, acknowledge) {
      const loungeId = payload && payload.loungeId;
      const targetUserId = payload && payload.userId;
      const muted = payload.muted === undefined ? true : payload.muted;
      if (!isSocketInLounge(this, loungeId)) {
        return sendFailure(this, acknowledge, 'NOT_IN_LOUNGE', 'Join the lounge before moderating');
      }
      if (!mongoose.isValidObjectId(targetUserId) || typeof muted !== 'boolean') {
        return sendFailure(this, acknowledge, 'INVALID_MODERATION_ACTION', 'Provide a valid participant and mute state');
      }
      const target = loungeRooms.snapshot(loungeId).participants
        .find((participant) => participant.userId === String(targetUserId));
      if (!target || target.role === 'host') {
        return sendFailure(this, acknowledge, 'INVALID_MODERATION_TARGET', 'That participant cannot be muted');
      }

      try {
        await DJLounge.updateOne({ _id: loungeId }, muted
          ? { $addToSet: { mutedUsers: targetUserId } }
          : { $pull: { mutedUsers: targetUserId } });
        const currentSnapshot = loungeRooms.setUserMuted(loungeId, targetUserId, muted);
        const event = createEnvelope('lounge.moderation.mute.updated', {
          userId: String(targetUserId),
          muted,
          snapshot: currentSnapshot,
        });
        io.to(roomName(loungeId)).emit('lounge:event', event);
        sendSuccess(acknowledge, event);
      } catch (error) {
        const correlationId = logSocketFailure('moderation_mute', loungeId, error);
        sendFailure(this, acknowledge, 'MUTE_UPDATE_FAILED', 'Unable to update mute status', correlationId);
      }
    }));

    socket.on('lounge:moderation:remove', requireSocketRole(...MODERATOR_ROLES)(async function removeParticipant(payload = {}, acknowledge) {
      const loungeId = payload && payload.loungeId;
      const targetUserId = payload && payload.userId;
      if (!isSocketInLounge(this, loungeId)) {
        return sendFailure(this, acknowledge, 'NOT_IN_LOUNGE', 'Join the lounge before moderating');
      }
      if (!mongoose.isValidObjectId(targetUserId)) {
        return sendFailure(this, acknowledge, 'INVALID_MODERATION_TARGET', 'Provide a valid participant ID');
      }
      const snapshot = loungeRooms.snapshot(loungeId);
      const target = snapshot.participants.find((participant) => participant.userId === String(targetUserId));
      const moderatorRole = this.data.loungeRoles.get(String(loungeId)) || this.data.user.role;
      if (!target || target.role === 'host' || (target.role === 'co_dj' && !HOST_ROLES.includes(moderatorRole))) {
        return sendFailure(this, acknowledge, 'INVALID_MODERATION_TARGET', 'That participant cannot be removed by this moderator');
      }

      try {
        await DJLounge.updateOne({ _id: loungeId }, {
          $pull: {
            participants: targetUserId,
            coDjs: targetUserId,
            mutedUsers: targetUserId,
          },
        });
        const targetSocketIds = loungeRooms.getParticipantSocketIds(loungeId, targetUserId);
        const removed = loungeRooms.removeParticipant(loungeId, targetUserId);
        const removedSnapshot = removed ? removed.snapshot : loungeRooms.snapshot(loungeId);
        const event = createEnvelope('lounge.moderation.removed', {
          loungeId: String(loungeId),
          userId: String(targetUserId),
          message: 'You were removed from this lounge',
        });
        for (const socketId of targetSocketIds) {
          const targetSocket = io.sockets.sockets.get(socketId);
          if (targetSocket) {
            targetSocket.emit('lounge:event', event);
            await targetSocket.leave(roomName(loungeId));
            targetSocket.data.loungeIds.delete(String(loungeId));
            targetSocket.data.loungeRoles.delete(String(loungeId));
          }
        }
        const updatedEvent = createEnvelope('lounge.participants.updated', removedSnapshot);
        io.to(roomName(loungeId)).emit('lounge:event', updatedEvent);
        sendSuccess(acknowledge, updatedEvent);
      } catch (error) {
        const correlationId = logSocketFailure('moderation_remove', loungeId, error);
        sendFailure(this, acknowledge, 'PARTICIPANT_REMOVE_FAILED', 'Unable to remove participant', correlationId);
      }
    }));

    socket.on('lounge:moderation:lock', requireSocketRole(...HOST_ROLES)(async function lockLounge(payload = {}, acknowledge) {
      const loungeId = payload && payload.loungeId;
      const locked = payload.locked;
      if (!isSocketInLounge(this, loungeId)) {
        return sendFailure(this, acknowledge, 'NOT_IN_LOUNGE', 'Join the lounge before changing room access');
      }
      if (typeof locked !== 'boolean') {
        return sendFailure(this, acknowledge, 'INVALID_LOCK_STATE', 'Provide a boolean locked value');
      }

      try {
        await DJLounge.updateOne({ _id: loungeId }, { $set: { isLocked: locked } });
        const currentSnapshot = loungeRooms.setRoomLocked(loungeId, locked);
        const event = createEnvelope('lounge.moderation.lock.updated', {
          locked,
          snapshot: currentSnapshot,
        });
        io.to(roomName(loungeId)).emit('lounge:event', event);
        sendSuccess(acknowledge, event);
      } catch (error) {
        const correlationId = logSocketFailure('moderation_lock', loungeId, error);
        sendFailure(this, acknowledge, 'LOCK_UPDATE_FAILED', 'Unable to update room access', correlationId);
      }
    }));

    socket.on('lounge:moderation:transfer', requireSocketRole(...HOST_ROLES)(async function transferLoungeRole(payload = {}, acknowledge) {
      const loungeId = payload && payload.loungeId;
      const targetUserId = payload && payload.userId;
      const role = payload && payload.role;
      if (!isSocketInLounge(this, loungeId)) {
        return sendFailure(this, acknowledge, 'NOT_IN_LOUNGE', 'Join the lounge before transferring a role');
      }
      if (!mongoose.isValidObjectId(targetUserId) || !['host', 'co_dj'].includes(role)) {
        return sendFailure(this, acknowledge, 'INVALID_ROLE_TRANSFER', 'Choose a valid participant and host or co-DJ role');
      }
      const target = loungeRooms.snapshot(loungeId).participants
        .find((participant) => participant.userId === String(targetUserId) && participant.online);
      if (!target || (target.role === 'host' && role === 'co_dj')) {
        return sendFailure(this, acknowledge, 'INVALID_ROLE_TRANSFER', 'Role transfers require an online participant');
      }

      try {
        const lounge = await DJLounge.findById(loungeId);
        if (!lounge) {
          return sendFailure(this, acknowledge, 'LOUNGE_NOT_FOUND', 'Lounge not found');
        }

        if (role === 'host') {
          const previousHostId = String(lounge.host);
          lounge.host = targetUserId;
          const coDjIds = lounge.coDjs.map(String).filter((id) => id !== String(targetUserId));
          if (previousHostId !== String(targetUserId) && !coDjIds.includes(previousHostId)) {
            coDjIds.push(previousHostId);
          }
          lounge.coDjs = coDjIds;
          await lounge.save();
          const currentSnapshot = loungeRooms.transferHost(loungeId, targetUserId);
          syncSocketRole(io, loungeId, previousHostId, 'co_dj');
          syncSocketRole(io, loungeId, targetUserId, 'host');
          const event = createEnvelope('lounge.moderation.role.updated', {
            userId: String(targetUserId),
            role: 'host',
            snapshot: currentSnapshot,
          });
          io.to(roomName(loungeId)).emit('lounge:event', event);
          return sendSuccess(acknowledge, event);
        }

        if (String(lounge.host) === String(targetUserId)) {
          return sendFailure(this, acknowledge, 'INVALID_ROLE_TRANSFER', 'Transfer host status before changing the current host role');
        }
        lounge.coDjs.addToSet(targetUserId);
        await lounge.save();
        const currentSnapshot = loungeRooms.setParticipantRole(loungeId, targetUserId, 'co_dj');
        syncSocketRole(io, loungeId, targetUserId, 'co_dj');
        const event = createEnvelope('lounge.moderation.role.updated', {
          userId: String(targetUserId),
          role: 'co_dj',
          snapshot: currentSnapshot,
        });
        io.to(roomName(loungeId)).emit('lounge:event', event);
        return sendSuccess(acknowledge, event);
      } catch (error) {
        const correlationId = logSocketFailure('moderation_transfer', loungeId, error);
        return sendFailure(this, acknowledge, 'ROLE_TRANSFER_FAILED', 'Unable to transfer lounge role', correlationId);
      }
    }));

    socket.on('lounge:soundclash:open', requireSocketRole('host', 'co_dj')(async function openSoundclash(payload = {}, acknowledge) {
      const loungeId = payload && payload.loungeId;
      const candidateTrackIds = payload && payload.candidateTrackIds;
      if (!isSocketInLounge(this, loungeId)) {
        return sendFailure(this, acknowledge, 'NOT_IN_LOUNGE', 'Join the lounge before opening a Soundclash');
      }
      if (!loungeRooms.canMutateQueue(loungeId)) {
        return sendFailure(this, acknowledge, 'HOST_OFFLINE', 'Soundclash requires the host to be online');
      }
      if (loungeRooms.isUserMuted(loungeId, this.data.user.id)) {
        return sendFailure(this, acknowledge, 'USER_MUTED', 'Muted participants cannot open a Soundclash');
      }
      if (
        !Array.isArray(candidateTrackIds) ||
        candidateTrackIds.length < soundclashState.MIN_CANDIDATES ||
        candidateTrackIds.length > soundclashState.MAX_CANDIDATES ||
        candidateTrackIds.some((trackId) => !mongoose.isValidObjectId(trackId)) ||
        new Set(candidateTrackIds.map(String)).size !== candidateTrackIds.length
      ) {
        return sendFailure(this, acknowledge, 'INVALID_CANDIDATES', 'Choose 2-4 distinct tracks for the Soundclash');
      }
      const currentSnapshot = loungeRooms.snapshot(loungeId);
      if (candidateTrackIds.map(String).includes(currentSnapshot.currentTrackId)) {
        return sendFailure(this, acknowledge, 'CURRENT_TRACK_CANDIDATE', 'The currently playing track cannot enter a Soundclash');
      }
      const activeBattle = soundclashState.getBattle(loungeId);
      if (activeBattle && activeBattle.status === 'open') {
        return sendFailure(this, acknowledge, 'BATTLE_IN_PROGRESS', 'A Soundclash is already in progress');
      }

      try {
        const foundTracks = await Track.find({ _id: { $in: candidateTrackIds } })
          .select('title artists acoustic')
          .lean();
        const tracksById = new Map(foundTracks.map((track) => [String(track._id), track]));
        if (tracksById.size !== candidateTrackIds.length) {
          return sendFailure(this, acknowledge, 'TRACK_NOT_FOUND', 'Every Soundclash candidate must be an available track');
        }

        const candidates = candidateTrackIds.map((trackId) => {
          const track = tracksById.get(String(trackId));
          return {
            trackId: String(track._id),
            title: track.title,
            artists: track.artists,
            acoustic: track.acoustic,
          };
        });
        const result = soundclashState.openBattle(
          loungeId,
          candidates,
          this.data.user.id,
          Date.now(),
          SOUNDCLASH_DURATION_MS,
        );
        if (!result.ok) {
          return sendFailure(this, acknowledge, result.code, 'Unable to open a Soundclash');
        }

        scheduleSoundclashResolution(io, loungeId, result.battle);
        const event = createEnvelope('lounge.soundclash.open', result.battle);
        io.to(roomName(loungeId)).emit('lounge:event', event);
        sendSuccess(acknowledge, event);
      } catch (error) {
        const correlationId = logSocketFailure('soundclash_open', loungeId, error);
        sendFailure(this, acknowledge, 'SOUNDCLASH_OPEN_FAILED', 'Unable to open a Soundclash', correlationId);
      }
    }));

    socket.on('lounge:soundclash:vote', requireSocketRole(...PARTICIPANT_ROLES)(function voteSoundclash(payload = {}, acknowledge) {
      const loungeId = payload && payload.loungeId;
      const trackId = payload && payload.trackId;
      if (!isSocketInLounge(this, loungeId)) {
        return sendFailure(this, acknowledge, 'NOT_IN_LOUNGE', 'Join the lounge before voting in a Soundclash');
      }
      if (loungeRooms.isUserMuted(loungeId, this.data.user.id)) {
        return sendFailure(this, acknowledge, 'USER_MUTED', 'Muted participants cannot vote');
      }
      const battle = soundclashState.getBattle(loungeId);
      if (battle && battle.status === 'open' && Date.now() >= battle.endsAt) {
        resolveSoundclash(io, loungeId, battle.battleId);
        return sendFailure(this, acknowledge, 'BATTLE_ENDED', 'The Soundclash voting period has ended');
      }

      const result = soundclashState.recordVote(loungeId, this.data.user.id, trackId);
      if (!result.ok) {
        return sendFailure(this, acknowledge, result.code, 'Unable to record this Soundclash vote');
      }

      try {
        writeBuffer.enqueueInteraction({
          user: this.data.user.id,
          lounge: loungeId,
          track: trackId,
          type: 'vote',
        });
        const event = createEnvelope('lounge.soundclash.vote.updated', {
          ...result.battle,
          voterId: this.data.user.id,
        });
        io.to(roomName(loungeId)).emit('lounge:event', event);
        sendSuccess(acknowledge, event);
      } catch (error) {
        const correlationId = logSocketFailure('soundclash_vote', loungeId, error);
        sendFailure(this, acknowledge, 'SOUNDCLASH_VOTE_FAILED', 'Unable to record this Soundclash vote', correlationId);
      }
    }));

    socket.on('disconnect', async () => {
      for (const loungeId of socket.data.loungeIds) {
        const wasLastSocket = !loungeRooms.hasOtherSockets(loungeId, socket.data.user.id, socket.id);
        const wasTyping = wasLastSocket && loungeRooms.isTyping(loungeId, socket.data.user.id);
        if (wasLastSocket) {
          loungeRooms.setTyping(loungeId, socket.data.user.id, false);
        }
        if (wasTyping) {
          io.to(roomName(loungeId)).emit('lounge:event', createEnvelope('lounge.typing', {
            userId: socket.data.user.id,
            displayName: socket.data.user.displayName,
            typing: false,
          }));
        }
        socket.data.loungeRoles.delete(String(loungeId));
        const currentSnapshot = loungeRooms.leaveRoom(loungeId, socket.data.user.id, socket.id);
        if (currentSnapshot && !currentSnapshot.participants.some((participant) => participant.userId === socket.data.user.id)) {
          try {
            await DJLounge.updateOne({ _id: loungeId }, {
              $pull: { participants: socket.data.user.id },
            });
          } catch (error) {
            logSocketFailure('disconnect_participant_persist', loungeId, error);
          }
        }
        broadcastSnapshot(io, loungeId, 'lounge.participants.updated');
      }
    });
  });
}

module.exports = { broadcastSnapshot, registerLoungeGateway, roomName };
