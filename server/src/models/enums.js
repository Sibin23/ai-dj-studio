const camelotCodes = Array.from({ length: 12 }, (_, index) => {
  const number = index + 1;
  return [`${number}A`, `${number}B`];
}).flat();

module.exports = Object.freeze({
  camelotCodes,
  roles: ['listener', 'co_dj', 'host', 'admin'],
  loungeStatuses: ['waiting', 'live', 'paused', 'ended'],
  queueEventTypes: ['added', 'removed', 'reordered', 'started', 'completed', 'skipped'],
  loungeTimelineTypes: [
    'created',
    'started',
    'paused',
    'resumed',
    'ended',
    'track_added',
    'track_removed',
    'track_reordered',
    'track_started',
    'track_completed',
    'track_skipped',
  ],
  interactionTypes: [
    'request',
    'play',
    'completion',
    'like',
    'co_listen',
    'dislike',
    'skip',
    'vote',
  ],
});
