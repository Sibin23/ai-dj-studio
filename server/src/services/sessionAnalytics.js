function normalizeId(value) {
  if (!value) return null;
  return String(value._id || value.id || value);
}

function reconcileQueueEvents(events) {
  const chronological = [...events].sort((left, right) => {
    const timeDifference = new Date(left.occurredAt).getTime() - new Date(right.occurredAt).getTime();
    return timeDifference || String(left._id || '').localeCompare(String(right._id || ''));
  });
  const openStarts = new Map();
  const counts = {
    added: 0,
    removed: 0,
    reordered: 0,
    started: 0,
    completed: 0,
    skipped: 0,
    matchedCompletions: 0,
    matchedSkips: 0,
    orphanTerminations: 0,
  };
  const timeline = [];

  for (const event of chronological) {
    const trackId = normalizeId(event.track);
    if (Object.prototype.hasOwnProperty.call(counts, event.type) &&
        !['matchedCompletions', 'matchedSkips', 'orphanTerminations'].includes(event.type)) {
      counts[event.type] += 1;
    }
    if (event.type === 'started') {
      const starts = openStarts.get(trackId) || [];
      starts.push(event);
      openStarts.set(trackId, starts);
    } else if (event.type === 'completed' || event.type === 'skipped') {
      const starts = openStarts.get(trackId) || [];
      if (starts.length === 0) {
        counts.orphanTerminations += 1;
      } else {
        starts.shift();
        if (event.type === 'completed') counts.matchedCompletions += 1;
        else counts.matchedSkips += 1;
      }
    }
    timeline.push({
      id: normalizeId(event),
      type: event.type,
      trackId,
      trackTitle: event.track && event.track.title || 'Unknown track',
      actorId: normalizeId(event.actor),
      actorName: event.actor && event.actor.displayName || 'Unknown user',
      occurredAt: new Date(event.occurredAt).toISOString(),
      position: event.position ?? null,
    });
  }

  counts.openPlays = [...openStarts.values()].reduce((total, starts) => total + starts.length, 0);
  return { counts, timeline };
}

module.exports = { reconcileQueueEvents };
