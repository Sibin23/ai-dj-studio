const crypto = require('node:crypto');

const DEFAULT_DURATION_MS = 30_000;
const MIN_CANDIDATES = 2;
const MAX_CANDIDATES = 4;
const battles = new Map();

function battleSnapshot(battle, userId) {
  if (!battle) {
    return null;
  }
  const voteCounts = new Map(battle.candidates.map((candidate) => [candidate.trackId, 0]));
  for (const trackId of battle.votes.values()) {
    voteCounts.set(trackId, voteCounts.get(trackId) + 1);
  }
  return {
    loungeId: battle.loungeId,
    battleId: battle.battleId,
    status: battle.status,
    durationMs: battle.durationMs,
    openedAt: battle.openedAt,
    endsAt: battle.endsAt,
    startedBy: battle.startedBy,
    candidates: battle.candidates.map((candidate) => ({
      ...candidate,
      votes: voteCounts.get(candidate.trackId),
    })),
    totalVotes: battle.votes.size,
    myVote: userId ? battle.votes.get(String(userId)) || null : null,
    winnerTrackId: battle.winnerTrackId,
    resolvedAt: battle.resolvedAt,
    queueSplicePending: battle.queueSplicePending,
  };
}

function openBattle(loungeId, candidates, startedBy, now = Date.now(), durationMs = DEFAULT_DURATION_MS) {
  if (!Array.isArray(candidates) || candidates.length < MIN_CANDIDATES || candidates.length > MAX_CANDIDATES) {
    return { ok: false, code: 'INVALID_CANDIDATES' };
  }
  if (!Number.isFinite(now) || !Number.isInteger(durationMs) || durationMs < 1) {
    return { ok: false, code: 'INVALID_BATTLE_DURATION' };
  }

  const normalizedCandidates = candidates.map((candidate) => ({
    ...candidate,
    trackId: String(candidate.trackId),
    artists: Array.isArray(candidate.artists) ? [...candidate.artists] : [],
  }));
  const candidateIds = normalizedCandidates.map((candidate) => candidate.trackId);
  if (new Set(candidateIds).size !== candidateIds.length || candidateIds.some((id) => !id || id === 'undefined')) {
    return { ok: false, code: 'INVALID_CANDIDATES' };
  }

  const key = String(loungeId);
  const existing = battles.get(key);
  if (existing && existing.status === 'open') {
    return { ok: false, code: 'BATTLE_IN_PROGRESS' };
  }

  const battle = {
    loungeId: key,
    battleId: crypto.randomUUID(),
    status: 'open',
    durationMs,
    openedAt: now,
    endsAt: now + durationMs,
    startedBy: String(startedBy),
    candidates: normalizedCandidates,
    votes: new Map(),
    winnerTrackId: null,
    resolvedAt: null,
    queueSplicePending: false,
  };
  battles.set(key, battle);
  return { ok: true, battle: battleSnapshot(battle) };
}

function recordVote(loungeId, userId, trackId, now = Date.now()) {
  const battle = battles.get(String(loungeId));
  if (!battle || battle.status !== 'open') {
    return { ok: false, code: 'NO_ACTIVE_BATTLE', battle: battleSnapshot(battle, userId) };
  }
  if (now >= battle.endsAt) {
    return { ok: false, code: 'BATTLE_ENDED', battle: battleSnapshot(battle, userId) };
  }
  const normalizedTrackId = String(trackId);
  if (!battle.candidates.some((candidate) => candidate.trackId === normalizedTrackId)) {
    return { ok: false, code: 'INVALID_CANDIDATE', battle: battleSnapshot(battle, userId) };
  }
  const normalizedUserId = String(userId);
  if (battle.votes.has(normalizedUserId)) {
    return { ok: false, code: 'ALREADY_VOTED', battle: battleSnapshot(battle, userId) };
  }

  battle.votes.set(normalizedUserId, normalizedTrackId);
  return { ok: true, battle: battleSnapshot(battle, userId) };
}

function resolveBattle(loungeId, now = Date.now()) {
  const battle = battles.get(String(loungeId));
  if (!battle || battle.status !== 'open' || now < battle.endsAt) {
    return null;
  }
  const counts = battleSnapshot(battle).candidates;
  const winner = counts.reduce((best, candidate) =>
    candidate.votes > best.votes ? candidate : best);
  battle.status = 'resolved';
  battle.winnerTrackId = winner.trackId;
  battle.resolvedAt = now;
  return battleSnapshot(battle);
}

function setQueueSplicePending(loungeId, pending) {
  const battle = battles.get(String(loungeId));
  if (!battle || battle.status !== 'resolved') {
    return null;
  }
  battle.queueSplicePending = Boolean(pending);
  return battleSnapshot(battle);
}

function getBattle(loungeId, userId) {
  return battleSnapshot(battles.get(String(loungeId)), userId);
}

function clear(loungeId) {
  if (loungeId === undefined) {
    battles.clear();
  } else {
    battles.delete(String(loungeId));
  }
}

module.exports = {
  DEFAULT_DURATION_MS,
  MAX_CANDIDATES,
  MIN_CANDIDATES,
  clear,
  getBattle,
  openBattle,
  recordVote,
  resolveBattle,
  setQueueSplicePending,
};
