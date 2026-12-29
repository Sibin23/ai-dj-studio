import React, { useEffect, useState } from 'react';
import api, { logout } from '../api/client';

function trackDescription(track) {
  return `${track.artists.join(', ')} · ${track.acoustic.bpm} BPM · ${track.acoustic.camelot}`;
}

export default function Dashboard({
  onLogout,
  onOpenAdmin,
  onOpenAnalytics,
  onOpenStudio,
  user,
}) {
  const [recommendations, setRecommendations] = useState([]);
  const [lounges, setLounges] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api.get('/api/v1/recommendations?limit=8')
      .then(({ data }) => {
        if (active) setRecommendations(data.recommendations);
      })
      .catch((requestError) => {
        if (active) setError(requestError.response?.data?.error || 'Could not load recommendations.');
      });
    api.get('/api/v1/lounges/mine')
      .then(({ data }) => {
        if (active) setLounges(data.lounges);
      })
      .catch((requestError) => {
        if (active) setError(requestError.response?.data?.error || 'Could not load your sessions.');
      });
    return () => { active = false; };
  }, []);

  async function signOut() {
    try {
      await logout();
    } catch {
      // The local session is cleared even when the server is unreachable.
    } finally {
      onLogout();
    }
  }

  return (
    <main className="dashboard-shell">
      <header className="topbar">
        <a className="wordmark" href="/">◉ <span>STUDIO</span></a>
        <nav className="page-nav" aria-label="Studio navigation">
          <button className="selected" type="button">Dashboard</button>
          <button onClick={onOpenStudio} type="button">Lounge console</button>
          {user.role === 'admin' && <button onClick={onOpenAdmin} type="button">Admin studio</button>}
        </nav>
        <div className="account-chip">
          <span className="avatar">{user.displayName.slice(0, 1).toUpperCase()}</span>
          <span>{user.displayName}</span>
          <button className="text-button" onClick={signOut} type="button">Sign out</button>
        </div>
      </header>
      <section className="dashboard-heading">
        <div>
          <p className="eyebrow">YOUR LISTENING PROFILE</p>
          <h1>Welcome back, {user.displayName}</h1>
          <p className="muted">A mix of your acoustic taste and tracks shared by your co-listeners.</p>
        </div>
        <button className="button button-primary" onClick={onOpenStudio} type="button">Open lounge console</button>
      </section>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <section className="panel recommendation-panel">
        <div className="panel-heading">
          <div><p className="eyebrow">HYBRID RECOMMENDATIONS</p><h2>Recommended for You</h2></div>
          <span className="muted">Acoustic fit + co-listener activity</span>
        </div>
        {recommendations.length ? (
          <div className="recommendation-grid">
            {recommendations.map((track) => (
              <article className="recommendation-card" key={track.trackId}>
                <div className="track-art">♫</div>
                <div className="track-details">
                  <strong>{track.title}</strong>
                  <small>{trackDescription(track)}</small>
                  <small>{Math.round(track.score * 100)}% match · acoustic {Math.round(track.breakdown.acoustic * 100)}% · co-listening {Math.round(track.breakdown.coListening * 100)}%</small>
                </div>
                <button className="copy-button" onClick={onOpenStudio} type="button">Open studio</button>
              </article>
            ))}
          </div>
        ) : <p className="empty-state">Play, complete, or like tracks in a lounge to personalize this rail.</p>}
      </section>
      <section className="panel sessions-panel">
        <div className="panel-heading">
          <div><p className="eyebrow">RECENT ROOMS</p><h2>Your sessions</h2></div>
          <button className="button button-outline" onClick={onOpenStudio} type="button">Start or join a lounge</button>
        </div>
        {lounges.length ? (
          <ul className="session-list">
            {lounges.map((lounge) => (
              <li key={lounge.id}>
                <span className="session-marker">◉</span>
                <span className="session-copy"><strong>{lounge.name}</strong><small>{lounge.status} · {lounge.role.replace('_', ' ')} · {new Date(lounge.updatedAt).toLocaleString()}</small></span>
                {['host', 'co_dj'].includes(lounge.role) || user.role === 'admin'
                  ? <button className="copy-button" onClick={() => onOpenAnalytics(lounge.id)} type="button">Session analytics</button>
                  : <small className="muted">Host / Co-DJ analytics</small>}
              </li>
            ))}
          </ul>
        ) : <p className="empty-state">Your lounge sessions will appear here.</p>}
      </section>
      <footer className="console-footer"><span>Personalized from batched session interactions</span></footer>
    </main>
  );
}
