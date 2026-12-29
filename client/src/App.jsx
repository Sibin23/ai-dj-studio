import React, { useEffect, useState } from 'react';
import Login from './components/Login';
import LoungeConsole from './components/LoungeConsole';
import AdminStudio from './pages/AdminStudio';
import Dashboard from './pages/Dashboard';
import SessionAnalytics from './pages/SessionAnalytics';
import { clearSession, getCurrentUser, getAccessToken } from './api/client';
import './styles.css';

export default function App() {
  const [user, setUser] = useState(() => getAccessToken() ? getCurrentUser() : null);
  const [page, setPage] = useState('dashboard');
  const [analyticsLoungeId, setAnalyticsLoungeId] = useState(null);
  const [consoleMounted, setConsoleMounted] = useState(false);

  useEffect(() => {
    const clearExpiredSession = () => {
      clearSession();
      setUser(null);
    };
    window.addEventListener('auth:logout', clearExpiredSession);
    return () => window.removeEventListener('auth:logout', clearExpiredSession);
  }, []);

  if (!user) {
    return <Login onAuthenticated={(authenticatedUser) => {
      setUser(authenticatedUser);
      setPage('dashboard');
    }} />;
  }

  function signOut() {
    setUser(null);
    setPage('dashboard');
    setAnalyticsLoungeId(null);
    setConsoleMounted(false);
  }

  function openStudio() {
    setConsoleMounted(true);
    setPage('console');
  }

  return <>
    {page === 'dashboard' && <Dashboard
      onLogout={signOut}
      onOpenAdmin={() => setPage('admin')}
      onOpenAnalytics={(loungeId) => {
        setAnalyticsLoungeId(loungeId);
        setPage('analytics');
      }}
      onOpenStudio={openStudio}
      user={user}
    />}
    {page === 'analytics' && analyticsLoungeId && <SessionAnalytics
      loungeId={analyticsLoungeId}
      onBack={() => setPage('dashboard')}
      onLogout={signOut}
      user={user}
    />}
    {page === 'admin' && user.role === 'admin' && <AdminStudio
      onBack={() => setPage('dashboard')}
      onLogout={signOut}
      user={user}
    />}
    {consoleMounted && <div hidden={page !== 'console'}>
      <LoungeConsole
        key={user.id}
        user={user}
        onLogout={signOut}
        onNavigateDashboard={() => setPage('dashboard')}
        onOpenAnalytics={(loungeId) => {
          setAnalyticsLoungeId(loungeId);
          setPage('analytics');
        }}
      />
    </div>}
  </>;
}
