// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
 getSession,
 logout as apiLogout,
 loginWithCredentials as apiLogin,
 verifyMfa as apiVerifyMfa,
 type AuthUser,
 type MfaMethods,
} from '../api/authApi';

interface AuthContextValue {
 user: AuthUser | null;
 isLoading: boolean;
 isAuthenticated: boolean;
 isAdmin: boolean;
 isSuperAdmin: boolean;
 mfaRequired: boolean;
 mfaVerified: boolean;
 mfaMethods: MfaMethods | null;
 /** Check if user has a specific permission for a given bot */
 hasPermission: (botId: string, permission: string) => boolean;
 /** Check if user has access to a specific bot (any permission) */
 hasBotAccess: (botId: string) => boolean;
 /** Get all bot IDs the user has access to */
 accessibleBotIds: string[];
 loginWithCredentials: (username: string, password: string) => Promise<{ mfaRequired: boolean; mfaMethods?: MfaMethods }>;
 verifyMfa: (token?: string, recoveryCode?: string, webauthnResponse?: any) => Promise<void>;
 logout: () => Promise<void>;
 checkAuth: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
 const [user, setUser] = useState<AuthUser | null>(null);
 const [isLoading, setIsLoading] = useState(true);
 const [mfaRequired, setMfaRequired] = useState(false);
 const [mfaVerified, setMfaVerified] = useState(true);
 const [mfaMethods, setMfaMethods] = useState<MfaMethods | null>(null);
 const navigate = useNavigate();

 const checkAuth = useCallback(async () => {
 try {
 const session = await getSession();
 if (session.authenticated && session.user) {
 setUser(session.user);
 setMfaRequired(session.mfaRequired || false);
 setMfaVerified(session.mfaVerified !== false);
 setMfaMethods(session.mfaMethods || null);
 } else {
 setUser(null);
 setMfaRequired(false);
 setMfaVerified(true);
 setMfaMethods(null);
 }
 } catch {
 setUser(null);
 setMfaRequired(false);
 setMfaVerified(true);
 setMfaMethods(null);
 } finally {
 setIsLoading(false);
 }
 }, []);

 useEffect(() => {
 checkAuth();
 }, [checkAuth]);

 const hasPermission = useCallback(
 (botId: string, permission: string): boolean => {
 if (!user) return false;
 if (user.isSuperAdmin) return true;
 const botPerms = user.botPermissions?.find((bp) => bp.botId === botId);
 return botPerms?.permissions.includes(permission) ?? false;
 },
 [user]
 );

 const hasBotAccess = useCallback(
 (botId: string): boolean => {
 if (!user) return false;
 if (user.isSuperAdmin) return true;
 return user.botPermissions?.some((bp) => bp.botId === botId) ?? false;
 },
 [user]
 );

 const accessibleBotIds = user?.isSuperAdmin
 ? [] // empty means "all" for super-admin — handled by consumers
 : (user?.botPermissions?.map((bp) => bp.botId) ?? []);

 const loginWithCredentials = async (
 username: string,
 password: string
 ): Promise<{ mfaRequired: boolean; mfaMethods?: MfaMethods }> => {
 try {
 const result = await apiLogin(username, password);
 if (result.success && result.user) {
 setUser(result.user);
 const needsMfa = result.mfaRequired || false;
 setMfaRequired(needsMfa);
 setMfaVerified(!needsMfa);
 setMfaMethods(result.mfaMethods || null);

 if (!needsMfa) {
 navigate('/');
 }

 return { mfaRequired: needsMfa, mfaMethods: result.mfaMethods };
 }
 throw new Error(result.error || 'Login failed');
 } catch (error: any) {
 const message = error.response?.data?.error || error.message || 'Login failed';
 throw new Error(message);
 }
 };

 const verifyMfa = async (token?: string, recoveryCode?: string, webauthnResponse?: any) => {
 try {
 await apiVerifyMfa(token, recoveryCode, webauthnResponse);
 setMfaVerified(true);
 setMfaMethods(null);
 // Refresh session to get full user data
 await checkAuth();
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
 isAdmin: !!user, // All dashboard users are verified admins (checked during login)
 isSuperAdmin: user?.isSuperAdmin ?? false,
 mfaRequired,
 mfaVerified,
 mfaMethods,
 hasPermission,
 hasBotAccess,
 accessibleBotIds,
 loginWithCredentials,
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
