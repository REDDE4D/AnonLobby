// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React, { useState, useRef, useEffect } from 'react';
import { startAuthentication } from '@simplewebauthn/browser';
import { getWebAuthnAuthOptions } from '../api/authApi';

type MfaMode = 'totp' | 'recovery' | 'passkey';

interface TotpVerifyModalProps {
 isOpen: boolean;
 onVerify: (code?: string, isRecoveryCode?: boolean, webauthnResponse?: any) => Promise<void>;
 onCancel: () => void;
 error?: string;
 /** Which MFA methods the user has enabled */
 mfaMethods?: { totp: boolean; webauthn: boolean };
}

export function TotpVerifyModal({ isOpen, onVerify, onCancel, error, mfaMethods }: TotpVerifyModalProps) {
 const hasTotp = mfaMethods?.totp !== false; // default true for backward compat
 const hasWebauthn = mfaMethods?.webauthn === true;

 const defaultMode: MfaMode = hasWebauthn ? 'passkey' : 'totp';

 const [code, setCode] = useState('');
 const [mode, setMode] = useState<MfaMode>(defaultMode);
 const [isLoading, setIsLoading] = useState(false);
 const [localError, setLocalError] = useState('');
 const inputRef = useRef<HTMLInputElement>(null);

 useEffect(() => {
 if (isOpen && inputRef.current && mode !== 'passkey') {
 inputRef.current.focus();
 }
 }, [isOpen, mode]);

 useEffect(() => {
 if (!isOpen) {
 setCode('');
 setLocalError('');
 setMode(defaultMode);
 }
 }, [isOpen, defaultMode]);

 // Auto-trigger passkey when modal opens in passkey mode
 useEffect(() => {
  if (isOpen && mode === 'passkey' && hasWebauthn && !isLoading) {
   handlePasskeyAuth();
  }
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [isOpen, mode]);

 if (!isOpen) return null;

 const handleSubmit = async (e: React.FormEvent) => {
 e.preventDefault();
 setLocalError('');

 if (mode === 'passkey') {
  await handlePasskeyAuth();
  return;
 }

 if (!code.trim()) {
 setLocalError('Please enter a code');
 return;
 }

 if (mode === 'totp' && !/^\d{6}$/.test(code)) {
 setLocalError('TOTP code must be 6 digits');
 return;
 }

 setIsLoading(true);
 try {
 await onVerify(code, mode === 'recovery');
 } catch (err: any) {
 setLocalError(err.message || 'Verification failed');
 } finally {
 setIsLoading(false);
 }
 };

 const handlePasskeyAuth = async () => {
  setLocalError('');
  setIsLoading(true);

  try {
   const options = await getWebAuthnAuthOptions();
   const authResp = await startAuthentication({ optionsJSON: options });
   await onVerify(undefined, false, authResp);
  } catch (err: any) {
   if (err.name === 'NotAllowedError') {
    setLocalError('Passkey authentication was cancelled.');
   } else {
    setLocalError(err.message || 'Passkey authentication failed');
   }
  } finally {
   setIsLoading(false);
  }
 };

 const switchMode = (newMode: MfaMode) => {
  setMode(newMode);
  setCode('');
  setLocalError('');
 };

 const displayError = error || localError;

 return (
 <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50">
 <div className="bg-[var(--color-surface-primary)] rounded-lg shadow-[var(--shadow-xl)] p-6 w-full max-w-md mx-4">
 <h2 className="text-xl font-semibold text-[var(--color-text-primary)] mb-4">
 {mode === 'passkey' ? 'Passkey Authentication' : mode === 'recovery' ? 'Enter Recovery Code' : 'Two-Factor Authentication'}
 </h2>

 {mode === 'passkey' ? (
  <div>
   <p className="text-[var(--color-text-secondary)] mb-4">
    {isLoading
     ? 'Follow the prompts from your browser or device to authenticate...'
     : 'Use your passkey (fingerprint, face recognition, or security key) to verify your identity.'}
   </p>

   {displayError && (
    <div className="mb-4 p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-sm">
     {displayError}
    </div>
   )}

   <div className="flex gap-3 mb-4">
    <button
     type="button"
     onClick={onCancel}
     disabled={isLoading}
     className="flex-1 px-4 py-2 border border-[var(--color-border-strong)] text-[var(--color-text-primary)] rounded-lg hover:bg-[var(--color-surface-secondary)] transition-colors disabled:opacity-50"
    >
     Cancel
    </button>
    <button
     type="button"
     onClick={handlePasskeyAuth}
     disabled={isLoading}
     className="flex-1 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors disabled:opacity-50"
    >
     {isLoading ? 'Verifying...' : 'Retry'}
    </button>
   </div>
  </div>
 ) : (
  <div>
   <p className="text-[var(--color-text-secondary)] mb-4">
    {mode === 'recovery'
     ? 'Enter one of your recovery codes to sign in.'
     : 'Enter the 6-digit code from your authenticator app.'}
   </p>

   <form onSubmit={handleSubmit}>
    <div className="mb-4">
     <input
      ref={inputRef}
      type="text"
      value={code}
      onChange={(e) => {
       const value = e.target.value;
       if (mode === 'recovery') {
        setCode(value.toUpperCase());
       } else {
        setCode(value.replace(/\D/g, '').slice(0, 6));
       }
      }}
      placeholder={mode === 'recovery' ? 'XXXX-XXXX' : '000000'}
      className="w-full px-4 py-3 text-center text-2xl tracking-widest font-mono border border-white/[0.08] rounded-lg bg-white/[0.04] text-[var(--color-text-primary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
      autoComplete="one-time-code"
      inputMode={mode === 'recovery' ? 'text' : 'numeric'}
      disabled={isLoading}
     />
    </div>

    {displayError && (
     <div className="mb-4 p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-sm">
      {displayError}
     </div>
    )}

    <div className="flex gap-3">
     <button
      type="button"
      onClick={onCancel}
      disabled={isLoading}
      className="flex-1 px-4 py-2 border border-[var(--color-border-strong)] text-[var(--color-text-primary)] rounded-lg hover:bg-[var(--color-surface-secondary)] transition-colors disabled:opacity-50"
     >
      Cancel
     </button>
     <button
      type="submit"
      disabled={isLoading || !code.trim()}
      className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
     >
      {isLoading ? 'Verifying...' : 'Verify'}
     </button>
    </div>
   </form>
  </div>
 )}

 {/* Mode switcher links */}
 <div className="mt-4 text-center space-y-1">
  {mode !== 'passkey' && hasWebauthn && (
   <button
    type="button"
    onClick={() => switchMode('passkey')}
    className="block w-full text-sm text-indigo-400 hover:underline"
   >
    Use a passkey instead
   </button>
  )}
  {mode !== 'totp' && hasTotp && (
   <button
    type="button"
    onClick={() => switchMode('totp')}
    className="block w-full text-sm text-blue-400 hover:underline"
   >
    Use authenticator app instead
   </button>
  )}
  {mode !== 'recovery' && (
   <button
    type="button"
    onClick={() => switchMode('recovery')}
    className="block w-full text-sm text-[var(--color-text-secondary)] hover:underline"
   >
    Use a recovery code
   </button>
  )}
 </div>
 </div>
 </div>
 );
}

export default TotpVerifyModal;
