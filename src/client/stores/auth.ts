import { create } from 'zustand';
import { authApi } from '../lib/api';

function isTokenValid(token: string | null): boolean {
  if (!token) {
    return false;
  }

  try {
    const [, payload] = token.split('.');
    if (!payload) {
      return false;
    }

    const normalizedPayload = payload.replace(/-/g, '+').replace(/_/g, '/');
    const paddingLength = (4 - (normalizedPayload.length % 4)) % 4;
    const paddedPayload = normalizedPayload + '='.repeat(paddingLength);
    const decoded = JSON.parse(atob(paddedPayload));

    if (!decoded.exp) {
      return false;
    }

    const expiresAt = decoded.exp * 1000;
    return expiresAt > Date.now();
  } catch (error) {
    console.warn('[Auth] Failed to parse token payload', error);
    return false;
  }
}

function clearToken() {
  localStorage.removeItem('token');
}

interface AuthState {
  isAuthenticated: boolean;
  isLoading: boolean;
  token: string | null;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
  checkAuth: () => Promise<void>;
}

export const useAuthStore = create<AuthState>((set) => ({
  isAuthenticated: false,
  isLoading: true,
  token: null,

  login: async (username: string, password: string) => {
    const { token } = await authApi.login({ username, password });
    localStorage.setItem('token', token);
    set({ isAuthenticated: true, isLoading: false, token });
  },

  logout: () => {
    clearToken();
    set({ isAuthenticated: false, isLoading: false, token: null });
  },

  checkAuth: async () => {
    const token = localStorage.getItem('token');

    if (!isTokenValid(token)) {
      clearToken();
      set({ isAuthenticated: false, isLoading: false, token: null });
      return;
    }

    set({ isAuthenticated: true, isLoading: false, token: token! });
  },
}));
