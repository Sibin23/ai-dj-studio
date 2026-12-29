import React, { useEffect, useState } from 'react';
import api, { logout } from '../api/client';

const METRICS = [
  ['started', 'Tracks started'],
  ['matchedCompletions', 'Completed'],
  ['matchedSkips', 'Skipped'],
  ['openPlays', 'Still open'],
  ['orphanTerminations', 'Unmatched logs'],
];

export default function SessionAnalytics({ loungeId, onBack, onLogout, user }) {
  const [analytics, setAnalytics] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api.get(`/api/v1/lounges/${loungeId}/analytics`)
      .then(({ data }) => {
        if (active) setAnalytics(data);
      })
      .catch((requestError) => {
        if (active) setError(requestError.response?.data?.error || 'Could not load session analytics.');
      });
    return () => { active = false; };
  }, [loungeId]);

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
          <button onClick={onBack} type="button">Dashboard</button>
          <button className="selected" type="button">Session analytics</button>
        </nav>
        <div className="account-chip"><span>{user.displayName}</span><button className="text-button" onClick={signOut} type="button">Sign out</button></div>
      </header>
      <section className="dashboard-heading">
        <div>
          <p className="eyebrow">QUEUE EVENT RECONCILIATION</p>
          <h1>{analytics?.lounge.name || 'Session analytics'}</h1>
          <p className="muted">Starts, completions, and skips are reconciled from persisted QueueEvent records.</p>
        </div>
        <button className="button button-outline" onClick={onBack} type="button">Back to dashboard</button>
      </section>
      {error && <p className="inline-error" role="alert">{error}</p>}
      {analytics && <>
        {analytics.truncated && <p className="inline-error">Showing the latest 5,000 of {analytics.totalEventCount} queue events. Reconciliation covers this event window.</p>}
        <section className="analytics-metrics">
          {METRICS.map(([key, label]) => <article className="panel metric-card" key={key}>
            <span>{label}</span><strong>{analytics.summary[key]}</strong>
          </article>)}
        </section>
        <section className="panel analytics-log">
          <div className="panel-heading"><div><p className="eyebrow">SOURCE OF TRUTH</p><h2>Queue timeline <span className="count-pill">{analytics.totalEventCount}</span></h2></div></div>
          {analytics.queueEvents.length ? <ol className="analytics-event-list">
            {analytics.queueEvents.map((event) => <li key={event.id}>
              <span className={`event-type event-${event.type}`}>{event.type.replace('_', ' ')}</span>
              <span className="analytics-event-copy"><strong>{event.trackTitle}</strong><small>By {event.actorName} · {new Date(event.occurredAt).toLocaleString()}</small></span>
              {event.position !== null && <small className="muted">position {event.position}</small>}
            </li>)}
          </ol> : <p className="empty-state">No queue events have been recorded for this lounge.</p>}
        </section>
      </>}
    </main>
  );
}
