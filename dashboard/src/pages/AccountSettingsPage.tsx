// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { themes } from '../themes/index';
import { PageHeader, Card, Button, Input } from '../components/ui';
import { api } from '../api/apiBase';
import { getMfaStatus, type MfaStatus } from '../api/authApi';

export default function AccountSettingsPage() {
 const { user, checkAuth } = useAuth();
 const { isDark, toggleTheme, currentTheme, setTheme } = useTheme();
 const navigate = useNavigate();

 // MFA status
 const [mfaStatus, setMfaStatus] = useState<MfaStatus | null>(null);
 useEffect(() => {
 getMfaStatus().then(setMfaStatus).catch(() => {});
 }, []);

 // Display name
 const [displayName, setDisplayName] = useState(user?.displayName || '');
 const [nameSuccess, setNameSuccess] = useState('');

 // Password
 const [currentPassword, setCurrentPassword] = useState('');
 const [newPassword, setNewPassword] = useState('');
 const [confirmPassword, setConfirmPassword] = useState('');
 const [pwError, setPwError] = useState('');
 const [pwSuccess, setPwSuccess] = useState('');

 const nameMutation = useMutation({
 mutationFn: async () => {
 const { data } = await api.put('/auth/profile', { displayName });
 return data;
 },
 onSuccess: () => {
 setNameSuccess('Display name updated');
 checkAuth(); // Refresh session
 setTimeout(() => setNameSuccess(''), 3000);
 },
 });

 const pwMutation = useMutation({
 mutationFn: async () => {
 if (newPassword.length < 8) throw new Error('Password must be at least 8 characters');
 if (newPassword !== confirmPassword) throw new Error('Passwords do not match');
 const { data } = await api.post('/auth/change-password', { currentPassword, newPassword });
 return data;
 },
 onSuccess: () => {
 setPwSuccess('Password changed successfully');
 setPwError('');
 setCurrentPassword('');
 setNewPassword('');
 setConfirmPassword('');
 setTimeout(() => setPwSuccess(''), 3000);
 },
 onError: (err: any) => {
 setPwError(err.response?.data?.error || err.message || 'Failed to change password');
 setPwSuccess('');
 },
 });

 const passwordStrength = newPassword.length === 0 ? 0 : newPassword.length < 8 ? 1 : newPassword.length < 12 ? 2 : 3;
 const strengthColors = ['bg-[var(--color-surface-tertiary)]', 'bg-red-500', 'bg-yellow-500', 'bg-green-500'];
 const strengthLabels = ['', 'Weak', 'Good', 'Strong'];

 return (
 <div className="space-y-6">
 <PageHeader
 title="Account Settings"
 description="Manage your profile, password, and dashboard appearance"
 accentColor="var(--color-section-security)"
 />

 {/* Profile Section */}
 <Card accent="security">
 <h2 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-4">Profile</h2>
 <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
 <div>
 <Input
 label="Display Name"
 value={displayName}
 onChange={(e) => setDisplayName(e.target.value)}
 placeholder="Your display name"
 />
 </div>
 <div>
 <Input
 label="Username"
 value={user?.username || ''}
 disabled
 helperText="Username cannot be changed"
 />
 </div>
 </div>
 <div className="flex items-center gap-3 mt-4">
 <Button
 variant="primary"
 onClick={() => nameMutation.mutate()}
 isLoading={nameMutation.isPending}
 disabled={!displayName.trim() || displayName === user?.displayName}
 >
 Save Profile
 </Button>
 {nameSuccess && (
 <span className="text-[13px] text-green-400 font-medium">{nameSuccess}</span>
 )}
 </div>
 </Card>

 {/* Password Section */}
 <Card accent="security">
 <h2 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-4">Change Password</h2>

 {pwError && (
 <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-3 mb-4">
 <p className="text-red-400 text-[14px]">{pwError}</p>
 </div>
 )}
 {pwSuccess && (
 <div className="bg-green-500/10 border border-green-500/20 rounded-xl p-3 mb-4">
 <p className="text-green-400 text-[14px]">{pwSuccess}</p>
 </div>
 )}

 <div className="space-y-4 max-w-md">
 <Input
 label="Current Password"
 type="password"
 value={currentPassword}
 onChange={(e) => setCurrentPassword(e.target.value)}
 placeholder="Enter current password"
 />
 <div>
 <Input
 label="New Password"
 type="password"
 value={newPassword}
 onChange={(e) => setNewPassword(e.target.value)}
 placeholder="Enter new password"
 />
 {newPassword && (
 <div className="mt-2 flex items-center gap-2">
 <div className="flex-1 flex gap-1">
 {[1, 2, 3].map((level) => (
 <div key={level} className={`h-1 flex-1 rounded-full transition-all ${passwordStrength >= level ? strengthColors[level] : strengthColors[0]}`} />
 ))}
 </div>
 <span className={`text-[12px] font-medium ${passwordStrength === 1 ? 'text-red-500' : passwordStrength === 2 ? 'text-yellow-500' : passwordStrength === 3 ? 'text-green-500' : ''}`}>
 {strengthLabels[passwordStrength]}
 </span>
 </div>
 )}
 </div>
 <Input
 label="Confirm New Password"
 type="password"
 value={confirmPassword}
 onChange={(e) => setConfirmPassword(e.target.value)}
 placeholder="Confirm new password"
 error={confirmPassword && newPassword !== confirmPassword ? 'Passwords do not match' : undefined}
 />
 </div>
 <div className="mt-4">
 <Button
 variant="primary"
 onClick={() => pwMutation.mutate()}
 isLoading={pwMutation.isPending}
 disabled={!currentPassword || !newPassword || newPassword !== confirmPassword}
 >
 Change Password
 </Button>
 </div>
 </Card>

 {/* Security / MFA Section */}
 <Card accent="security">
 <h2 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-4">Security</h2>
 <p className="text-[13px] text-[var(--color-text-tertiary)] mb-4">
 Protect your account with two-factor authentication using an authenticator app (TOTP) or a passkey (fingerprint, face recognition, security key).
 </p>

 <div className="space-y-3 mb-4">
 {/* TOTP Status */}
 <div className="flex items-center justify-between p-3 bg-[var(--color-surface-secondary)] rounded-lg">
 <div className="flex items-center gap-3">
 <div className={`w-8 h-8 rounded-full flex items-center justify-center ${mfaStatus?.totpEnabled ? 'bg-green-500/10' : 'bg-[var(--color-surface-tertiary)]'}`}>
 <svg className={`w-4 h-4 ${mfaStatus?.totpEnabled ? 'text-green-400' : 'text-[var(--color-text-tertiary)]'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
 </svg>
 </div>
 <div>
 <p className="text-[14px] font-medium text-[var(--color-text-primary)]">Authenticator App (TOTP)</p>
 <p className="text-[12px] text-[var(--color-text-tertiary)]">
 {mfaStatus?.totpEnabled ? `Enabled \u00B7 ${mfaStatus.recoveryCodeCount} recovery codes` : 'Not configured'}
 </p>
 </div>
 </div>
 <span className={`text-[12px] font-medium px-2 py-1 rounded-full ${mfaStatus?.totpEnabled ? 'bg-green-500/10 text-green-400' : 'bg-[var(--color-surface-tertiary)] text-[var(--color-text-tertiary)]'}`}>
 {mfaStatus?.totpEnabled ? 'Active' : 'Off'}
 </span>
 </div>

 {/* Passkey Status */}
 <div className="flex items-center justify-between p-3 bg-[var(--color-surface-secondary)] rounded-lg">
 <div className="flex items-center gap-3">
 <div className={`w-8 h-8 rounded-full flex items-center justify-center ${mfaStatus?.webauthnEnabled ? 'bg-green-500/10' : 'bg-[var(--color-surface-tertiary)]'}`}>
 <svg className={`w-4 h-4 ${mfaStatus?.webauthnEnabled ? 'text-green-400' : 'text-[var(--color-text-tertiary)]'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
 </svg>
 </div>
 <div>
 <p className="text-[14px] font-medium text-[var(--color-text-primary)]">Passkeys</p>
 <p className="text-[12px] text-[var(--color-text-tertiary)]">
 {mfaStatus?.webauthnEnabled ? `${mfaStatus.webauthnCredentialCount} passkey${mfaStatus.webauthnCredentialCount !== 1 ? 's' : ''} registered` : 'Not configured'}
 </p>
 </div>
 </div>
 <span className={`text-[12px] font-medium px-2 py-1 rounded-full ${mfaStatus?.webauthnEnabled ? 'bg-green-500/10 text-green-400' : 'bg-[var(--color-surface-tertiary)] text-[var(--color-text-tertiary)]'}`}>
 {mfaStatus?.webauthnEnabled ? 'Active' : 'Off'}
 </span>
 </div>
 </div>

 <Button variant="primary" onClick={() => navigate('/security/mfa')}>
 Manage Two-Factor Authentication
 </Button>
 </Card>

 {/* Appearance Section */}
 <Card accent="security">
 <h2 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-4">Appearance</h2>

 {/* Dark/Light Mode */}
 <div className="flex items-center justify-between mb-6 pb-6 border-b border-[var(--color-border-default)]">
 <div>
 <p className="text-[15px] font-medium text-[var(--color-text-primary)]">Color Mode</p>
 <p className="text-[13px] text-[var(--color-text-tertiary)]">Switch between light and dark mode</p>
 </div>
 <button
 onClick={toggleTheme}
 className={`relative w-[52px] h-[28px] rounded-full transition-colors duration-200 ${
 isDark ? 'bg-indigo-500' : 'bg-[var(--color-surface-tertiary)]'
 }`}
 >
 <span
 className={`absolute top-[2px] left-[2px] w-[24px] h-[24px] rounded-full bg-[var(--color-surface-primary)] shadow transition-transform duration-200 ${
 isDark ? 'translate-x-[24px]' : ''
 }`}
 />
 </button>
 </div>

 {/* Theme Picker */}
 <div>
 <p className="text-[15px] font-medium text-[var(--color-text-primary)] mb-1">Dashboard Theme</p>
 <p className="text-[13px] text-[var(--color-text-tertiary)] mb-4">Choose a color theme for the interface</p>

 <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
 {Object.values(themes).map((theme) => {
 const isActive = currentTheme.id === theme.id;
 return (
 <button
 key={theme.id}
 onClick={() => setTheme(theme.id)}
 className={`text-left p-4 rounded-xl border-2 transition-all duration-200 ${
 isActive
 ? 'border-[var(--color-accent)] shadow-[var(--shadow-lg)]'
 : 'border-[var(--color-border-default)] hover:border-[var(--color-border-strong)] hover:shadow-[var(--shadow-md)]'
 }`}
 style={{ backgroundColor: 'var(--color-surface-primary)' }}
 >
 {/* Color swatches */}
 <div className="flex gap-1.5 mb-3">
 {theme.preview.map((color, i) => (
 <div
 key={i}
 className="w-6 h-6 rounded-full shadow-[var(--shadow-sm)]"
 style={{ backgroundColor: color }}
 />
 ))}
 </div>
 <div className="flex items-center gap-2">
 <p className="text-[15px] font-semibold text-[var(--color-text-primary)]">{theme.name}</p>
 {isActive && (
 <svg className="w-4 h-4 text-[var(--color-accent)]" fill="currentColor" viewBox="0 0 20 20">
 <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z" clipRule="evenodd" />
 </svg>
 )}
 </div>
 <p className="text-[12px] text-[var(--color-text-tertiary)] mt-0.5">{theme.description}</p>
 </button>
 );
 })}
 </div>
 </div>
 </Card>

 {/* Account Info */}
 <Card accent="security">
 <h2 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-4">Account Info</h2>
 <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[14px]">
 <div>
 <p className="text-[var(--color-text-tertiary)] mb-1">Telegram ID</p>
 <p className="font-medium text-[var(--color-text-primary)]">{user?.telegramId}</p>
 </div>
 <div>
 <p className="text-[var(--color-text-tertiary)] mb-1">Role</p>
 <p className="font-medium text-[var(--color-text-primary)]">{user?.isSuperAdmin ? 'Super Admin' : 'Admin'}</p>
 </div>
 <div>
 <p className="text-[var(--color-text-tertiary)] mb-1">Bots Assigned</p>
 <p className="font-medium text-[var(--color-text-primary)]">
 {user?.isSuperAdmin ? 'All (Super Admin)' : `${user?.botPermissions?.length || 0} bot(s)`}
 </p>
 </div>
 </div>
 </Card>
 </div>
 );
}
