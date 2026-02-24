import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { getMfaStatus, startMfaSetup, completeMfaSetup, disableMfa, regenerateMfaRecoveryCodes } from '../api/client';

type SetupStep = 'status' | 'qr' | 'verify' | 'recovery' | 'disable';

export function MfaSetupPage() {
  const navigate = useNavigate();

  const [step, setStep] = useState<SetupStep>('status');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  // MFA status
  const [mfaEnabled, setMfaEnabled] = useState(false);
  const [recoveryCodeCount, setRecoveryCodeCount] = useState(0);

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
      setMfaEnabled(status.enabled);
      setRecoveryCodeCount(status.recoveryCodeCount);
    } catch (err: any) {
      setError(err.message || 'Failed to load MFA status');
    } finally {
      setIsLoading(false);
    }
  };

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
      setMfaEnabled(true);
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
      setMfaEnabled(false);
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

  if (isLoading && step === 'status') {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 py-12 px-4">
      <div className="max-w-lg mx-auto">
        <button
          onClick={() => navigate(-1)}
          className="mb-6 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white flex items-center gap-2"
        >
          <span>&larr;</span> Back
        </button>

        <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-6">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-6">
            Two-Factor Authentication
          </h1>

          {error && (
            <div className="mb-4 p-3 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-lg text-red-600 dark:text-red-400 text-sm">
              {error}
            </div>
          )}

          {/* Status View */}
          {step === 'status' && (
            <div>
              {mfaEnabled ? (
                <div>
                  <div className="flex items-center gap-3 mb-4">
                    <div className="w-10 h-10 bg-green-100 dark:bg-green-900/30 rounded-full flex items-center justify-center">
                      <svg className="w-6 h-6 text-green-600 dark:text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                      </svg>
                    </div>
                    <div>
                      <p className="font-medium text-gray-900 dark:text-white">2FA is enabled</p>
                      <p className="text-sm text-gray-500 dark:text-gray-400">
                        {recoveryCodeCount} recovery codes remaining
                      </p>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <button
                      onClick={handleRegenerateRecoveryCodes}
                      className="w-full px-4 py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
                    >
                      Regenerate Recovery Codes
                    </button>
                    <button
                      onClick={() => setStep('disable')}
                      className="w-full px-4 py-2 border border-red-300 dark:border-red-600 text-red-600 dark:text-red-400 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                    >
                      Disable 2FA
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <p className="text-gray-600 dark:text-gray-400 mb-6">
                    Add an extra layer of security to your account by enabling two-factor authentication.
                    You'll need an authenticator app like Google Authenticator or Authy.
                  </p>
                  <button
                    onClick={handleStartSetup}
                    disabled={isLoading}
                    className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
                  >
                    {isLoading ? 'Loading...' : 'Enable 2FA'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* QR Code Step */}
          {step === 'qr' && (
            <div>
              <p className="text-gray-600 dark:text-gray-400 mb-4">
                Scan this QR code with your authenticator app:
              </p>

              <div className="flex justify-center mb-4">
                <img src={qrCode} alt="QR Code" className="w-48 h-48" />
              </div>

              <div className="mb-4">
                <p className="text-sm text-gray-500 dark:text-gray-400 mb-2">
                  Or enter this code manually:
                </p>
                <code className="block p-3 bg-gray-100 dark:bg-gray-700 rounded text-center font-mono text-sm break-all">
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
              <p className="text-gray-600 dark:text-gray-400 mb-4">
                Enter the 6-digit code from your authenticator app to verify setup:
              </p>

              <input
                type="text"
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                className="w-full px-4 py-3 mb-4 text-center text-2xl tracking-widest font-mono border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500"
                autoFocus
                inputMode="numeric"
              />

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setStep('qr')}
                  className="flex-1 px-4 py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700"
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
                <div className="w-10 h-10 bg-green-100 dark:bg-green-900/30 rounded-full flex items-center justify-center">
                  <svg className="w-6 h-6 text-green-600 dark:text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                </div>
                <p className="font-medium text-gray-900 dark:text-white">2FA enabled successfully!</p>
              </div>

              <div className="mb-4 p-4 bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-800 rounded-lg">
                <p className="font-medium text-yellow-800 dark:text-yellow-200 mb-2">
                  Save your recovery codes
                </p>
                <p className="text-sm text-yellow-700 dark:text-yellow-300 mb-3">
                  Store these codes in a safe place. You can use them to access your account if you lose your authenticator.
                </p>
                <div className="grid grid-cols-2 gap-2 mb-3">
                  {recoveryCodes.map((code, i) => (
                    <code key={i} className="p-2 bg-white dark:bg-gray-800 rounded text-sm font-mono text-center">
                      {code}
                    </code>
                  ))}
                </div>
                <button
                  onClick={copyRecoveryCodes}
                  className="w-full px-3 py-2 text-sm bg-yellow-100 dark:bg-yellow-800 text-yellow-800 dark:text-yellow-200 rounded hover:bg-yellow-200 dark:hover:bg-yellow-700"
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
              <div className="mb-4 p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg">
                <p className="font-medium text-red-800 dark:text-red-200 mb-2">
                  Warning
                </p>
                <p className="text-sm text-red-700 dark:text-red-300">
                  Disabling 2FA will make your account less secure.
                </p>
              </div>

              <p className="text-gray-600 dark:text-gray-400 mb-4">
                Enter your current 6-digit code to disable 2FA:
              </p>

              <input
                type="text"
                value={disableCode}
                onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                className="w-full px-4 py-3 mb-4 text-center text-2xl tracking-widest font-mono border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500"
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
                  className="flex-1 px-4 py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isLoading || disableCode.length !== 6}
                  className="flex-1 px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50"
                >
                  {isLoading ? 'Disabling...' : 'Disable 2FA'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export default MfaSetupPage;
