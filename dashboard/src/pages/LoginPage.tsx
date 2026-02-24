import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import TotpVerifyModal from '../components/TotpVerifyModal';

export default function LoginPage() {
  const { isAuthenticated, isLoading, loginLocal, mfaRequired, mfaVerified, verifyMfa } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const [error, setError] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [telegramId, setTelegramId] = useState('');
  const [showMfaModal, setShowMfaModal] = useState(false);
  const [mfaError, setMfaError] = useState('');

  const handleLocalLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!telegramId.trim()) {
      setError('Please enter your Telegram ID');
      return;
    }

    setIsLoggingIn(true);
    setError(null);
    try {
      const result = await loginLocal(telegramId.trim());
      if (result.mfaRequired) {
        setShowMfaModal(true);
      }
    } catch (err: any) {
      setError(err.message || 'Login failed');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleMfaVerify = async (code: string, isRecoveryCode?: boolean) => {
    setMfaError('');
    try {
      if (isRecoveryCode) {
        await verifyMfa('', code);
      } else {
        await verifyMfa(code);
      }
      setShowMfaModal(false);
    } catch (err: any) {
      setMfaError(err.message || 'Verification failed');
      throw err;
    }
  };

  const handleMfaCancel = () => {
    setShowMfaModal(false);
    // Reset auth state since MFA was cancelled
    window.location.reload();
  };

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f5f5f7] dark:bg-black">
        <div className="text-center animate-fade-in">
          <div className="w-16 h-16 mx-auto mb-4">
            <div className="w-full h-full rounded-2xl bg-gradient-to-br from-blue-500 to-blue-600 flex items-center justify-center shadow-lg shadow-blue-500/25 animate-pulse">
              <svg className="w-9 h-9 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
              </svg>
            </div>
          </div>
          <p className="text-gray-500 dark:text-gray-400 text-[15px] font-medium">Loading...</p>
        </div>
      </div>
    );
  }

  // If MFA is required but not verified, show the modal
  const needsMfaVerification = mfaRequired && !mfaVerified;

  if (isAuthenticated && !needsMfaVerification) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#f5f5f7] dark:bg-black relative overflow-hidden">
      {/* Background decoration */}
      <div className="absolute inset-0 overflow-hidden">
        <div className="absolute -top-1/2 -right-1/2 w-full h-full bg-gradient-to-br from-blue-500/20 to-purple-500/20 blur-3xl rounded-full" />
        <div className="absolute -bottom-1/2 -left-1/2 w-full h-full bg-gradient-to-br from-purple-500/20 to-pink-500/20 blur-3xl rounded-full" />
      </div>

      {/* Theme toggle */}
      <button
        onClick={toggleTheme}
        className="absolute top-6 right-6 p-3 rounded-xl bg-white/80 dark:bg-white/10 backdrop-blur-sm border border-black/[0.04] dark:border-white/[0.08] shadow-sm hover:shadow-md transition-all duration-200 z-10"
        aria-label="Toggle theme"
      >
        {isDark ? (
          <svg className="w-5 h-5 text-gray-700 dark:text-gray-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" />
          </svg>
        ) : (
          <svg className="w-5 h-5 text-gray-700 dark:text-gray-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M21.752 15.002A9.718 9.718 0 0118 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 009.002-5.998z" />
          </svg>
        )}
      </button>

      <div className="relative z-10 w-full max-w-md mx-4 animate-fade-in">
        <div className="bg-white/80 dark:bg-[#1c1c1e]/80 backdrop-blur-xl rounded-3xl border border-black/[0.04] dark:border-white/[0.08] shadow-2xl p-8">
          {/* Logo */}
          <div className="text-center mb-8">
            <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-gradient-to-br from-blue-500 to-blue-600 flex items-center justify-center shadow-lg shadow-blue-500/25">
              <svg className="w-9 h-9 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
              </svg>
            </div>
            <h1 className="text-2xl md:text-[28px] font-semibold text-gray-900 dark:text-white tracking-tight">AnonLobby</h1>
            <p className="text-[15px] text-gray-500 dark:text-gray-400 mt-1">Admin Dashboard</p>
          </div>

          <div className="space-y-6">
            <div className="text-center">
              <p className="text-[15px] text-gray-600 dark:text-gray-400">
                Sign in with your Telegram ID to access the dashboard.
              </p>
              <p className="text-[13px] text-gray-500 dark:text-gray-500 mt-2">
                Only moderators and administrators can access this dashboard.
              </p>
            </div>

            {error && (
              <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 text-center">
                <p className="text-red-600 dark:text-red-400 text-[14px] font-medium">{error}</p>
              </div>
            )}

            <form onSubmit={handleLocalLogin} className="space-y-4">
              <div>
                <label htmlFor="telegramId" className="block text-[13px] font-medium text-gray-700 dark:text-gray-300 mb-2">
                  Telegram ID
                </label>
                <input
                  type="text"
                  id="telegramId"
                  value={telegramId}
                  onChange={(e) => setTelegramId(e.target.value)}
                  placeholder="Enter your Telegram ID"
                  className="w-full px-4 py-3 text-[15px] bg-gray-100 dark:bg-white/5 border-0 rounded-xl text-gray-900 dark:text-white placeholder-gray-400 focus:ring-2 focus:ring-blue-500 focus:outline-none transition-all"
                  disabled={isLoggingIn}
                />
                <p className="mt-2 text-[12px] text-gray-500 dark:text-gray-500">
                  You can get your Telegram ID from @userinfobot
                </p>
              </div>

              <button
                type="submit"
                disabled={isLoggingIn}
                className="w-full bg-blue-500 text-white py-3 px-4 rounded-xl text-[15px] font-semibold hover:bg-blue-600 focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 dark:focus:ring-offset-[#1c1c1e] disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200 shadow-lg shadow-blue-500/25"
              >
                {isLoggingIn ? (
                  <span className="flex items-center justify-center gap-2">
                    <div className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                    Signing in...
                  </span>
                ) : (
                  'Sign In'
                )}
              </button>
            </form>

            <div className="pt-4 border-t border-gray-200 dark:border-white/[0.08]">
              <p className="text-center text-[12px] text-gray-500 dark:text-gray-500 leading-relaxed">
                By logging in, you agree to use this dashboard responsibly and in
                accordance with the moderation guidelines.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* MFA Verification Modal */}
      <TotpVerifyModal
        isOpen={showMfaModal || needsMfaVerification}
        onVerify={handleMfaVerify}
        onCancel={handleMfaCancel}
        error={mfaError}
      />
    </div>
  );
}
