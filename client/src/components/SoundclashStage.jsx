import React, { useEffect, useState } from 'react';

function labelFor(track) {
  return `${track.title} · ${(track.artists || []).join(', ')}`;
}

export default function SoundclashStage({
  battle,
  canStart,
  currentTrackId,
  isMuted,
  onOpen,
  onVote,
  queueFrozen,
  tracks,
}) {
  const [selectedTrackIds, setSelectedTrackIds] = useState([]);
  const [now, setNow] = useState(Date.now());
  const isOpen = battle?.status === 'open';
  const secondsRemaining = isOpen ? Math.max(0, Math.ceil((battle.endsAt - now) / 1000)) : 0;

  useEffect(() => {
    if (!isOpen) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) setSelectedTrackIds([]);
  }, [battle?.battleId, isOpen]);

  function toggleCandidate(trackId) {
    setSelectedTrackIds((selected) => selected.includes(trackId)
      ? selected.filter((id) => id !== trackId)
      : selected.length < 4 ? [...selected, trackId] : selected);
  }

  function openSelectedBattle() {
    onOpen(selectedTrackIds);
  }

  return (
    <section className="panel soundclash-panel">
      <div className="panel-heading">
        <div><p className="eyebrow">LIVE VOTE · 30 SECONDS</p><h2>Soundclash</h2></div>
        {isOpen && <span className="soundclash-timer" aria-live="polite">{secondsRemaining}s</span>}
      </div>
      {isOpen ? (
        <>
          <p className="muted soundclash-summary">{battle.totalVotes} vote{battle.totalVotes === 1 ? '' : 's'} cast · one vote per listener</p>
          <ol className="soundclash-candidates">
            {battle.candidates.map((candidate) => (
              <li key={candidate.trackId}>
                <span><strong>{candidate.title}</strong><small>{(candidate.artists || []).join(', ')} · {candidate.votes} vote{candidate.votes === 1 ? '' : 's'}</small></span>
                <button
                  className={`button ${battle.myVote === candidate.trackId ? 'button-primary' : 'button-outline'}`}
                  disabled={!battle.myVote && (!secondsRemaining || isMuted)}
                  onClick={() => onVote(candidate.trackId)}
                  type="button"
                >{battle.myVote === candidate.trackId ? 'Your vote' : 'Vote'}</button>
              </li>
            ))}
          </ol>
          {battle.myVote && <p className="muted soundclash-summary">Your vote is locked in.</p>}
        </>
      ) : battle?.status === 'resolved' ? (
        <div className="soundclash-result" aria-live="polite">
          <strong>Winner: {battle.candidates.find((candidate) => candidate.trackId === battle.winnerTrackId)?.title || 'Track selected'}</strong>
          <small>{battle.queueSplicePending ? 'Queue update is waiting for the host to reconnect.' : 'The winner is at the front of the queue.'}</small>
        </div>
      ) : (
        <>
          <p className="muted soundclash-summary">Choose 2–4 tracks for the room to vote on.</p>
          {tracks.map((track) => (
            <label className="soundclash-option" key={track._id}>
              <input
                checked={selectedTrackIds.includes(track._id)}
                disabled={track._id === currentTrackId || (!selectedTrackIds.includes(track._id) && selectedTrackIds.length >= 4)}
                onChange={() => toggleCandidate(track._id)}
                type="checkbox"
              />
              <span>{labelFor(track)}</span>
            </label>
          ))}
          <button
            className="button button-outline soundclash-open"
            disabled={!canStart || isMuted || queueFrozen || selectedTrackIds.length < 2}
            onClick={openSelectedBattle}
            type="button"
          >Open Soundclash</button>
        </>
      )}
    </section>
  );
}
