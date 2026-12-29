const QUEUE_POSITION_STEP = 1024;
const rooms = new Map();

function participantId(participant) {
  return String(participant.userId || participant.id || participant._id);
}

function createRoom(lounge, host) {
  const loungeId = String(lounge._id || lounge.id);
  const room = {
    loungeId,
    name: lounge.name,
    inviteCode: lounge.inviteCode,
    status: lounge.status || 'waiting',
    isLocked: Boolean(lounge.isLocked),
    hostUserId: host ? participantId(host) : String(lounge.host || ''),
    hostOnline: false,
    queueFrozen: true,
    currentTrackId: null,
    queue: [],
    queuePositions: new Map(),
    queueVotes: new Map(),
    trackLikes: new Map(),
    currentTrackCompleted: false,
    nextQueuePosition: QUEUE_POSITION_STEP,
    participants: [],
    mutedUserIds: new Set((lounge.mutedUsers || []).map(String)),
    typingUserIds: new Set(),
  };

  if (host && (host.userId || host.id || host._id)) {
    addParticipant(room, host);
  }
  rooms.set(loungeId, room);
  return snapshot(loungeId);
}

function ensureRoom(lounge, host) {
  const loungeId = String(lounge._id || lounge.id);
  if (!rooms.has(loungeId)) {
    return createRoom(lounge, host);
  }
  return snapshot(loungeId);
}

function addParticipant(room, participant, socketId) {
  const userId = participantId(participant);
  let existing = room.participants.find((entry) => entry.userId === userId);
  if (!existing) {
    existing = {
      userId,
      displayName: participant.displayName || 'Listener',
      role: participant.role || 'listener',
      socketIds: [],
    };
    room.participants.push(existing);
  } else {
    existing.displayName = participant.displayName || existing.displayName;
    existing.role = participant.role || existing.role;
  }
  if (socketId && !existing.socketIds.includes(socketId)) {
    existing.socketIds.push(socketId);
  }

  if (existing.role === 'host' && existing.socketIds.length > 0) {
    room.hostOnline = true;
    room.queueFrozen = false;
  }
}

function joinRoom(loungeId, participant, socketId) {
  const room = rooms.get(String(loungeId));
  if (!room) {
    return null;
  }
  addParticipant(room, participant, socketId);
  return snapshot(loungeId);
}

function leaveRoom(loungeId, userId, socketId) {
  const room = rooms.get(String(loungeId));
  if (!room) {
    return null;
  }
  const participant = room.participants.find((entry) => entry.userId === String(userId));
  if (participant) {
    participant.socketIds = participant.socketIds.filter((id) => id !== socketId);
    if (participant.socketIds.length === 0) {
      if (participant.role === 'host') {
        room.hostOnline = false;
        room.queueFrozen = true;
      }
      room.participants = room.participants.filter((entry) => entry !== participant);
      room.typingUserIds.delete(participant.userId);
    }
  }
  return snapshot(loungeId);
}

