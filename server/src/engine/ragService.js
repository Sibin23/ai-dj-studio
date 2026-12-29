const MAX_EXCERPT_LENGTH = 280;
const MAX_SOURCE_EVENTS = 5;
const METADATA_TEXT_FIELDS = new Set([
  'answer',
  'cue',
  'description',
  'message',
  'note',
  'outroCue',
  'question',
  'reason',
  'summary',
  'transitionNote',
]);
const STOP_WORDS = new Set([
  'about', 'after', 'and', 'are', 'can', 'could', 'did', 'does', 'for', 'from',
  'have', 'how', 'into', 'is', 'it', 'its', 'me', 'my', 'of', 'on', 'our',
  'please', 'tell', 'that', 'the', 'their', 'them', 'there', 'this', 'to',
  'was', 'what', 'when', 'where', 'which', 'who', 'why', 'with', 'would', 'you',
]);

function normalizeId(value) {
  if (!value) {
    return null;
  }
  if (typeof value === 'object') {
    if (typeof value.toHexString === 'function') {
      return value.toHexString();
    }
    const nestedId = value._id || value.id;
    return nestedId && nestedId !== value ? normalizeId(nestedId) : null;
  }
  return String(value);
}

function trackDetails(track) {
  if (!track || typeof track !== 'object') {
    return null;
  }
  return {
    id: normalizeId(track._id || track.id),
    title: typeof track.title === 'string' ? track.title.trim() : '',
    artists: Array.isArray(track.artists) ? track.artists.filter((artist) => typeof artist === 'string') : [],
    acoustic: track.acoustic || null,
  };
}

function metadataText(metadata) {
  if (typeof metadata === 'string') {
    return metadata.trim().slice(0, MAX_EXCERPT_LENGTH);
  }
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return '';
  }

  const values = [];
  for (const [key, value] of Object.entries(metadata)) {
    if (!METADATA_TEXT_FIELDS.has(key) || typeof value !== 'string') {
      continue;
    }
    const text = value.trim();
    if (text) {
      values.push(text);
    }
  }
  return values.join(' ').slice(0, MAX_EXCERPT_LENGTH);
}

function eventTrackId(event) {
  return normalizeId(event.track);
}

function trackLabel(track) {
  if (!track || !track.title) {
    return '';
  }
  return track.artists.length > 0
    ? `${track.title} by ${track.artists.join(', ')}`
    : track.title;
}

function eventExcerpt(event) {
  const note = metadataText(event.metadata);
  if (note) {
    return note;
  }
  const label = trackLabel(trackDetails(event.track));
  if (label) {
    return `${event.type.replaceAll('_', ' ')}: ${label}`.slice(0, MAX_EXCERPT_LENGTH);
  }
  return `Timeline event: ${String(event.type || 'unknown').replaceAll('_', ' ')}`;
}

function buildSourceEvent(event, timelineIndex, loungeId) {
  const track = trackDetails(event.track);
  const occurredAt = event.occurredAt ? new Date(event.occurredAt) : null;
  return {
    sourceId: normalizeId(event._id) || `${loungeId}:timeline:${timelineIndex}`,
    loungeId: String(loungeId),
    timelineIndex,
    type: event.type,
    occurredAt: occurredAt && Number.isFinite(occurredAt.getTime()) ? occurredAt.toISOString() : null,
    trackId: track ? track.id : eventTrackId(event),
    track: track && track.title ? { title: track.title, artists: track.artists } : null,
    excerpt: eventExcerpt(event),
  };
}

function tokenize(value) {
  return String(value || '')
    .toLowerCase()
    .match(/[a-z0-9]+/g)
    ?.filter((word) => word.length > 2 && !STOP_WORDS.has(word)) || [];
}

function searchableEventText(event) {
  const track = trackDetails(event.track);
  return [
    event.type,
    metadataText(event.metadata),
    track && track.title,
    track && track.artists.join(' '),
  ].filter(Boolean).join(' ').toLowerCase();
}

function findRelevantEvents(question, timeline, loungeId) {
  const terms = [...new Set(tokenize(question))];
  if (terms.length === 0 || !Array.isArray(timeline)) {
    return [];
  }

  return timeline
    .map((event, timelineIndex) => {
      const text = searchableEventText(event);
      const score = terms.reduce((total, term) => total + (text.includes(term) ? 1 : 0), 0);
      return { event, timelineIndex, score };
    })
    .filter(({ score }) => score > 0)
    .sort((left, right) => {
      if (left.score !== right.score) {
        return right.score - left.score;
      }
      const leftTime = new Date(left.event.occurredAt || 0).getTime();
      const rightTime = new Date(right.event.occurredAt || 0).getTime();
      return rightTime - leftTime || left.timelineIndex - right.timelineIndex;
    })
    .slice(0, MAX_SOURCE_EVENTS)
    .map(({ event, timelineIndex }) => ({
      event,
      source: buildSourceEvent(event, timelineIndex, loungeId),
    }));
}

