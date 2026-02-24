import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  getSession,
  logout as apiLogout,
  loginWithTelegram,
  loginWithTelegramId,
  verifyMfa as apiVerifyMfa,
} from '../api/client';
import type { SessionUser } from '../types';

interface AuthContextValue {
  user: SessionUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isAdmin: boolean;
  mfaRequired: boolean;
  mfaVerified: boolean;
  login: (authData: {
    id: number;
    first_name: string;
    last_name?: string;
    username?: string;
    photo_url?: string;
    auth_date: number;
    hash: string;
  }) => Promise<{ mfaRequired: boolean }>;
  loginLocal: (telegramId: string) => Promise<{ mfaRequired: boolean }>;
  verifyMfa: (token: string, recoveryCode?: string) => Promise<void>;
  logout: () => Promise<void>;
  checkAuth: () => Promise<void>;
}

// Helper to normalize user from different auth sources
function normalizeUser(userData: any): SessionUser {
  return {
    id: userData.id,
    telegramId: userData.telegramId || String(userData.id),
    firstName: userData.firstName || userData.first_name,
    lastName: userData.lastName || userData.last_name,
    username: userData.username,
    alias: userData.alias,
    role: userData.role,
    reputation: userData.reputation,
    isWhitelisted: userData.isWhitelisted,
    photoUrl: userData.photoUrl,
    isAdmin: userData.isAdmin || userData.role === 'admin',
  };
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaVerified, setMfaVerified] = useState(true);
  const navigate = useNavigate();

  const checkAuth = useCallback(async () => {
    try {
      const session = await getSession();
      if (session.authenticated && session.user) {
        setUser(normalizeUser(session.user));
        setMfaRequired(session.mfaRequired || false);
        setMfaVerified(session.mfaVerified !== false);
      } else {
        setUser(null);
        setMfaRequired(false);
        setMfaVerified(true);
      }
    } catch {
      setUser(null);
      setMfaRequired(false);
      setMfaVerified(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  const login = async (authData: {
    id: number;
    first_name: string;
    last_name?: string;
    username?: string;
    photo_url?: string;
    auth_date: number;
    hash: string;
  }): Promise<{ mfaRequired: boolean }> => {
    try {
      const result = await loginWithTelegram(authData);
      if (result.success && result.user) {
        setUser(normalizeUser(result.user));
        const needsMfa = result.mfaRequired || false;
        setMfaRequired(needsMfa);
        setMfaVerified(!needsMfa);

        if (!needsMfa) {
          navigate('/');
        }

        return { mfaRequired: needsMfa };
      }
      throw new Error('Login failed');
    } catch (error: any) {
      const message = error.response?.data?.error || 'Login failed';
      throw new Error(message);
    }
  };

  const loginLocal = async (telegramId: string): Promise<{ mfaRequired: boolean }> => {
    try {
      const result = await loginWithTelegramId(telegramId);
      if (result.success && result.user) {
        setUser(normalizeUser(result.user));
        const needsMfa = result.mfaRequired || false;
        setMfaRequired(needsMfa);
        setMfaVerified(!needsMfa);

        if (!needsMfa) {
          navigate('/');
        }

        return { mfaRequired: needsMfa };
      }
      throw new Error('Login failed');
    } catch (error: any) {
      const message = error.response?.data?.error || 'Login failed';
      throw new Error(message);
    }
  };

  const verifyMfa = async (token: string, recoveryCode?: string) => {
    try {
      await apiVerifyMfa(token, recoveryCode);
      setMfaVerified(true);
      navigate('/');
    } catch (error: any) {
      const message = error.response?.data?.error || 'MFA verification failed';
      throw new Error(message);
    }
  };

  const logout = async () => {
    try {
      await apiLogout();
    } finally {
      setUser(null);
      setMfaRequired(false);
      setMfaVerified(true);
      navigate('/login');
    }
  };

  const value: AuthContextValue = {
    user,
    isLoading,
    isAuthenticated: !!user && mfaVerified,
    isAdmin: user?.isAdmin || user?.role === 'admin',
    mfaRequired,
    mfaVerified,
    login,
    loginLocal,
    verifyMfa,
    logout,
    checkAuth,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
