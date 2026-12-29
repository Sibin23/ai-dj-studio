import React, { useEffect, useMemo, useRef, useState } from 'react';
import api, { logout } from '../api/client';
import { connectToLounge } from '../api/loungeSocket';
import BanterFeed from './BanterFeed';
import SentimentGauge from './SentimentGauge';
import SoundclashStage from './SoundclashStage';

function trackLabel(track) {
  return track ? `${track.title} · ${track.artists.join(', ')}` : 'Nothing playing yet';
}

export default function LoungeConsole({ user, onLogout, onNavigateDashboard, onOpenAnalytics }) {
  const [lounge, setLounge] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [tracks, setTracks] = useState([]);
  const [name, setName] = useState(`${user.displayName}'s lounge`);
  const [inviteCode, setInviteCode] = useState('');
  const [status, setStatus] = useState('disconnected');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [chatDraft, setChatDraft] = useState('');
  const [chatMessages, setChatMessages] = useState([]);
  const [likedTrackId, setLikedTrackId] = useState(null);
  const [sentiment, setSentiment] = useState(null);
  const [soundclash, setSoundclash] = useState(null);
  const [typingUserIds, setTypingUserIds] = useState([]);
  const [syncMetrics, setSyncMetrics] = useState(null);
  const [aiAnnouncement, setAiAnnouncement] = useState('');
  const [segueRecommendations, setSegueRecommendations] = useState([]);
  const [segueSourceEvents, setSegueSourceEvents] = useState([]);
  const [segueLatencyMs, setSegueLatencyMs] = useState(null);
  const [segueP95Ms, setSegueP95Ms] = useState(null);
  const [question, setQuestion] = useState('');
  const [questionAnswer, setQuestionAnswer] = useState(null);
  const socketRef = useRef(null);
  const typingTimerRef = useRef(null);

  const tracksById = useMemo(() => new Map(tracks.map((track) => [track._id, track])), [tracks]);
  const currentTrack = snapshot?.currentTrackId ? tracksById.get(snapshot.currentTrackId) : null;

  useEffect(() => {
    setLikedTrackId(null);
  }, [snapshot?.currentTrackId]);

  useEffect(() => {
    let active = true;
    api.get('/api/v1/tracks')
      .then(({ data }) => {
        if (active) setTracks(data.tracks);
      })
      .catch((requestError) => {
        if (active) setError(requestError.response?.data?.error || 'Could not load sample tracks.');
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    setAiAnnouncement('');
    setSegueRecommendations([]);
    setSegueSourceEvents([]);
    setSegueLatencyMs(null);
    setSegueP95Ms(null);
    setQuestionAnswer(null);
    setChatMessages([]);
    setTypingUserIds([]);
    setSentiment(null);
    setSoundclash(null);
  }, [lounge?.id]);

  useEffect(() => {
    if (!lounge) return undefined;
    const socket = connectToLounge(lounge.id, {
      onStatus: setStatus,
      onError: setError,
      onSync: setSyncMetrics,
      onEvent: (event) => {
        if (event?.type === 'error') {
          setError(event.payload?.message || 'A lounge action failed.');
        } else if (event?.type === 'lounge.sentiment.score') {
          setSentiment(event.payload);
        } else if (event?.type === 'lounge.soundclash.open') {
          setSoundclash({ ...event.payload, myVote: null });
        } else if (event?.type === 'lounge.soundclash.vote.updated') {
          setSoundclash((current) => ({
            ...event.payload,
            myVote: event.payload.voterId === user.id
              ? event.payload.myVote
              : current?.myVote || null,
          }));
        } else if (event?.type === 'lounge.soundclash.resolved') {
          setSoundclash((current) => ({
            ...event.payload,
            myVote: current?.myVote || event.payload.myVote || null,
          }));
          if (event.payload.queueSnapshot) setSnapshot(event.payload.queueSnapshot);
        } else if (event?.type === 'lounge.track.liked') {
          setSnapshot(event.payload.snapshot);
          if (event.payload.userId === user.id) setLikedTrackId(event.payload.trackId);
        } else if (event?.type === 'lounge.chat.created') {
          setChatMessages((messages) => [...messages.slice(-49), event.payload]);
        } else if (event?.type === 'lounge.typing') {
          setTypingUserIds((userIds) => event.payload.typing
            ? [...new Set([...userIds, event.payload.userId])]
            : userIds.filter((userId) => userId !== event.payload.userId));
        } else if (event?.type === 'lounge.moderation.removed' && event.payload?.userId === user.id) {
          setError(event.payload.message || 'You were removed from this lounge.');
          setLounge(null);
          setSnapshot(null);
        } else if (event?.type === 'lounge.ai.dj_announcement' && event.payload?.loungeId === lounge.id) {
          setAiAnnouncement(event.payload.message || '');
          setSegueSourceEvents(event.payload.sourceEvents || []);
          setSegueLatencyMs(event.payload.generationLatencyMs);
          setSegueP95Ms(event.payload.generationLatencyP95Ms);
        } else if (event?.type === 'lounge.queue.update' && event.payload?.loungeId === lounge.id) {
          setSnapshot(event.payload);
          setSegueRecommendations(event.payload.recommendations || []);
          setSegueSourceEvents(event.payload.sourceEvents || []);
          setSegueLatencyMs(event.payload.generationLatencyMs);
          setSegueP95Ms(event.payload.generationLatencyP95Ms);
        } else if (event?.payload?.loungeId === lounge.id) {
          const nextSnapshot = event.payload.snapshot || event.payload;
          setSnapshot(nextSnapshot);
          setTypingUserIds(nextSnapshot.typingUserIds || []);
          setError('');
        }
      },
    });
    socketRef.current = socket;
    return () => {
      socket.emit('lounge:leave', { loungeId: lounge.id });
      clearTimeout(typingTimerRef.current);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [lounge, user.id]);

  useEffect(() => {
    const socket = socketRef.current;
    if (!lounge || !socket?.connected) return undefined;
    clearTimeout(typingTimerRef.current);
    if (!chatDraft.trim()) {
      socket.emit('lounge:typing', { loungeId: lounge.id, typing: false });
      return undefined;
    }

    socket.emit('lounge:typing', { loungeId: lounge.id, typing: true });
    typingTimerRef.current = setTimeout(() => {
      socket.emit('lounge:typing', { loungeId: lounge.id, typing: false });
    }, 800);
    return () => clearTimeout(typingTimerRef.current);
  }, [chatDraft, lounge, status]);

  async function createLounge(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { data } = await api.post('/api/v1/lounges', { name });
      setSnapshot(data.snapshot);
      setLounge(data.lounge);
    } catch (requestError) {
      setError(requestError.response?.data?.error || 'Could not create lounge.');
    } finally {
      setBusy(false);
    }
  }

  async function joinLounge(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { data } = await api.post('/api/v1/lounges/join', { inviteCode });
      setLounge(data.lounge);
      setSnapshot(null);
    } catch (requestError) {
      setError(requestError.response?.data?.error || 'Could not join lounge.');
    } finally {
      setBusy(false);
    }
  }

  function addToQueue(trackId) {
    socketRef.current?.emit('lounge:queue:add', { loungeId: lounge.id, trackId }, (response) => {
      if (!response?.ok) setError(response?.event?.payload?.message || 'Could not add that track.');
    });
  }

  function playNext() {
    socketRef.current?.emit('lounge:track:playNext', { loungeId: lounge.id }, (response) => {
      if (!response?.ok) setError(response?.event?.payload?.message || 'Could not start the next track.');
    });
  }

  function completeCurrentTrack() {
    socketRef.current?.emit('lounge:track:complete', { loungeId: lounge.id }, (response) => {
      if (!response?.ok) setError(response?.event?.payload?.message || 'Could not record track completion.');
    });
  }

  function likeCurrentTrack() {
    socketRef.current?.emit('lounge:track:like', {
      loungeId: lounge.id,
      trackId: snapshot?.currentTrackId,
    }, (response) => {
      if (!response?.ok) {
        setError(response?.event?.payload?.message || 'Could not like this track.');
        return;
      }
      setLikedTrackId(snapshot?.currentTrackId || null);
    });
  }

  function voteForTrack(trackId) {
    socketRef.current?.emit('lounge:queue:vote', { loungeId: lounge.id, trackId }, (response) => {
      if (!response?.ok) setError(response?.event?.payload?.message || 'Could not vote for that track.');
    });
  }

  function sendChat(event) {
    event.preventDefault();
    const message = chatDraft.trim();
    if (!message) return;
    socketRef.current?.emit('lounge:chat:send', { loungeId: lounge.id, message }, (response) => {
      if (!response?.ok) {
        setError(response?.event?.payload?.message || 'Could not send your message.');
        return;
      }
      setChatDraft('');
    });
  }

  function moderate(eventName, payload) {
    socketRef.current?.emit(eventName, { loungeId: lounge.id, ...payload }, (response) => {
      if (!response?.ok) setError(response?.event?.payload?.message || 'That moderation action failed.');
    });
  }

  function startSoundclash(candidateTrackIds) {
    socketRef.current?.emit('lounge:soundclash:open', {
      loungeId: lounge.id,
      candidateTrackIds,
    }, (response) => {
      if (!response?.ok) setError(response?.event?.payload?.message || 'Could not open a Soundclash.');
    });
  }

  function voteInSoundclash(trackId) {
    socketRef.current?.emit('lounge:soundclash:vote', {
      loungeId: lounge.id,
      trackId,
    }, (response) => {
      if (!response?.ok) setError(response?.event?.payload?.message || 'Could not record your Soundclash vote.');
    });
  }

  async function generateSegue() {
    setError('');
    try {
      const { data } = await api.post(`/api/v1/lounges/${lounge.id}/ai/segue`, {});
      setAiAnnouncement(data.transitionScript.text);
      setSegueRecommendations(data.recommendations);
      setSegueSourceEvents(data.sourceEvents || []);
      setSegueLatencyMs(data.generationLatencyMs);
      setSegueP95Ms(data.generationLatencyP95Ms);
    } catch (requestError) {
      setError(requestError.response?.data?.error || 'Could not generate a segue.');
    }
  }

  async function askQuestion(event) {
    event.preventDefault();
    const prompt = question.trim();
    if (!prompt) return;
    setError('');
    try {
      const { data } = await api.post(`/api/v1/lounges/${lounge.id}/ai/ask`, { question: prompt });
      setQuestionAnswer(data);
    } catch (requestError) {
      setError(requestError.response?.data?.error || 'Could not answer that question.');
    }
  }

  function leaveLounge() {
    setSnapshot(null);
    setLounge(null);
  }

  async function handleLogout() {
    try {
      await logout();
    } catch {
      // The local session is cleared even when the server is unreachable.
    }
    onLogout();
  }

  if (!lounge) {
    return (
      <main className="dashboard-shell">
        <header className="topbar">
          <a className="wordmark" href="/">◉ <span>STUDIO</span></a>
          <div className="account-chip"><button className="text-button" onClick={onNavigateDashboard} type="button">Dashboard</button><span className="avatar">{user.displayName.slice(0, 1).toUpperCase()}</span><span>{user.displayName}</span><button className="text-button" onClick={handleLogout} type="button">Sign out</button></div>
        </header>
        <section className="welcome-panel">
          <p className="eyebrow">YOUR LISTENING ROOM</p>
          <h1>Where are we<br /><span>taking the mix?</span></h1>
          <p className="muted">Start a lounge for your crew, or jump into a room with an invite code.</p>
          <div className="lounge-actions">
            <form className="action-card" onSubmit={createLounge}>
              <div className="card-icon">＋</div>
              <h2>Start a new lounge</h2>
              <p>You're the host. Share the invite code and build the queue together.</p>
              <label>
                Lounge name
                <input maxLength="100" onChange={(event) => setName(event.target.value)} required value={name} />
              </label>
              <button className="button button-primary button-wide" disabled={busy} type="submit">Create lounge</button>
            </form>
            <form className="action-card action-card-secondary" onSubmit={joinLounge}>
              <div className="card-icon">↗</div>
              <h2>Join your people</h2>
              <p>Enter the 10-character invite code from your host.</p>
              <label>
                Invite code
                <input autoCapitalize="characters" maxLength="10" onChange={(event) => setInviteCode(event.target.value.toUpperCase())} placeholder="A1B2C3D4E5" required value={inviteCode} />
              </label>
              <button className="button button-outline button-wide" disabled={busy} type="submit">Join lounge</button>
            </form>
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
        </section>
      </main>
    );
  }

  const queue = snapshot?.queue || [];
  const participants = snapshot?.participants || [];
  const myRole = participants.find((participant) => participant.userId === user.id)?.role || user.role;
  const canPlay = ['host', 'co_dj', 'admin'].includes(myRole);
  const canModerate = ['host', 'co_dj', 'admin'].includes(myRole);
  const canManageRoom = ['host', 'admin'].includes(myRole);
  const canStartSoundclash = ['host', 'co_dj', 'admin'].includes(myRole);
  const isMuted = snapshot?.mutedUserIds?.includes(user.id) || false;
  const queueVotes = new Map((snapshot?.queueVotes || []).map((item) => [item.trackId, item.votes]));
  const queuedTrackIds = new Set(queue);
  const typingNames = participants
    .filter((participant) => typingUserIds.includes(participant.userId) && participant.userId !== user.id)
    .map((participant) => participant.displayName);

  return (
    <main className="console-shell">
      <header className="topbar">
        <a className="wordmark" href="/">◉ <span>STUDIO</span></a>
        <div className="room-status"><i className={status === 'connected' ? 'status-dot online' : 'status-dot'} />{status === 'connected' ? 'LIVE SYNC' : 'RECONNECTING'}</div>
        <div className="account-chip">
          <button className="text-button" onClick={onNavigateDashboard} type="button">Dashboard</button>
          <button className="text-button" onClick={() => onOpenAnalytics(lounge.id)} type="button">Analytics</button>
          <span className="avatar">{user.displayName.slice(0, 1).toUpperCase()}</span>
          <span>{user.displayName}</span>
          <button className="text-button" onClick={handleLogout} type="button">Sign out</button>
        </div>
      </header>
      <section className="console-heading">
        <div>
          <p className="eyebrow">LISTENING LOUNGE · {lounge.status.toUpperCase()}</p>
          <h1>{lounge.name}</h1>
        </div>
        <div className="invite-panel">
          <span>INVITE CODE</span>
          <strong>{lounge.inviteCode}</strong>
          <button className="copy-button" onClick={() => navigator.clipboard?.writeText(lounge.inviteCode)}>Copy</button>
          {canManageRoom && <button className="copy-button" onClick={() => moderate('lounge:moderation:lock', {
            locked: !snapshot?.isLocked,
          })}>{snapshot?.isLocked ? 'Unlock' : 'Lock'}</button>}
        </div>
      </section>
      {error && <p className="inline-error" role="alert">{error}</p>}
      {snapshot?.queueFrozen && <p className="inline-error">Queue and playback changes are paused until the host reconnects.</p>}
      {syncMetrics && <p className="sync-status">Sync: {Math.max(0, Math.round(syncMetrics.roundTripMs))} ms RTT · clock offset {Math.round(syncMetrics.clockOffsetMs)} ms</p>}
      <section className="now-playing">
        <div className="playing-art"><span>◉</span><div className="vinyl" /></div>
        <div className="playing-copy">
          <p className="eyebrow">NOW PLAYING</p>
          <h2>{trackLabel(currentTrack)}</h2>
          <p className="muted">{currentTrack ? `${currentTrack.acoustic.bpm} BPM · ${currentTrack.acoustic.camelot}` : 'Add a track to the queue and the host can start the mix.'}</p>
        </div>
        {canPlay && <div className="playback-actions">
          {currentTrack && <button className="button button-outline" disabled={snapshot?.queueFrozen || snapshot?.currentTrackCompleted} onClick={completeCurrentTrack}>
            {snapshot?.currentTrackCompleted ? 'Completed' : 'Mark complete'}
          </button>}
          <button className="button button-primary play-button" disabled={!queue.length || snapshot?.queueFrozen} onClick={playNext}>▶ <span>Play next</span></button>
        </div>}
        {currentTrack && <button className="copy-button track-like-button" disabled={isMuted || likedTrackId === snapshot?.currentTrackId} onClick={likeCurrentTrack}>
          ♥ {likedTrackId === snapshot?.currentTrackId ? 'Liked' : 'Like'} · {snapshot?.currentTrackLikes || 0}
        </button>}
      </section>
      <div className="console-grid feature-grid">
        <SentimentGauge sentiment={sentiment} />
        <SoundclashStage
          battle={soundclash}
          canStart={canStartSoundclash}
          currentTrackId={snapshot?.currentTrackId}
          isMuted={isMuted}
          onOpen={startSoundclash}
          onVote={voteInSoundclash}
          queueFrozen={snapshot?.queueFrozen}
          tracks={tracks}
        />
      </div>
      <section className="panel ai-panel">
        <div className="panel-heading">
          <div><p className="eyebrow">AI DJ · GROUNDED IN LOUNGE HISTORY</p><h2>Segue &amp; listener Q&amp;A</h2></div>
          {canPlay && <button className="button button-outline" disabled={!currentTrack} onClick={generateSegue}>Generate segue</button>}
        </div>
        {segueLatencyMs !== null && <p className="ai-latency">Generated in {Math.round(segueLatencyMs)} ms · P95 {Math.round(segueP95Ms ?? segueLatencyMs)} ms · target under 3,000 ms</p>}
        {segueRecommendations.length > 0 && <ol className="ai-recommendations">
          {segueRecommendations.map((recommendation) => <li key={recommendation.trackId}>
            <span>
              <strong>{recommendation.title}</strong>
              <small>{recommendation.artists.join(', ')} · {recommendation.acoustic.bpm} BPM · {recommendation.acoustic.camelot}</small>
              <small>Match reasoning: {Math.round(recommendation.score * 100)}% overall · Camelot {Math.round(recommendation.breakdown.camelot * 100)}% · BPM {Math.round(recommendation.breakdown.bpm * 100)}% · acoustic {Math.round(recommendation.breakdown.acoustic * 100)}%</small>
            </span>
            <button className="copy-button" disabled={queuedTrackIds.has(recommendation.trackId) || snapshot?.queueFrozen || isMuted} onClick={() => addToQueue(recommendation.trackId)}>
              {queuedTrackIds.has(recommendation.trackId) ? 'In queue' : 'Add to queue'}
            </button>
          </li>)}
        </ol>}
        <form className="chat-form ai-question-form" onSubmit={askQuestion}>
          <input aria-label="Ask the lounge AI" maxLength="1000" onChange={(event) => setQuestion(event.target.value)} placeholder="Ask about a recorded lounge event…" value={question} />
          <button className="button button-outline" disabled={!question.trim()} type="submit">Ask</button>
        </form>
        {questionAnswer && <div className="ai-answer" aria-live="polite">
          <p>{questionAnswer.answer}</p>
          {questionAnswer.sourceEvents.length > 0 && <ul className="citation-list">
            {questionAnswer.sourceEvents.map((source) => <li key={`${source.timelineIndex}-${source.type}`}>
              <span>Timeline #{source.timelineIndex + 1} · {source.type.replaceAll('_', ' ')}</span>
              <small>{source.excerpt}</small>
            </li>)}
          </ul>}
        </div>}
      </section>
      <div className="console-grid">
        <section className="panel queue-panel">
          <div className="panel-heading"><div><p className="eyebrow">UP NEXT</p><h2>Queue <span className="count-pill">{queue.length}</span></h2></div></div>
          {queue.length ? (
            <ol className="queue-list">
              {queue.map((trackId, index) => {
                const track = tracksById.get(trackId);
                return <li key={`${trackId}-${index}`}><span className="queue-index">{String(index + 1).padStart(2, '0')}</span><div><strong>{track?.title || 'Loading track…'}</strong><small>{track?.artists.join(', ') || trackId}</small></div><span className="track-key">{track ? `${track.acoustic.bpm} BPM · ${track.acoustic.camelot}` : ''}</span><button className="vote-button" disabled={snapshot?.queueFrozen || isMuted} onClick={() => voteForTrack(trackId)}>▲ {queueVotes.get(trackId) || 0}</button></li>;
              })}
            </ol>
          ) : <p className="empty-state">The queue is open. Pick a track to get things moving.</p>}
        </section>
        <section className="panel people-panel">
          <div className="panel-heading"><div><p className="eyebrow">IN THE ROOM</p><h2>Listeners <span className="count-pill">{snapshot?.presenceCount ?? 0}</span></h2></div></div>
          <ul className="participant-list">
            {participants.map((participant) => <li key={participant.userId}><span className={`avatar avatar-small${participant.online ? ' participant-online' : ''}`}>{participant.displayName.slice(0, 1).toUpperCase()}</span><span>{participant.displayName}{participant.userId === user.id ? ' (you)' : ''}</span><small>{participant.role.replace('_', ' ')}{participant.online ? '' : ' · offline'}</small>
              {canModerate && participant.userId !== user.id && participant.role !== 'host' && <div className="moderation-actions">
                <button className="copy-button" onClick={() => moderate('lounge:moderation:mute', {
                  userId: participant.userId,
                  muted: !snapshot?.mutedUserIds?.includes(participant.userId),
                })}>{snapshot?.mutedUserIds?.includes(participant.userId) ? 'Unmute' : 'Mute'}</button>
                {(myRole === 'host' || myRole === 'admin') && <button className="copy-button" onClick={() => moderate('lounge:moderation:remove', { userId: participant.userId })}>Remove</button>}
                {canManageRoom && participant.online && participant.role !== 'host' && <button className="copy-button" onClick={() => moderate('lounge:moderation:transfer', {
                  userId: participant.userId,
                  role: participant.role === 'co_dj' ? 'host' : 'co_dj',
                })}>{participant.role === 'co_dj' ? 'Make host' : 'Make co-DJ'}</button>}
              </div>}
            </li>)}
          </ul>
        </section>
      </div>
      <section className="panel chat-panel">
        <div className="panel-heading"><div><p className="eyebrow">LOUNGE CHAT</p><h2>Messages</h2></div></div>
        <BanterFeed announcement={aiAnnouncement} messages={chatMessages} sourceEvents={segueSourceEvents} />
        {typingNames.length > 0 && <p className="typing-indicator">{typingNames.join(', ')} {typingNames.length === 1 ? 'is' : 'are'} typing…</p>}
        <form className="chat-form" onSubmit={sendChat}>
          <input aria-label="Message" maxLength="2000" onChange={(event) => setChatDraft(event.target.value)} placeholder={isMuted ? 'You are muted' : 'Write a message…'} value={chatDraft} disabled={isMuted} />
          <button className="button button-outline" disabled={!chatDraft.trim() || isMuted} type="submit">Send</button>
        </form>
      </section>
      <section className="panel track-browser">
        <div className="panel-heading"><div><p className="eyebrow">SAMPLE LIBRARY</p><h2>Pick the next track</h2></div><span className="muted">Add a track to the shared queue</span></div>
        <div className="track-grid">
          {tracks.map((track) => (
            <article className="track-card" key={track._id}>
              <div className="track-art">♫</div>
              <div className="track-details"><strong>{track.title}</strong><small>{track.artists.join(', ')}</small><small>{track.acoustic.bpm} BPM · {track.acoustic.camelot}</small></div>
              <button aria-label={`Add ${track.title} to queue`} className="add-track" disabled={queuedTrackIds.has(track._id) || snapshot?.queueFrozen || isMuted} onClick={() => addToQueue(track._id)}>{queuedTrackIds.has(track._id) ? '✓' : '＋'}</button>
            </article>
          ))}
          {!tracks.length && <p className="muted">Seed tracks to browse the sample library.</p>}
        </div>
      </section>
      <footer className="console-footer"><span>{snapshot?.presenceCount ?? 0} {snapshot?.presenceCount === 1 ? 'listener' : 'listeners'} connected</span><button className="text-button" onClick={leaveLounge}>Leave lounge</button></footer>
    </main>
  );
}
