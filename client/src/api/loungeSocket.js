import { io } from 'socket.io-client';
import { API_BASE_URL, getAccessToken, refreshAccessToken } from './client';

export function connectToLounge(loungeId, { onEvent, onStatus, onError, onSync }) {
  const socket = io(API_BASE_URL, {
    autoConnect: false,
    auth: { token: getAccessToken() },
  });
  let refreshing = false;
  let refreshedAfterAuthError = false;
  let syncTimer;

  socket.on('connect', () => {
    refreshedAfterAuthError = false;
    onStatus?.('connected');
    clearInterval(syncTimer);
    socket.emit('lounge:join', { loungeId }, (response) => {
      if (!response?.ok) {
        onError?.(response?.event?.payload?.message || 'Unable to join lounge');
        return;
      }
      const ping = () => socket.emit('lounge.sync.ping', { loungeId, clientSentAt: Date.now() });
      ping();
      syncTimer = setInterval(ping, 5000);
    });
  });
  socket.on('lounge:event', onEvent);
  socket.on('lounge.sync.pong', ({ payload } = {}) => {
    if (payload?.loungeId !== loungeId) return;
    const receivedAt = Date.now();
    const roundTripMs = receivedAt - payload.clientSentAt - (payload.serverSentAt - payload.serverReceivedAt);
    const clockOffsetMs = ((payload.serverReceivedAt - payload.clientSentAt) +
      (payload.serverSentAt - receivedAt)) / 2;
    onSync?.({ roundTripMs, clockOffsetMs });
  });
  socket.on('disconnect', () => {
    clearInterval(syncTimer);
    onStatus?.('disconnected');
  });
  socket.on('connect_error', async (error) => {
    onStatus?.('reconnecting');
    if (!/auth|token|unauthorized/i.test(error.message) || refreshedAfterAuthError || refreshing) {
      onError?.(error.message);
      return;
    }
    refreshing = true;
    try {
      socket.auth = { token: await refreshAccessToken() };
      refreshedAfterAuthError = true;
      socket.connect();
    } catch (refreshError) {
      onError?.(refreshError.response?.data?.error || error.message);
    } finally {
      refreshing = false;
    }
  });

  socket.connect();
  return socket;
}