function answerListenerQuestion(question, timeline = [], loungeId) {
  const relevantEvents = findRelevantEvents(question, timeline, loungeId);
  if (relevantEvents.length === 0) {
    return {
      answer: "I couldn't find a matching lounge timeline entry, so I don't want to guess. Try asking about a track or event that's been recorded in the lounge.",
      sourceEvents: [],
      hedged: true,
    };
  }

  const statements = relevantEvents.map(({ event }) => {
    const note = metadataText(event.metadata);
    if (note) {
      return note;
    }
    const label = trackLabel(trackDetails(event.track));
    if (label) {
      return `The timeline records ${event.type.replaceAll('_', ' ')} for ${label}.`;
    }
    return `The timeline records a ${event.type.replaceAll('_', ' ')} event.`;
  });
  return {
    answer: `Based on the lounge timeline: ${statements.join(' ')}`,
    sourceEvents: relevantEvents.map(({ source }) => source),
    hedged: relevantEvents.every(({ event }) => !metadataText(event.metadata)),
  };
}

function findTransitionEvents(timeline, trackIds, loungeId) {
  const wantedIds = new Set(trackIds.map(normalizeId).filter(Boolean));
  if (!Array.isArray(timeline) || wantedIds.size === 0) {
    return [];
  }
  return timeline
    .map((event, timelineIndex) => ({ event, timelineIndex }))
    .filter(({ event }) => wantedIds.has(eventTrackId(event)))
    .slice(-MAX_SOURCE_EVENTS)
    .map(({ event, timelineIndex }) => ({
      event,
      source: buildSourceEvent(event, timelineIndex, loungeId),
    }));
}

function getRecordedOutroCue(event) {
  const metadata = event.metadata;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return '';
  }
  for (const key of ['outroCue', 'transitionNote', 'cue']) {
    if (typeof metadata[key] === 'string' && metadata[key].trim()) {
      return metadata[key].trim().slice(0, MAX_EXCERPT_LENGTH);
    }
  }
  return '';
}

function generateTransitionScript(currentTrack, nextTrack, timeline = [], loungeId) {
  const relatedEvents = findTransitionEvents(
    timeline,
    [currentTrack && currentTrack._id, nextTrack && nextTrack._id],
    loungeId,
  );
  const currentLabel = trackLabel(trackDetails(currentTrack));
  const nextLabel = trackLabel(trackDetails(nextTrack));
  const cueEvent = relatedEvents.find(({ event }) =>
    eventTrackId(event) === normalizeId(currentTrack && currentTrack._id) && getRecordedOutroCue(event));
  const cue = cueEvent && getRecordedOutroCue(cueEvent.event);
  const currentAcoustic = currentTrack && currentTrack.acoustic;
  const nextAcoustic = nextTrack && nextTrack.acoustic;
  const hasValidAcousticMetadata = currentAcoustic && nextAcoustic &&
    Number.isFinite(currentAcoustic.bpm) && currentAcoustic.bpm > 0 &&
    Number.isFinite(nextAcoustic.bpm) && nextAcoustic.bpm > 0 &&
    typeof currentAcoustic.camelot === 'string' &&
    typeof nextAcoustic.camelot === 'string';
  let text;
  let hedged = false;

  if (!nextTrack) {
    text = "I don't have a BPM- and Camelot-compatible next track to recommend yet, so keep the current track playing.";
    hedged = true;
  } else if (!currentLabel || !nextLabel || !hasValidAcousticMetadata) {
    text = "I don't have enough track metadata to write a confident outro transition. Keep the handoff flexible until the track details are available.";
    hedged = true;
  } else {
    const tempoDescription = currentAcoustic.bpm === nextAcoustic.bpm
      ? `${nextAcoustic.bpm} BPM`
      : `${currentAcoustic.bpm} to ${nextAcoustic.bpm} BPM`;
    const cueText = cue ? ` Use the recorded outro cue: "${cue}".` : '';
    const missingCueText = cue ? '' : ' No recorded outro cue was found, so keep the handoff flexible.';
    text = `As ${currentLabel} winds down, bring in ${nextLabel}. The handoff moves from ${tempoDescription} and ${currentAcoustic.camelot} to ${nextAcoustic.camelot}.${cueText}${missingCueText}`;
    hedged = !cue;
  }

  return {
    text,
    sourceEvents: relatedEvents.map(({ source }) => source),
    hedged,
  };
}

module.exports = {
  answerListenerQuestion,
  generateTransitionScript,
};
