import React, { useState, useRef, useEffect } from 'react';

interface TotpVerifyModalProps {
  isOpen: boolean;
  onVerify: (code: string, isRecoveryCode?: boolean) => Promise<void>;
  onCancel: () => void;
  error?: string;
}

export function TotpVerifyModal({ isOpen, onVerify, onCancel, error }: TotpVerifyModalProps) {
  const [code, setCode] = useState('');
  const [isRecoveryMode, setIsRecoveryMode] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [localError, setLocalError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen && inputRef.current) {
      inputRef.current.focus();
    }
  }, [isOpen, isRecoveryMode]);

  useEffect(() => {
    if (!isOpen) {
      setCode('');
      setLocalError('');
      setIsRecoveryMode(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError('');

    if (!code.trim()) {
      setLocalError('Please enter a code');
      return;
    }

    // Validate TOTP format (6 digits)
    if (!isRecoveryMode && !/^\d{6}$/.test(code)) {
      setLocalError('TOTP code must be 6 digits');
      return;
    }

    setIsLoading(true);
    try {
      await onVerify(code, isRecoveryMode);
    } catch (err: any) {
      setLocalError(err.message || 'Verification failed');
    } finally {
      setIsLoading(false);
    }
  };

  const displayError = error || localError;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50">
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 w-full max-w-md mx-4">
        <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-4">
          {isRecoveryMode ? 'Enter Recovery Code' : 'Two-Factor Authentication'}
        </h2>

        <p className="text-gray-600 dark:text-gray-400 mb-4">
          {isRecoveryMode
            ? 'Enter one of your recovery codes to sign in.'
            : 'Enter the 6-digit code from your authenticator app.'}
        </p>

        <form onSubmit={handleSubmit}>
          <div className="mb-4">
            <input
              ref={inputRef}
              type={isRecoveryMode ? 'text' : 'text'}
              value={code}
              onChange={(e) => {
                const value = e.target.value;
                if (isRecoveryMode) {
                  setCode(value.toUpperCase());
                } else {
                  // Only allow digits for TOTP
                  setCode(value.replace(/\D/g, '').slice(0, 6));
                }
              }}
              placeholder={isRecoveryMode ? 'XXXX-XXXX' : '000000'}
              className="w-full px-4 py-3 text-center text-2xl tracking-widest font-mono border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              autoComplete="one-time-code"
              inputMode={isRecoveryMode ? 'text' : 'numeric'}
              disabled={isLoading}
            />
          </div>

          {displayError && (
            <div className="mb-4 p-3 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-lg text-red-600 dark:text-red-400 text-sm">
              {displayError}
            </div>
          )}

          <div className="flex gap-3">
            <button
              type="button"
              onClick={onCancel}
              disabled={isLoading}
              className="flex-1 px-4 py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors disabled:opacity-50"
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

        <div className="mt-4 text-center">
          <button
            type="button"
            onClick={() => {
              setIsRecoveryMode(!isRecoveryMode);
              setCode('');
              setLocalError('');
            }}
            className="text-sm text-blue-600 dark:text-blue-400 hover:underline"
          >
            {isRecoveryMode
              ? 'Use authenticator app instead'
              : "Can't access your authenticator? Use a recovery code"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default TotpVerifyModal;
