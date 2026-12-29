import React, { useState } from 'react';
import { login, register } from '../api/client';

export default function Login({ onAuthenticated }) {
  const [mode, setMode] = useState('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const user = mode === 'login'
        ? await login({ email, password })
        : await register({ displayName, email, password });
      onAuthenticated(user);
    } catch (requestError) {
      setError(requestError.response?.data?.error || 'Could not sign in. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login-shell">
      <section className="login-card">
        <div className="brand-mark">◉</div>
        <p className="eyebrow">AI DJ STUDIO</p>
        <h1>Make a room.<br /><span>Find your rhythm.</span></h1>
        <p className="muted">Sign in to host a live listening lounge with your people.</p>
        <div className="auth-tabs" role="tablist" aria-label="Account action">
          <button className={mode === 'login' ? 'selected' : ''} onClick={() => setMode('login')} type="button">Sign in</button>
          <button className={mode === 'register' ? 'selected' : ''} onClick={() => setMode('register')} type="button">Create account</button>
        </div>
        <form className="form-stack" onSubmit={submit}>
          {mode === 'register' && (
            <label>
              Display name
              <input autoComplete="name" maxLength="80" onChange={(event) => setDisplayName(event.target.value)} required value={displayName} />
            </label>
          )}
          <label>
            Email
            <input autoComplete="email" onChange={(event) => setEmail(event.target.value)} required type="email" value={email} />
          </label>
          <label>
            Password
            <input autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength="12" onChange={(event) => setPassword(event.target.value)} required type="password" value={password} />
            {mode === 'register' && <small>Use at least 12 characters.</small>}
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button button-primary button-wide" disabled={busy} type="submit">
            {busy ? 'One moment…' : mode === 'login' ? 'Enter the studio' : 'Create your account'}
          </button>
        </form>
        <p className="fine-print">A shared room for better transitions and bigger moments.</p>
      </section>
      <aside className="login-art" aria-hidden="true">
        <div className="art-glow" />
        <div className="art-ring ring-one" />
        <div className="art-ring ring-two" />
        <div className="art-note">02:18<br /><span>IN THE MIX</span></div>
        <div className="art-bars">{Array.from({ length: 31 }, (_, index) => <i key={index} style={{ '--bar': `${22 + ((index * 19) % 70)}%` }} />)}</div>
      </aside>
    </main>
  );
}
