import { useState, useRef, useEffect, useCallback } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { Button, Input } from '../components/ui';
import TotpVerifyModal from '../components/TotpVerifyModal';
import { checkAdmin, sendOtp, verifyOtpCode, registerAccount } from '../api/authApi';
import type { AdminBot } from '../api/authApi';

type LoginStep = 'telegram' | 'selectBot' | 'otp' | 'register' | 'login';

/**
 * Fake nginx default page - pixel-perfect replica.
 * Shown to unauthenticated visitors to disguise the dashboard.
 */
function NginxDecoy({ onReveal }: { onReveal: () => void }) {
 useEffect(() => {
  document.title = 'Welcome to nginx!';
 }, []);

 return (
  <div
   style={{
    fontFamily: 'Tahoma, Verdana, Arial, sans-serif',
    background: '#fff',
    color: '#000',
    margin: 0,
    padding: 0,
    minHeight: '100vh',
   }}
  >
   <div style={{ width: '35em', margin: '0 auto', padding: '0.5em 0' }}>
    <h1 style={{ fontSize: '1.5em', fontWeight: 'normal', margin: '0.67em 0' }}>Welcome to nginx!</h1>
    <p style={{ margin: '1em 0' }}>
     If you see this page, the nginx web server is successfully installed and
     working. Further configuration is required.
    </p>
    <p style={{ margin: '1em 0' }}>
     For online documentation and support please refer to{' '}
     <a href="http://nginx.org/" style={{ color: '#0000EE' }}>nginx.org</a>.<br />
     Commercial support is available at{' '}
     <a href="http://nginx.com/" style={{ color: '#0000EE' }}>nginx.com</a>.
    </p>
    <p style={{ margin: '1em 0' }}>
     <em>
      Thank you for using nginx
      <span
       onClick={onReveal}
       style={{ cursor: 'default' }}
       role="button"
       tabIndex={-1}
      >.</span>
     </em>
    </p>
   </div>
  </div>
 );
}