function sortQueue(room) {
  room.queue.sort((left, right) => {
    const voteDifference = room.queueVotes.get(right).size - room.queueVotes.get(left).size;
    if (voteDifference !== 0) {
      return voteDifference;
    }
    const positionDifference = room.queuePositions.get(left) - room.queuePositions.get(right);
    if (positionDifference !== 0) {
      return positionDifference;
    }
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

function enqueueTrack(loungeId, trackId) {
  const room = rooms.get(String(loungeId));
  if (!room || room.queueFrozen) {
    return null;
  }
  const normalizedTrackId = String(trackId);
  if (room.queue.includes(normalizedTrackId)) {
    return null;
  }

  room.queue.push(normalizedTrackId);
  room.queuePositions.set(normalizedTrackId, room.nextQueuePosition);
  room.queueVotes.set(normalizedTrackId, new Set());
  room.nextQueuePosition += QUEUE_POSITION_STEP;
  return snapshot(loungeId);
}

function getNextQueuePosition(loungeId) {
  const room = rooms.get(String(loungeId));
  return room && !room.queueFrozen ? room.nextQueuePosition : null;
}

function voteForTrack(loungeId, trackId, userId) {
  const room = rooms.get(String(loungeId));
  const normalizedTrackId = String(trackId);
  const normalizedUserId = String(userId);
  if (
    !room ||
    room.queueFrozen ||
    !room.queue.includes(normalizedTrackId) ||
    room.mutedUserIds.has(normalizedUserId)
  ) {
    return { changed: false, snapshot: room ? snapshot(loungeId) : null };
  }

  const voters = room.queueVotes.get(normalizedTrackId);
  if (voters.has(normalizedUserId)) {
    return { changed: false, snapshot: snapshot(loungeId) };
  }

  voters.add(normalizedUserId);
  sortQueue(room);
  return { changed: true, snapshot: snapshot(loungeId) };
}

function canVoteForTrack(loungeId, trackId, userId) {
  const room = rooms.get(String(loungeId));
  const normalizedTrackId = String(trackId);
  if (
    !room ||
    room.queueFrozen ||
    !room.queue.includes(normalizedTrackId) ||
    room.mutedUserIds.has(String(userId))
  ) {
    return false;
  }
  return !room.queueVotes.get(normalizedTrackId).has(String(userId));
}

function canMutateQueue(loungeId) {
  const room = rooms.get(String(loungeId));
  return Boolean(room && !room.queueFrozen);
}

function canLikeCurrentTrack(loungeId, userId, trackId) {
  const room = rooms.get(String(loungeId));
  if (!room || !room.currentTrackId || room.currentTrackId !== String(trackId)) {
    return false;
  }
  const likers = room.trackLikes.get(room.currentTrackId);
  return !likers || !likers.has(String(userId));
}

function likeCurrentTrack(loungeId, userId, trackId) {
  const room = rooms.get(String(loungeId));
  if (!room || !room.currentTrackId || room.currentTrackId !== String(trackId)) {
    return null;
  }
  let likers = room.trackLikes.get(room.currentTrackId);
  if (!likers) {
    likers = new Set();
    room.trackLikes.set(room.currentTrackId, likers);
  }
  const changed = !likers.has(String(userId));
  likers.add(String(userId));
  return {
    changed,
    likes: likers.size,
    snapshot: snapshot(loungeId),
  };
}

function markCurrentTrackCompleted(loungeId) {
  const room = rooms.get(String(loungeId));
  if (!room || !room.currentTrackId || room.currentTrackCompleted) {
    return null;
  }
  room.currentTrackCompleted = true;
  return snapshot(loungeId);
}

function playNext(loungeId) {
  const room = rooms.get(String(loungeId));
  if (!room || room.queueFrozen || room.queue.length === 0) {
    return null;
  }
  room.currentTrackId = room.queue.shift();
  room.currentTrackCompleted = false;
  room.trackLikes.clear();
  room.queuePositions.delete(room.currentTrackId);
  room.queueVotes.delete(room.currentTrackId);
  return snapshot(loungeId);
}

function spliceQueue(loungeId, winnerTrackId, candidateTrackIds) {
  const room = rooms.get(String(loungeId));
  if (!room || room.queueFrozen || !Array.isArray(candidateTrackIds)) {
    return null;
  }
  const winnerId = String(winnerTrackId);
  const candidates = new Set(candidateTrackIds.map(String));
  if (!candidates.has(winnerId)) {
    return null;
  }

  const remaining = room.queue.filter((trackId) => !candidates.has(trackId));
  for (const candidateId of candidates) {
    room.queuePositions.delete(candidateId);
    room.queueVotes.delete(candidateId);
  }
  if (room.currentTrackId === winnerId) {
    room.queue = remaining;
    return snapshot(loungeId);
  }

  const firstPosition = remaining.length > 0
    ? Math.min(...remaining.map((trackId) => room.queuePositions.get(trackId)))
    : 0;
  room.queue = [winnerId, ...remaining];
  room.queuePositions.set(winnerId, firstPosition - QUEUE_POSITION_STEP);
  room.queueVotes.set(winnerId, new Set());
  return snapshot(loungeId);
}

function setRoomLocked(loungeId, isLocked) {
  const room = rooms.get(String(loungeId));
  if (!room) {
    return null;
  }
  room.isLocked = Boolean(isLocked);
  return snapshot(loungeId);
}

function setUserMuted(loungeId, userId, isMuted) {
  const room = rooms.get(String(loungeId));
  if (!room) {
    return null;
  }
  if (isMuted) {
    room.mutedUserIds.add(String(userId));
    room.typingUserIds.delete(String(userId));
  } else {
    room.mutedUserIds.delete(String(userId));
  }
  return snapshot(loungeId);
}

function isUserMuted(loungeId, userId) {
  const room = rooms.get(String(loungeId));
  return Boolean(room && room.mutedUserIds.has(String(userId)));
}

function setTyping(loungeId, userId, isTyping) {
  const room = rooms.get(String(loungeId));
  if (!room) {
    return false;
  }
  if (isTyping) {
    room.typingUserIds.add(String(userId));
  } else {
    room.typingUserIds.delete(String(userId));
  }
  return true;
}

function isTyping(loungeId, userId) {
  const room = rooms.get(String(loungeId));
  return Boolean(room && room.typingUserIds.has(String(userId)));
}

function hasOtherSockets(loungeId, userId, socketId) {
  const room = rooms.get(String(loungeId));
  const participant = room && room.participants.find((entry) => entry.userId === String(userId));
  return Boolean(participant && participant.socketIds.some((id) => id !== socketId));
}

function removeParticipant(loungeId, userId) {
  const room = rooms.get(String(loungeId));
  if (!room) {
    return null;
  }
  const normalizedUserId = String(userId);
  const participant = room.participants.find((entry) => entry.userId === normalizedUserId);
  if (!participant || participant.role === 'host') {
    return null;
  }

  room.participants = room.participants.filter((entry) => entry !== participant);
  room.mutedUserIds.delete(normalizedUserId);
  room.typingUserIds.delete(normalizedUserId);
  for (const voters of room.queueVotes.values()) {
    voters.delete(normalizedUserId);
  }
  sortQueue(room);
  return { socketIds: [...participant.socketIds], snapshot: snapshot(loungeId) };
}

function setParticipantRole(loungeId, userId, role) {
  const room = rooms.get(String(loungeId));
  if (!room) {
    return null;
  }
  const participant = room.participants.find((entry) => entry.userId === String(userId));
  if (!participant || participant.role === 'host') {
    return null;
  }
  participant.role = role;
  return snapshot(loungeId);
}

function getParticipantSocketIds(loungeId, userId) {
  const room = rooms.get(String(loungeId));
  const participant = room && room.participants.find((entry) => entry.userId === String(userId));
  return participant ? [...participant.socketIds] : [];
}

function transferHost(loungeId, newHostId) {
  const room = rooms.get(String(loungeId));
  if (!room) {
    return null;
  }
  const nextHost = room.participants.find((entry) => entry.userId === String(newHostId));
  const previousHost = room.participants.find((entry) => entry.role === 'host');
  if (previousHost) {
    previousHost.role = 'co_dj';
  }
  room.hostUserId = String(newHostId);
  if (nextHost) {
    nextHost.role = 'host';
  }
  room.hostOnline = Boolean(nextHost && nextHost.socketIds.length > 0);
  room.queueFrozen = !room.hostOnline;
  return snapshot(loungeId);
}

function snapshot(loungeId) {
  const room = rooms.get(String(loungeId));
  if (!room) {
    return null;
  }
  const participants = room.participants.map(({ userId, displayName, role, socketIds }) => ({
    userId,
    displayName,
    role,
    online: socketIds.length > 0,
  }));
  return {
    loungeId: room.loungeId,
    name: room.name,
    inviteCode: room.inviteCode,
    status: room.status,
    isLocked: room.isLocked,
    hostOnline: room.hostOnline,
    queueFrozen: room.queueFrozen,
    presenceCount: participants.filter((participant) => participant.online).length,
    currentTrackId: room.currentTrackId,
    currentTrackCompleted: room.currentTrackCompleted,
    currentTrackLikes: room.currentTrackId
      ? (room.trackLikes.get(room.currentTrackId) || new Set()).size
      : 0,
    queue: [...room.queue],
    queueVotes: room.queue.map((trackId) => ({
      trackId,
      votes: room.queueVotes.get(trackId).size,
    })),
    mutedUserIds: [...room.mutedUserIds].sort(),
    participants,
    typingUserIds: [...room.typingUserIds].sort(),
  };
}

function hasRoom(loungeId) {
  return rooms.has(String(loungeId));
}

function clearRooms() {
  rooms.clear();
}

module.exports = {
  canMutateQueue,
  canLikeCurrentTrack,
  canVoteForTrack,
  clearRooms,
  createRoom,
  enqueueTrack,
  ensureRoom,
  hasRoom,
  getParticipantSocketIds,
  getNextQueuePosition,
  hasOtherSockets,
  isTyping,
  isUserMuted,
  joinRoom,
  leaveRoom,
  likeCurrentTrack,
  markCurrentTrackCompleted,
  playNext,
  removeParticipant,
  setParticipantRole,
  setRoomLocked,
  setTyping,
  setUserMuted,
  spliceQueue,
  snapshot,
  transferHost,
  voteForTrack,
};
