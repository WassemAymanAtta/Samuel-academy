import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError, setAuthToken, setUnauthorizedHandler, storedAuthToken } from '../lib/api';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: 'STUDENT' | 'ADMIN';
  status: 'PENDING' | 'ACTIVE' | 'REJECTED';
  phone: string | null;
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  loginWithGoogle: (credential: string) => Promise<{ user: AuthUser; token?: string; pending?: boolean; message?: string }>;
  register: (input: { name: string; email: string; password: string; phone?: string }) => Promise<void>;
  logout: () => Promise<void>;
  changePassword: (input: { currentPassword: string; newPassword: string; confirmPassword: string }) => Promise<AuthUser>;
  updateProfile: (input: { name?: string; phone?: string | null }) => Promise<AuthUser>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const queryClient = useQueryClient();

  // Never let one account's cached data appear in another account's session.
  useEffect(() => {
    setUnauthorizedHandler((message) => {
      setAuthToken(null);
      setUser(null);
      queryClient.clear();
      if (message) sessionStorage.setItem('sa_session_notice', message);
    });
    return () => setUnauthorizedHandler(null);
  }, [queryClient]);

  useEffect(() => {
    const token = storedAuthToken();
    api
      .get<{ user: AuthUser }>('/api/auth/me')
      .then((data) => setUser(data.user))
      .catch(async () => {
        if (!token) {
          setUser(null);
          return;
        }
        // Stale per-tab token: fall back to the shared cookie once, then clear it.
        setAuthToken(null);
        try {
          const data = await api.get<{ user: AuthUser }>('/api/auth/me');
          setUser(data.user);
        } catch {
          setUser(null);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      login: async (email, password) => {
        const data = await api.post<{ user: AuthUser; token: string }>('/api/auth/login', { email, password });
        queryClient.clear();
        if (data.token) setAuthToken(data.token);
        setUser(data.user);
        return data.user;
      },
      loginWithGoogle: async (credential) => {
        const data = await api.post<{ user: AuthUser; token?: string; pending?: boolean; message?: string }>(
          '/api/auth/google',
          { credential },
        );
        if (data.token) {
          queryClient.clear();
          setAuthToken(data.token);
          setUser(data.user);
        }
        return data;
      },
      register: async (input) => {
        // New accounts start as PENDING and do not receive a session until an admin approves them.
        await api.post('/api/auth/register', input);
      },
      logout: async () => {
        // Always clear local state, but never hide a failed server-side logout:
        // the token would otherwise stay valid until it expires.
        try {
          await api.post('/api/auth/logout');
        } catch (error) {
          console.warn('Server logout failed; the local session was cleared anyway.', error);
        }
        queryClient.clear();
        setAuthToken(null);
        setUser(null);
      },
      changePassword: async (input: { currentPassword: string; newPassword: string; confirmPassword: string }) => {
        const data = await api.post<{ ok: boolean; user: AuthUser; token?: string }>('/api/auth/change-password', input);
        if (data.token) setAuthToken(data.token);
        setUser(data.user);
        return data.user;
      },
      updateProfile: async (input: { name?: string; phone?: string | null }) => {
        const data = await api.patch<{ user: AuthUser }>('/api/auth/me', input);
        setUser(data.user);
        return data.user;
      },
    }),
    [user, loading, queryClient],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    // Surface the first field-level validation message (Zod details are Arabic)
    // instead of the generic "بيانات غير صالحة".
    const details = (error.body as { error?: { details?: Array<{ message?: string }> } } | undefined)?.error?.details;
    const first = Array.isArray(details) ? details.find((detail) => detail?.message)?.message : undefined;
    return first ? `${error.message}: ${first}` : error.message;
  }
  if (typeof window !== 'undefined' && window.localStorage.getItem('sa_lang') === 'en') {
    return 'An unexpected error occurred';
  }
  return 'حدث خطأ غير متوقع';
}
