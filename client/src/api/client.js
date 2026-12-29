import axios from 'axios';

export const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';

const ACCESS_TOKEN_KEY = 'ai-dj.accessToken';
const REFRESH_TOKEN_KEY = 'ai-dj.refreshToken';
const USER_KEY = 'ai-dj.user';

function getStored(key) {
  return window.localStorage.getItem(key);
}

export function getAccessToken() {
  return getStored(ACCESS_TOKEN_KEY);
}

export function getCurrentUser() {
  const savedUser = getStored(USER_KEY);
  if (!savedUser) return null;
  try {
    return JSON.parse(savedUser);
  } catch {
    clearSession();
    return null;
  }
}

export function saveSession(session) {
  window.localStorage.setItem(ACCESS_TOKEN_KEY, session.accessToken);
  window.localStorage.setItem(REFRESH_TOKEN_KEY, session.refreshToken);
  window.localStorage.setItem(USER_KEY, JSON.stringify(session.user));
}

export function clearSession() {
  window.localStorage.removeItem(ACCESS_TOKEN_KEY);
  window.localStorage.removeItem(REFRESH_TOKEN_KEY);
  window.localStorage.removeItem(USER_KEY);
}

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: { 'Content-Type': 'application/json' },
});

let refreshInFlight;

export async function refreshAccessToken() {
  if (refreshInFlight) return refreshInFlight;

  const refreshToken = getStored(REFRESH_TOKEN_KEY);
  if (!refreshToken) {
    clearSession();
    throw new Error('No refresh token is available');
  }

  refreshInFlight = axios.post(`${API_BASE_URL}/api/auth/refresh`, { refreshToken })
    .then(({ data }) => {
      saveSession(data);
      return data.accessToken;
    })
    .catch((error) => {
      clearSession();
      window.dispatchEvent(new Event('auth:logout'));
      throw error;
    })
    .finally(() => {
      refreshInFlight = undefined;
    });

  return refreshInFlight;
}

api.interceptors.request.use((request) => {
  const token = getAccessToken();
  if (token) {
    request.headers.Authorization = `Bearer ${token}`;
  }
  return request;
});

api.interceptors.response.use((response) => response, async (error) => {
  const request = error.config;
  const isAuthRequest = request?.url?.startsWith('/api/auth/');
  if (error.response?.status !== 401 || !request || request._retry || isAuthRequest) {
    return Promise.reject(error);
  }

  request._retry = true;
  try {
    const token = await refreshAccessToken();
    request.headers.Authorization = `Bearer ${token}`;
    if (request.url === '/api/auth/logout') {
      request.data = { refreshToken: getStored(REFRESH_TOKEN_KEY) };
    }
    return api(request);
  } catch (refreshError) {
    return Promise.reject(refreshError);
  }
});

export async function login(credentials) {
  const { data } = await api.post('/api/auth/login', credentials);
  saveSession(data);
  return data.user;
}

export async function register(credentials) {
  const { data } = await api.post('/api/auth/register', credentials);
  saveSession(data);
  return data.user;
}

export async function logout() {
  const refreshToken = getStored(REFRESH_TOKEN_KEY);
  try {
    if (refreshToken) {
      await api.post('/api/auth/logout', { refreshToken });
    }
  } finally {
    clearSession();
  }
}

export default api;