export default function LoginPage() {
 const { isAuthenticated, isLoading, loginWithCredentials, mfaRequired, mfaVerified, mfaMethods, verifyMfa } = useAuth();
 const { isDark } = useTheme();

 // Stealth mode: show fake nginx page unless hash is #login
 const [stealthMode, setStealthMode] = useState(() => {
  return !window.location.hash.includes('login');
 });

 // Listen for hash changes
 useEffect(() => {
  const handleHashChange = () => {
   setStealthMode(!window.location.hash.includes('login'));
  };
  window.addEventListener('hashchange', handleHashChange);
  return () => window.removeEventListener('hashchange', handleHashChange);
 }, []);

 // Keyboard shortcut: Ctrl+Shift+L to toggle
 useEffect(() => {
  const handleKeyDown = (e: KeyboardEvent) => {
   if (e.ctrlKey && e.shiftKey && e.key === 'L') {
    e.preventDefault();
    setStealthMode((prev) => {
     const next = !prev;
     window.location.hash = next ? '' : 'login';
     return next;
    });
   }
  };
  window.addEventListener('keydown', handleKeyDown);
  return () => window.removeEventListener('keydown', handleKeyDown);
 }, []);

 const revealLogin = useCallback(() => {
  window.location.hash = 'login';
  setStealthMode(false);
 }, []);

 // Step state
 const [step, setStep] = useState<LoginStep>('telegram');
 const [error, setError] = useState<string | null>(null);
 const [loading, setLoading] = useState(false);

 // Step 1: Telegram ID
 const [telegramId, setTelegramId] = useState('');

 // Step 2: Bot selection
 const [bots, setBots] = useState<AdminBot[]>([]);
 const [isRegistered, setIsRegistered] = useState(false);

 // Step 3: OTP
 const [otpDigits, setOtpDigits] = useState(['', '', '', '', '', '']);
 const [otpCountdown, setOtpCountdown] = useState(0);
 const [selectedBotId, setSelectedBotId] = useState('');
 const otpRefs = useRef<(HTMLInputElement | null)[]>([]);

 // Step 4: Register / Login
 const [username, setUsername] = useState('');
 const [password, setPassword] = useState('');
 const [confirmPassword, setConfirmPassword] = useState('');

 // MFA
 const [showMfaModal, setShowMfaModal] = useState(false);
 const [mfaError, setMfaError] = useState('');

 // OTP countdown timer
 useEffect(() => {
 if (otpCountdown <= 0) return;
 const timer = setInterval(() => setOtpCountdown((c) => c - 1), 1000);
 return () => clearInterval(timer);
 }, [otpCountdown]);

 // Step 1: Check admin status
 const handleCheckAdmin = async (e: React.FormEvent) => {
 e.preventDefault();
 const id = parseInt(telegramId.trim());
 if (isNaN(id)) {
 setError('Please enter a valid ID');
 return;
 }

 setLoading(true);
 setError(null);
 try {
 const result = await checkAdmin(id);
 if (!result.found || result.bots.length === 0) {
 setError('Access denied.');
 return;
 }
 setBots(result.bots);
 setIsRegistered(result.isRegistered);

 if (result.isRegistered) {
 setStep('login');
 } else {
 setStep('selectBot');
 }
 } catch (err: any) {
 setError(err.response?.data?.error || err.message || 'Request failed');
 } finally {
 setLoading(false);
 }
 };

 // Step 2: Select bot and send OTP
 const handleSelectBot = async (botId: string) => {
 setLoading(true);
 setError(null);
 setSelectedBotId(botId);
 try {
 const result = await sendOtp(parseInt(telegramId), botId);
 if (!result.sent) {
 setError(result.error || 'Failed to send code');
 return;
 }
 setOtpCountdown(300);
 setOtpDigits(['', '', '', '', '', '']);
 setStep('otp');
 } catch (err: any) {
 setError(err.response?.data?.error || err.message || 'Failed to send code');
 } finally {
 setLoading(false);
 }
 };

 // Step 3: Verify OTP
 const handleOtpChange = (index: number, value: string) => {
 if (!/^\d?$/.test(value)) return;
 const newDigits = [...otpDigits];
 newDigits[index] = value;
 setOtpDigits(newDigits);

 if (value && index < 5) {
 otpRefs.current[index + 1]?.focus();
 }

 if (newDigits.every((d) => d) && value) {
 handleVerifyOtp(newDigits.join(''));
 }
 };

 const handleOtpKeyDown = (index: number, e: React.KeyboardEvent) => {
 if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
 otpRefs.current[index - 1]?.focus();
 }
 };

 const handleVerifyOtp = async (code?: string) => {
 const otpCode = code || otpDigits.join('');
 if (otpCode.length !== 6) {
 setError('Please enter all 6 digits');
 return;
 }

 setLoading(true);
 setError(null);
 try {
 const result = await verifyOtpCode(parseInt(telegramId), otpCode);
 if (!result.verified) {
 setError(result.error || 'Invalid code');
 setOtpDigits(['', '', '', '', '', '']);
 otpRefs.current[0]?.focus();
 return;
 }
 setIsRegistered(result.isRegistered);
 setStep(result.isRegistered ? 'login' : 'register');
 } catch (err: any) {
 setError(err.response?.data?.error || err.message || 'Verification failed');
 setOtpDigits(['', '', '', '', '', '']);
 otpRefs.current[0]?.focus();
 } finally {
 setLoading(false);
 }
 };

 const handleResendOtp = async () => {
 if (otpCountdown > 240) return;
 await handleSelectBot(selectedBotId);
 };

 // Step 4a: Register
 const handleRegister = async (e: React.FormEvent) => {
 e.preventDefault();
 if (username.length < 3) {
 setError('Username must be at least 3 characters');
 return;
 }
 if (password.length < 8) {
 setError('Password must be at least 8 characters');
 return;
 }
 if (password !== confirmPassword) {
 setError('Passwords do not match');
 return;
 }

 setLoading(true);
 setError(null);
 try {
 const result = await registerAccount(username, password);
 if (result.success) {
 window.location.href = '/dashboard';
 } else {
 setError(result.error || 'Registration failed');
 }
 } catch (err: any) {
 setError(err.response?.data?.error || err.message || 'Registration failed');
 } finally {
 setLoading(false);
 }
 };

 // Step 4b: Login with credentials
 const handleLogin = async (e: React.FormEvent) => {
 e.preventDefault();
 setLoading(true);
 setError(null);
 try {
 const result = await loginWithCredentials(username, password);
 if (result.mfaRequired) {
 setShowMfaModal(true);
 }
 } catch (err: any) {
 setError(err.message || 'Login failed');
 } finally {
 setLoading(false);
 }
 };

 // MFA handlers
 const handleMfaVerify = async (code?: string, isRecoveryCode?: boolean, webauthnResponse?: any) => {
 setMfaError('');
 try {
 if (webauthnResponse) {
 await verifyMfa(undefined, undefined, webauthnResponse);
 } else {
 await verifyMfa(isRecoveryCode ? '' : code, isRecoveryCode ? code : undefined);
 }
 setShowMfaModal(false);
 } catch (err: any) {
 setMfaError(err.message || 'Verification failed');
 throw err;
 }
 };

 // Loading state — minimal, no branding
 if (isLoading) {
 return (
 <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: isDark ? '#111' : '#fff' }}>
 <div className="spinner" />
 </div>
 );
 }

 const needsMfaVerification = mfaRequired && !mfaVerified;
 if (isAuthenticated && !needsMfaVerification) {
 return <Navigate to="/dashboard" replace />;
 }

 // Show fake nginx page in stealth mode
 if (stealthMode && !isAuthenticated) {
 return <NginxDecoy onReveal={revealLogin} />;
 }

 // --- Glass login UI ---
 const formContainerStyle: React.CSSProperties = {
  minHeight: '100vh',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'linear-gradient(135deg, #08071a 0%, #0e0d24 50%, #08071a 100%)',
  padding: '1rem',
 };

 const cardStyle: React.CSSProperties = {
  width: '100%',
  maxWidth: '400px',
  padding: '2rem',
  borderRadius: '16px',
  background: 'rgba(255, 255, 255, 0.03)',
  border: '1px solid rgba(255, 255, 255, 0.06)',
  backdropFilter: 'blur(12px)',
  boxShadow: '0 4px 16px rgba(0, 0, 0, 0.15), 0 0 0 1px rgba(255, 255, 255, 0.02) inset',
 };

 const headingStyle: React.CSSProperties = {
  fontSize: '1.25rem',
  fontWeight: 600,
  marginBottom: '0.5rem',
  color: '#f1f5f9',
 };

 const subStyle: React.CSSProperties = {
  fontSize: '0.875rem',
  color: '#64748b',
  marginBottom: '1.5rem',
 };

 const passwordStrength = password.length === 0 ? 0 : password.length < 8 ? 1 : password.length < 12 ? 2 : 3;
 const strengthColors = ['bg-[var(--color-surface-tertiary)]', 'bg-red-500', 'bg-yellow-500', 'bg-green-500'];
 const strengthLabels = ['', 'Weak', 'Good', 'Strong'];

 return (
 <div style={formContainerStyle}>
 <div style={cardStyle}>

 {/* Error display */}
 {error && (
 <div style={{ padding: '0.75rem', marginBottom: '1rem', borderRadius: '8px', backgroundColor: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', color: '#fca5a5', fontSize: '0.875rem' }}>
 {error}
 </div>
 )}

 {/* Step 1: ID */}
 {step === 'telegram' && (
 <div>
 <h2 style={headingStyle}>Sign In</h2>
 <p style={subStyle}>Enter your ID to continue</p>

 <form onSubmit={handleCheckAdmin} className="space-y-4">
 <Input
 label="ID"
 value={telegramId}
 onChange={(e) => setTelegramId(e.target.value)}
 placeholder="Enter your ID"
 disabled={loading}
 className="!py-2.5"
 />
 <Button type="submit" variant="primary" size="lg" isLoading={loading} className="w-full">
 Continue
 </Button>
 </form>
 </div>
 )}

 {/* Step 2: Select Bot */}
 {step === 'selectBot' && (
 <div>
 <h2 style={headingStyle}>Select Instance</h2>
 <p style={subStyle}>Choose verification channel</p>

 <div className="space-y-2">
 {bots.map((bot) => (
 <button
 key={bot.botId}
 onClick={() => handleSelectBot(bot.botId)}
 disabled={loading}
 className="w-full text-left p-3 rounded-xl transition-colors hover:bg-white/[0.05]"
 style={{
  background: 'rgba(255,255,255,0.03)',
  border: '1px solid rgba(255,255,255,0.08)',
  color: '#e2e8f0',
 }}
 >
 <span className="font-medium text-sm">{bot.botName}</span>
 </button>
 ))}
 </div>

 <button onClick={() => { setStep('telegram'); setError(null); }} className="mt-3 text-sm" style={{ color: '#64748b' }}>
 Back
 </button>
 </div>
 )}

 {/* Step 3: OTP Verification */}
 {step === 'otp' && (
 <div>
 <h2 style={headingStyle}>Verification</h2>
 <p style={subStyle}>Enter the 6-digit code</p>

 <div className="flex gap-2 justify-center mb-4">
 {otpDigits.map((digit, i) => (
 <input
 key={i}
 ref={(el) => { otpRefs.current[i] = el; }}
 type="text"
 inputMode="numeric"
 maxLength={1}
 value={digit}
 onChange={(e) => handleOtpChange(i, e.target.value)}
 onKeyDown={(e) => handleOtpKeyDown(i, e)}
 className="w-10 h-12 text-center text-lg font-mono rounded border focus:outline-none focus:border-blue-500"
 style={{
  backgroundColor: isDark ? '#222' : '#fff',
  borderColor: digit ? (isDark ? '#555' : '#999') : (isDark ? '#333' : '#ddd'),
  color: isDark ? '#eee' : '#222',
 }}
 disabled={loading}
 />
 ))}
 </div>

 {otpCountdown > 0 && (
 <p className="text-center text-xs mb-3" style={{ color: '#4b5563' }}>
 Expires in {Math.floor(otpCountdown / 60)}:{String(otpCountdown % 60).padStart(2, '0')}
 </p>
 )}

 <div className="flex justify-center gap-4 text-sm">
 <button onClick={handleResendOtp} disabled={otpCountdown > 240} className="hover:underline disabled:opacity-50" style={{ color: '#64748b' }}>
 Resend
 </button>
 <button onClick={() => { setStep('selectBot'); setError(null); }} style={{ color: '#4b5563' }}>
 Back
 </button>
 </div>
 </div>
 )}

 {/* Step 4a: Register */}
 {step === 'register' && (
 <div>
 <h2 style={headingStyle}>Create Account</h2>
 <p style={subStyle}>Set up your credentials</p>

 <form onSubmit={handleRegister} className="space-y-4">
 <Input
 label="Username"
 value={username}
 onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, ''))}
 placeholder="Username"
 helperText="3-30 characters"
 disabled={loading}
 className="!py-2.5"
 />

 <div>
 <Input
 label="Password"
 type="password"
 value={password}
 onChange={(e) => setPassword(e.target.value)}
 placeholder="Password"
 disabled={loading}
 className="!py-2.5"
 />
 {password && (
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
 label="Confirm Password"
 type="password"
 value={confirmPassword}
 onChange={(e) => setConfirmPassword(e.target.value)}
 placeholder="Confirm password"
 error={confirmPassword && password !== confirmPassword ? 'Passwords do not match' : undefined}
 disabled={loading}
 className="!py-2.5"
 />

 <Button type="submit" variant="primary" size="lg" isLoading={loading} className="w-full">
 Create Account
 </Button>
 </form>
 </div>
 )}

 {/* Step 4b: Login */}
 {step === 'login' && (
 <div>
 <h2 style={headingStyle}>Sign In</h2>
 <p style={subStyle}>Enter your credentials</p>

 <form onSubmit={handleLogin} className="space-y-4">
 <Input
 label="Username"
 value={username}
 onChange={(e) => setUsername(e.target.value)}
 placeholder="Username"
 disabled={loading}
 className="!py-2.5"
 />

 <Input
 label="Password"
 type="password"
 value={password}
 onChange={(e) => setPassword(e.target.value)}
 placeholder="Password"
 disabled={loading}
 className="!py-2.5"
 />

 <Button type="submit" variant="primary" size="lg" isLoading={loading} className="w-full">
 Sign In
 </Button>
 </form>

 {!isRegistered && (
 <button onClick={() => { setStep('telegram'); setError(null); }} className="mt-3 block mx-auto text-sm" style={{ color: '#64748b' }}>
 Back
 </button>
 )}
 </div>
 )}
 </div>

 {/* MFA Verification Modal */}
 <TotpVerifyModal
 isOpen={showMfaModal || (mfaRequired && !mfaVerified)}
 onVerify={handleMfaVerify}
 onCancel={() => { setShowMfaModal(false); window.location.reload(); }}
 error={mfaError}
 mfaMethods={mfaMethods || undefined}
 />
 </div>
 );
}
