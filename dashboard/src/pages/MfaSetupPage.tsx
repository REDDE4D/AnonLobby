// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState, useEffect } from 'react';
import {
  getMfaStatus,
  startMfaSetup,
  completeMfaSetup,
  disableMfa,
  regenerateMfaRecoveryCodes,
  getWebAuthnCredentials,
  getWebAuthnRegistrationOptions,
  verifyWebAuthnRegistration,
} from '../api/client';
import type { WebAuthnCredentialInfo } from '../api/client';
import { startRegistration } from '@simplewebauthn/browser';
import { PageHeader } from '../components/ui';

type SetupStep = 'status' | 'qr' | 'verify' | 'recovery' | 'disable';

export function MfaSetupPage() {
 const [step, setStep] = useState<SetupStep>('status');
 const [isLoading, setIsLoading] = useState(true);
 const [error, setError] = useState('');

 // MFA status
 const [totpEnabled, setTotpEnabled] = useState(false);
 const [webauthnEnabled, setWebauthnEnabled] = useState(false);
 const [recoveryCodeCount, setRecoveryCodeCount] = useState(0);

 // Passkey list
 const [passkeys, setPasskeys] = useState<WebAuthnCredentialInfo[]>([]);
 const [passkeyLoading, setPasskeyLoading] = useState(false);
 const [passkeyError, setPasskeyError] = useState('');
 const [newPasskeyName, setNewPasskeyName] = useState('');
 const [showNamePrompt, setShowNamePrompt] = useState(false);
 const [pendingPasskeyResponse, setPendingPasskeyResponse] = useState<any>(null);

 // Setup flow
 const [qrCode, setQrCode] = useState('');
 const [manualEntry, setManualEntry] = useState('');
 const [verifyCode, setVerifyCode] = useState('');
 const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);

 // Disable flow
 const [disableCode, setDisableCode] = useState('');

 useEffect(() => {
 loadMfaStatus();
 }, []);

 const loadMfaStatus = async () => {
 try {
 setIsLoading(true);
 const status = await getMfaStatus();
 setTotpEnabled(status.totpEnabled);
 setWebauthnEnabled(status.webauthnEnabled);
 setRecoveryCodeCount(status.recoveryCodeCount);

 if (status.webauthnEnabled) {
   const { credentials } = await getWebAuthnCredentials();
   setPasskeys(credentials);
 }
 } catch (err: any) {
 setError(err.message || 'Failed to load MFA status');
 } finally {
 setIsLoading(false);
 }
 };

 const loadPasskeys = async () => {
 try {
   const { credentials } = await getWebAuthnCredentials();
   setPasskeys(credentials);
 } catch {
   // non-critical
 }
 };

 // TOTP handlers
 const handleStartSetup = async () => {
 try {
 setError('');
 setIsLoading(true);
 const setup = await startMfaSetup();
 setQrCode(setup.qrCode);
 setManualEntry(setup.manualEntry);
 setStep('qr');
 } catch (err: any) {
 setError(err.message || 'Failed to start MFA setup');
 } finally {
 setIsLoading(false);
 }
 };

 const handleVerifySetup = async (e: React.FormEvent) => {
 e.preventDefault();
 if (!/^\d{6}$/.test(verifyCode)) {
 setError('Please enter a 6-digit code');
 return;
 }

 try {
 setError('');
 setIsLoading(true);
 const result = await completeMfaSetup(verifyCode);
 setRecoveryCodes(result.recoveryCodes);
 setStep('recovery');
 setTotpEnabled(true);
 } catch (err: any) {
 setError(err.message || 'Verification failed. Please try again.');
 } finally {
 setIsLoading(false);
 }
 };

 const handleDisableMfa = async (e: React.FormEvent) => {
 e.preventDefault();
 if (!/^\d{6}$/.test(disableCode)) {
 setError('Please enter a 6-digit code');
 return;
 }

 try {
 setError('');
 setIsLoading(true);
 await disableMfa(disableCode);
 setTotpEnabled(false);
 setStep('status');
 setDisableCode('');
 } catch (err: any) {
 setError(err.message || 'Failed to disable MFA');
 } finally {
 setIsLoading(false);
 }
 };

 const handleRegenerateRecoveryCodes = async () => {
 const code = prompt('Enter your current 6-digit code to regenerate recovery codes:');
 if (!code || !/^\d{6}$/.test(code)) {
 setError('Invalid code format');
 return;
 }

 try {
 setError('');
 setIsLoading(true);
 const result = await regenerateMfaRecoveryCodes(code);
 setRecoveryCodes(result.recoveryCodes);
 setStep('recovery');
 } catch (err: any) {
 setError(err.message || 'Failed to regenerate recovery codes');
 } finally {
 setIsLoading(false);
 }
 };

 const copyRecoveryCodes = () => {
 navigator.clipboard.writeText(recoveryCodes.join('\n'));
 };

 // Passkey handlers
 const handleAddPasskey = async () => {
  setPasskeyError('');
  setPasskeyLoading(true);

  try {
   const options = await getWebAuthnRegistrationOptions();
   const attResp = await startRegistration({ optionsJSON: options });

   // Store the response and ask for a name
   setPendingPasskeyResponse(attResp);
   setNewPasskeyName('');
   setShowNamePrompt(true);
  } catch (err: any) {
   if (err.name === 'InvalidStateError') {
    setPasskeyError('This authenticator is already registered.');
   } else if (err.name === 'NotAllowedError') {
    setPasskeyError('Passkey registration was cancelled.');
   } else {
    setPasskeyError(err.message || 'Failed to register passkey');
   }
  } finally {
   setPasskeyLoading(false);
  }
 };

 const handleCompletePasskeyRegistration = async () => {
  if (!pendingPasskeyResponse) return;
  setPasskeyLoading(true);
  setPasskeyError('');

  try {
   await verifyWebAuthnRegistration(
    pendingPasskeyResponse,
    newPasskeyName.trim() || 'Passkey',
   );
   setShowNamePrompt(false);
   setPendingPasskeyResponse(null);
   setWebauthnEnabled(true);
   await loadPasskeys();
  } catch (err: any) {
   setPasskeyError(err.message || 'Failed to save passkey');
  } finally {
   setPasskeyLoading(false);
  }
 };

 const handleDeletePasskey = async (credentialId: string, name: string) => {
  if (!confirm(`Remove passkey "${name}"? This action cannot be undone.`)) return;
  setPasskeyError('');

  try {
   const { api } = await import('../api/apiBase');
   await api.delete(`/mfa/webauthn/credentials/${encodeURIComponent(credentialId)}`);
   const updated = passkeys.filter(p => p._id !== credentialId);
   setPasskeys(updated);
   if (updated.length === 0) setWebauthnEnabled(false);
  } catch (err: any) {
   setPasskeyError(err.message || 'Failed to delete passkey');
  }
 };

 const handleRenamePasskey = async (credentialId: string) => {
  const newName = prompt('Enter new name for this passkey:');
  if (!newName?.trim()) return;

  try {
   const { api } = await import('../api/apiBase');
   await api.put(`/mfa/webauthn/credentials/${encodeURIComponent(credentialId)}`, {
    friendlyName: newName.trim(),
   });
   setPasskeys(passkeys.map(p =>
    p._id === credentialId ? { ...p, friendlyName: newName.trim() } : p
   ));
  } catch (err: any) {
   setPasskeyError(err.message || 'Failed to rename passkey');
  }
 };

 if (isLoading && step === 'status') {
 return (
 <div className="flex items-center justify-center py-24">
 <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
 </div>
 );
 }

 return (
 <div className="space-y-6">
 <PageHeader title="Two-Factor Authentication" description="Manage your authentication methods" accentColor="var(--color-section-security)" />

 <div className="glass-panel rounded-lg shadow-[var(--shadow-lg)] p-6">

 {error && (
 <div className="mb-4 p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-sm">
 {error}
 </div>
 )}

 {/* Status View */}
 {step === 'status' && (
 <div className="space-y-6">
 {/* TOTP Section */}
 <div>
 <h3 className="text-sm font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider mb-3">Authenticator App (TOTP)</h3>

 {totpEnabled ? (
 <div>
 <div className="flex items-center gap-3 mb-4">
 <div className="w-10 h-10 bg-green-500/10 rounded-full flex items-center justify-center">
 <svg className="w-6 h-6 text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
 </svg>
 </div>
 <div>
 <p className="font-medium text-[var(--color-text-primary)]">TOTP enabled</p>
 <p className="text-sm text-[var(--color-text-secondary)]">
 {recoveryCodeCount} recovery codes remaining
 </p>
 </div>
 </div>

 <div className="space-y-3">
 <button
 onClick={handleRegenerateRecoveryCodes}
 className="w-full px-4 py-2 border border-[var(--color-border-strong)] text-[var(--color-text-primary)] rounded-lg hover:bg-[var(--color-surface-secondary)] transition-colors"
 >
 Regenerate Recovery Codes
 </button>
 <button
 onClick={() => setStep('disable')}
 className="w-full px-4 py-2 border border-red-500/40 text-red-400 rounded-lg hover:bg-red-500/10 transition-colors"
 >
 Disable TOTP
 </button>
 </div>
 </div>
 ) : (
 <div>
 <p className="text-[var(--color-text-secondary)] mb-4">
 Use an authenticator app like Google Authenticator or Authy to generate time-based codes.
 </p>
 <button
 onClick={handleStartSetup}
 disabled={isLoading}
 className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
 >
 {isLoading ? 'Loading...' : 'Enable TOTP'}
 </button>
 </div>
 )}
 </div>

 {/* Divider */}
 <hr className="border-[var(--color-border-primary)]" />

 {/* Passkeys Section */}
 <div>
 <h3 className="text-sm font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider mb-3">Passkeys / Security Keys</h3>

 {passkeyError && (
  <div className="mb-3 p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-sm">
   {passkeyError}
  </div>
 )}

 {/* Name prompt after registration */}
 {showNamePrompt && (
  <div className="mb-4 p-4 bg-blue-500/10 border border-blue-500/30 rounded-lg">
   <p className="font-medium text-[var(--color-text-primary)] mb-2">Name your passkey</p>
   <input
    type="text"
    value={newPasskeyName}
    onChange={(e) => setNewPasskeyName(e.target.value.slice(0, 50))}
    placeholder='e.g. "MacBook Touch ID"'
    className="w-full px-3 py-2 mb-3 border border-white/[0.08] rounded-lg bg-white/[0.04] text-[var(--color-text-primary)] focus:ring-2 focus:ring-blue-500"
    autoFocus
    onKeyDown={(e) => e.key === 'Enter' && handleCompletePasskeyRegistration()}
   />
   <div className="flex gap-2">
    <button
     onClick={() => { setShowNamePrompt(false); setPendingPasskeyResponse(null); }}
     className="flex-1 px-3 py-2 border border-[var(--color-border-strong)] text-[var(--color-text-primary)] rounded-lg hover:bg-[var(--color-surface-secondary)]"
    >
     Cancel
    </button>
    <button
     onClick={handleCompletePasskeyRegistration}
     disabled={passkeyLoading}
     className="flex-1 px-3 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
    >
     {passkeyLoading ? 'Saving...' : 'Save'}
    </button>
   </div>
  </div>
 )}

 {passkeys.length > 0 ? (
  <div className="space-y-2 mb-4">
   {passkeys.map((pk) => (
    <div key={pk._id} className="flex items-center justify-between p-3 bg-[var(--color-surface-secondary)] rounded-lg">
     <div className="flex items-center gap-3 min-w-0">
      <div className="w-8 h-8 bg-indigo-500/10 rounded-full flex items-center justify-center flex-shrink-0">
       <svg className="w-4 h-4 text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
       </svg>
      </div>
      <div className="min-w-0">
       <p className="font-medium text-[var(--color-text-primary)] truncate">{pk.friendlyName}</p>
       <p className="text-xs text-[var(--color-text-secondary)]">
        {pk.backedUp ? 'Synced' : 'Device-bound'}
        {pk.lastUsedAt ? ` \u00B7 Last used ${new Date(pk.lastUsedAt).toLocaleDateString()}` : ''}
       </p>
      </div>
     </div>
     <div className="flex items-center gap-1 flex-shrink-0">
      <button
       onClick={() => handleRenamePasskey(pk._id)}
       className="p-1.5 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] rounded"
       title="Rename"
      >
       <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
       </svg>
      </button>
      <button
       onClick={() => handleDeletePasskey(pk._id, pk.friendlyName)}
       className="p-1.5 text-red-500 hover:text-red-600 rounded"
       title="Remove"
      >
       <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
       </svg>
      </button>
     </div>
    </div>
   ))}
  </div>
 ) : (
  <p className="text-[var(--color-text-secondary)] mb-4">
   Use fingerprint, face recognition, or a hardware security key to authenticate. Passkeys are phishing-resistant and don't require a separate app.
  </p>
 )}

 <button
  onClick={handleAddPasskey}
  disabled={passkeyLoading || showNamePrompt}
  className="w-full px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors disabled:opacity-50"
 >
  {passkeyLoading ? 'Registering...' : 'Add Passkey'}
 </button>
 </div>
 </div>
 )}

 {/* QR Code Step */}
 {step === 'qr' && (
 <div>
 <p className="text-[var(--color-text-secondary)] mb-4">
 Scan this QR code with your authenticator app:
 </p>

 <div className="flex justify-center mb-4">
 <img src={qrCode} alt="QR Code" className="w-48 h-48" />
 </div>

 <div className="mb-4">
 <p className="text-sm text-[var(--color-text-secondary)] mb-2">
 Or enter this code manually:
 </p>
 <code className="block p-3 bg-[var(--color-surface-tertiary)] rounded text-center font-mono text-sm break-all">
 {manualEntry}
 </code>
 </div>

 <button
 onClick={() => setStep('verify')}
 className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
 >
 Continue
 </button>
 </div>
 )}

 {/* Verify Step */}
 {step === 'verify' && (
 <form onSubmit={handleVerifySetup}>
 <p className="text-[var(--color-text-secondary)] mb-4">
 Enter the 6-digit code from your authenticator app to verify setup:
 </p>

 <input
 type="text"
 value={verifyCode}
 onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
 placeholder="000000"
 className="w-full px-4 py-3 mb-4 text-center text-2xl tracking-widest font-mono border border-white/[0.08] rounded-lg bg-white/[0.04] text-[var(--color-text-primary)] focus:ring-2 focus:ring-indigo-500"
 autoFocus
 inputMode="numeric"
 />

 <div className="flex gap-3">
 <button
 type="button"
 onClick={() => setStep('qr')}
 className="flex-1 px-4 py-2 border border-[var(--color-border-strong)] text-[var(--color-text-primary)] rounded-lg hover:bg-[var(--color-surface-secondary)]"
 >
 Back
 </button>
 <button
 type="submit"
 disabled={isLoading || verifyCode.length !== 6}
 className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
 >
 {isLoading ? 'Verifying...' : 'Verify'}
 </button>
 </div>
 </form>
 )}

 {/* Recovery Codes Step */}
 {step === 'recovery' && (
 <div>
 <div className="flex items-center gap-3 mb-4">
 <div className="w-10 h-10 bg-green-500/10 rounded-full flex items-center justify-center">
 <svg className="w-6 h-6 text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
 </svg>
 </div>
 <p className="font-medium text-[var(--color-text-primary)]">2FA enabled successfully!</p>
 </div>

 <div className="mb-4 p-4 bg-yellow-500/10 border border-yellow-500/30 rounded-lg">
 <p className="font-medium text-yellow-300 mb-2">
 Save your recovery codes
 </p>
 <p className="text-sm text-yellow-300 mb-3">
 Store these codes in a safe place. You can use them to access your account if you lose your authenticator.
 </p>
 <div className="grid grid-cols-2 gap-2 mb-3">
 {recoveryCodes.map((code, i) => (
 <code key={i} className="p-2 bg-white/[0.04] rounded text-sm font-mono text-center">
 {code}
 </code>
 ))}
 </div>
 <button
 onClick={copyRecoveryCodes}
 className="w-full px-3 py-2 text-sm bg-yellow-500/15 text-yellow-300 rounded hover:bg-yellow-200 hover:bg-yellow-500/30"
 >
 Copy all codes
 </button>
 </div>

 <button
 onClick={() => {
 setStep('status');
 setRecoveryCodes([]);
 loadMfaStatus();
 }}
 className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
 >
 Done
 </button>
 </div>
 )}

 {/* Disable Step */}
 {step === 'disable' && (
 <form onSubmit={handleDisableMfa}>
 <div className="mb-4 p-4 bg-red-500/10 border border-red-500/30 rounded-lg">
 <p className="font-medium text-red-300 mb-2">
 Warning
 </p>
 <p className="text-sm text-red-300">
 Disabling TOTP will remove authenticator app verification.
 {webauthnEnabled && ' Your passkeys will remain active.'}
 </p>
 </div>

 <p className="text-[var(--color-text-secondary)] mb-4">
 Enter your current 6-digit code to disable TOTP:
 </p>

 <input
 type="text"
 value={disableCode}
 onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
 placeholder="000000"
 className="w-full px-4 py-3 mb-4 text-center text-2xl tracking-widest font-mono border border-white/[0.08] rounded-lg bg-white/[0.04] text-[var(--color-text-primary)] focus:ring-2 focus:ring-indigo-500"
 autoFocus
 inputMode="numeric"
 />

 <div className="flex gap-3">
 <button
 type="button"
 onClick={() => {
 setStep('status');
 setDisableCode('');
 }}
 className="flex-1 px-4 py-2 border border-[var(--color-border-strong)] text-[var(--color-text-primary)] rounded-lg hover:bg-[var(--color-surface-secondary)]"
 >
 Cancel
 </button>
 <button
 type="submit"
 disabled={isLoading || disableCode.length !== 6}
 className="flex-1 px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50"
 >
 {isLoading ? 'Disabling...' : 'Disable TOTP'}
 </button>
 </div>
 </form>
 )}
 </div>
 </div>
 );
}

export default MfaSetupPage;
