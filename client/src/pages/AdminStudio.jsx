import React, { useState } from 'react';
import api, { logout } from '../api/client';

const CAMELOT_CODES = Array.from({ length: 12 }, (_, index) => [`${index + 1}A`, `${index + 1}B`]).flat();

export default function AdminStudio({ onBack, onLogout, user }) {
  const [title, setTitle] = useState('');
  const [artists, setArtists] = useState('');
  const [bpm, setBpm] = useState('');
  const [camelot, setCamelot] = useState('8A');
  const [energy, setEnergy] = useState('0.5');
  const [valence, setValence] = useState('0.5');
  const [audioUrl, setAudioUrl] = useState('');
  const [error, setError] = useState('');
  const [createdTrack, setCreatedTrack] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submitTrack(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setCreatedTrack(null);
    try {
      const { data } = await api.post('/api/v1/tracks', {
        title,
        artists: artists.split(',').map((artist) => artist.trim()).filter(Boolean),
        acoustic: { bpm: Number(bpm), camelot, energy: Number(energy), valence: Number(valence) },
        ...(audioUrl.trim() ? { audioUrl: audioUrl.trim() } : {}),
      });
      setCreatedTrack(data.track);
      setTitle('');
      setArtists('');
      setBpm('');
      setAudioUrl('');
    } catch (requestError) {
      setError(requestError.response?.data?.error || 'Track could not be saved.');
    } finally {
      setBusy(false);
    }
  }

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
          <button className="selected" type="button">Admin studio</button>
        </nav>
        <div className="account-chip"><span className="avatar">{user.displayName.slice(0, 1).toUpperCase()}</span><span>{user.displayName}</span><button className="text-button" onClick={signOut} type="button">Sign out</button></div>
      </header>
      <section className="dashboard-heading">
        <div><p className="eyebrow">ADMIN ONLY</p><h1>Track catalog studio</h1><p className="muted">Acoustic metadata is validated by the server before a track enters the matching index.</p></div>
        <button className="button button-outline" onClick={onBack} type="button">Back to dashboard</button>
      </section>
      <section className="panel admin-track-panel">
        <div className="panel-heading"><div><p className="eyebrow">CATALOG MANAGEMENT</p><h2>Add a track</h2></div></div>
        <form className="admin-track-form" onSubmit={submitTrack}>
          <label>Track title<input maxLength="200" onChange={(event) => setTitle(event.target.value)} required value={title} /></label>
          <label>Artists <small>Separate multiple artists with commas.</small><input maxLength="1000" onChange={(event) => setArtists(event.target.value)} required value={artists} /></label>
          <div className="admin-acoustic-grid">
            <label>BPM<input min="0" onChange={(event) => setBpm(event.target.value)} required step="any" type="number" value={bpm} /></label>
            <label>Camelot key<select onChange={(event) => setCamelot(event.target.value)} value={camelot}>
              {CAMELOT_CODES.map((code) => <option key={code} value={code}>{code}</option>)}
            </select></label>
            <label>Energy (0–1)<input max="1" min="0" onChange={(event) => setEnergy(event.target.value)} required step="0.01" type="number" value={energy} /></label>
            <label>Valence (0–1)<input max="1" min="0" onChange={(event) => setValence(event.target.value)} required step="0.01" type="number" value={valence} /></label>
          </div>
          <label>Local audio URL <small>Optional private WAV asset path.</small><input onChange={(event) => setAudioUrl(event.target.value)} placeholder="/api/local-audio/sample.wav" value={audioUrl} /></label>
          {error && <p className="form-error" role="alert">{error}</p>}
          {createdTrack && <p className="success-message" role="status">Saved “{createdTrack.title}” · {createdTrack.acoustic.bpm} BPM · {createdTrack.acoustic.camelot}</p>}
          <button className="button button-primary" disabled={busy} type="submit">{busy ? 'Saving…' : 'Save track'}</button>
        </form>
      </section>
    </main>
  );
}
