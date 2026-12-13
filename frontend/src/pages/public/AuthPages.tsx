import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, Eye, EyeOff, Lock, Mail, Phone } from 'lucide-react';
import { FlipZoLogo } from '../../components/ui/FlipZoLogo';
import { useAuth } from '../../context/AuthContext';
import { api, getApiErrorMessage } from '../../lib/api';

const loginSchema = z.object({
  identifier: z.string().min(3, 'Enter your email or mobile number'),
  password: z.string().min(1, 'Password is required'),
});

const signupSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters'),
  email: z.string().email('Enter a valid email address'),
  phone: z.string().regex(/^[+]?[0-9]{10,15}$/, 'Enter a valid 10-15 digit mobile number'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .regex(/[A-Z]/, 'Include at least 1 uppercase letter')
    .regex(/[0-9]/, 'Include at least 1 number'),
  preferredMeetupArea: z.string().max(120).optional(),
});

export function LoginPage() {
  const { login, loginWithOtp } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [authTab, setAuthTab] = useState<'choose' | 'otp' | 'password'>('choose');
  const [showPwd, setShowPwd] = useState(false);
  const [error, setError] = useState('');

  // Rapido-style Mobile OTP state
  const [phoneInput, setPhoneInput] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [isNewUser, setIsNewUser] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [devOtpHint, setDevOtpHint] = useState('');
  const [otpBusy, setOtpBusy] = useState(false);
  const [resendTimer, setResendTimer] = useState(0);

  useEffect(() => {
    if (resendTimer <= 0) return;
    const t = setTimeout(() => setResendTimer((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendTimer]);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof loginSchema>>({
    resolver: zodResolver(loginSchema),
  });

  const from = (location.state as { from?: string } | null)?.from || '/app';

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const digits = phoneInput.replace(/\D/g, '');
    if (digits.length < 10) {
      setError('Enter a valid 10-digit mobile number.');
      return;
    }
    setOtpBusy(true);
    try {
      const res = await api.post('/auth/otp/send', { phone: phoneInput });
      setOtpSent(true);
      setIsNewUser(Boolean(res.data.data.isNewUser));
      setDevOtpHint(res.data.data.devOtp || '');
      setResendTimer(60);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setOtpBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (otpCode.trim().length !== 6) {
      setError('Enter the 6-digit OTP.');
      return;
    }
    if (isNewUser && newUserName.trim().length < 2) {
      setError('Enter your name to create your FlipZo profile.');
      return;
    }
    setOtpBusy(true);
    try {
      const user = await loginWithOtp({
        phone: phoneInput,
        otp: otpCode.trim(),
        name: isNewUser ? newUserName.trim() : undefined,
      });
      navigate(user.role === 'ADMIN' ? '/admin' : from, { replace: true });
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setOtpBusy(false);
    }
  };

  const onSubmit = async (values: z.infer<typeof loginSchema>) => {
    setError('');
    try {
      const user = await login(values.identifier, values.password);
      if (user.role === 'ADMIN' || user.role === 'SUPPORT') {
        navigate(from.startsWith('/admin') ? from : '/admin', { replace: true });
      } else {
        navigate(from, { replace: true });
      }
    } catch (err) {
      setError(getApiErrorMessage(err));
    }
  };

  return (
    <div className="w-full rounded-[2rem] border border-electric-100 bg-white px-6 py-7 shadow-card sm:p-8">
        <div className="text-center">
          <h1 className="text-[26px] font-extrabold leading-tight tracking-tight text-navy-900">
            Welcome to
            <br />
            FlipZo 👋
          </h1>
          <p className="mt-2 text-sm font-medium text-slate-500">
            {authTab === 'choose'
              ? 'Sign in to continue'
              : authTab === 'otp'
                ? 'Continue with Phone (OTP)'
                : 'Continue with Email'}
          </p>
        </div>

        {authTab !== 'choose' && (
          <button
            type="button"
            onClick={() => {
              setAuthTab('choose');
              setError('');
            }}
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-bold text-electric-700 hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All sign-in options
          </button>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
          >
            {error}
          </div>
        )}

        {authTab === 'choose' ? (
          <div className="mt-7 space-y-3.5">
            <button
              type="button"
              onClick={() => {
                setAuthTab('otp');
                setError('');
              }}
              className="flex w-full items-center gap-3.5 rounded-2xl border border-electric-100 bg-white px-5 py-4 text-left text-sm font-bold text-navy-900 shadow-soft transition hover:border-electric-300 hover:bg-electric-50/40"
            >
              <Phone className="h-5 w-5 text-navy-900" />
              <span>Continue with Phone (OTP)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthTab('password');
                setError('');
              }}
              className="flex w-full items-center gap-3.5 rounded-2xl border border-electric-100 bg-white px-5 py-4 text-left text-sm font-bold text-navy-900 shadow-soft transition hover:border-electric-300 hover:bg-electric-50/40"
            >
              <Mail className="h-5 w-5 text-navy-900" />
              <span>Continue with Email</span>
            </button>

            <div className="flex items-center gap-3 py-2 text-xs font-semibold text-slate-400">
              <span className="h-px flex-1 bg-slate-200" />
              <span>or</span>
              <span className="h-px flex-1 bg-slate-200" />
            </div>

            <p className="text-center text-sm font-medium text-slate-600">
              New here?{' '}
              <Link to="/signup" className="font-extrabold text-electric-600 hover:underline">
                Sign Up
              </Link>
            </p>
          </div>
        ) : authTab === 'otp' ? (
          !otpSent ? (
            <form onSubmit={handleSendOtp} className="mt-5 space-y-4">
              <div>
                <label className="block text-sm font-semibold text-navy-900">
                  Mobile Number
                </label>
                <div className="mt-1.5 flex items-center overflow-hidden rounded-2xl border border-slate-200 focus-within:border-electric-600">
                  <span className="border-r border-slate-200 bg-slate-50 px-3.5 py-3 text-sm font-bold text-navy-900">
                    +91
                  </span>
                  <input
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value.replace(/[^\d+]/g, '').slice(0, 13))}
                    placeholder="98765 43210"
                    className="w-full px-3.5 py-3 text-base font-bold tracking-wide text-navy-900 outline-none"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={otpBusy}
                className="w-full rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] py-3.5 text-sm font-extrabold text-white shadow-lg shadow-electric-600/25 transition active:scale-[0.99] hover:from-[#5B21B6] hover:to-[#6D28D9] disabled:opacity-60"
              >
                {otpBusy ? 'Sending OTP...' : 'Get Verification OTP'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="mt-5 space-y-4">
              <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs">
                <span className="font-semibold text-slate-700">OTP sent to {phoneInput}</span>
                <button
                  type="button"
                  onClick={() => {
                    setOtpSent(false);
                    setOtpCode('');
                    setDevOtpHint('');
                  }}
                  className="font-bold text-electric-600"
                >
                  Change
                </button>
              </div>

              {devOtpHint && (
                <div className="rounded-xl border border-electric-200 bg-electric-50 px-3.5 py-2.5 text-xs text-electric-700">
                  Local Dev Mode OTP: <strong className="text-sm tracking-widest">{devOtpHint}</strong>
                </div>
              )}

              <div>
                <label className="block text-sm font-semibold text-navy-900">
                  Enter 6-Digit OTP
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="• • • • • •"
                  className="mt-1.5 w-full rounded-2xl border border-slate-200 px-4 py-3 text-center text-2xl font-extrabold tracking-[0.4em] text-navy-900 outline-none focus:border-electric-600"
                />
              </div>

              {isNewUser && (
                <div>
                  <label className="block text-sm font-semibold text-navy-900">
                    Your Full Name (New Account)
                  </label>
                  <input
                    required
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                    placeholder="e.g. Rahul Verma"
                    className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-electric-600"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={otpBusy}
                className="w-full rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] py-3.5 text-sm font-extrabold text-white shadow-lg shadow-electric-600/25 transition active:scale-[0.99] hover:from-[#5B21B6] hover:to-[#6D28D9] disabled:opacity-60"
              >
                {otpBusy ? 'Verifying...' : isNewUser ? 'Verify & Create Account' : 'Verify & Continue'}
              </button>

              <div className="text-center text-xs text-slate-500">
                {resendTimer > 0 ? (
                  <span className="font-semibold text-fresh-700">
                    OTP sent · Resend OTP in 00:{String(resendTimer).padStart(2, '0')}
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={otpBusy || resendTimer > 0}
                    onClick={handleSendOtp}
                    className="font-bold text-electric-600 hover:underline disabled:opacity-50"
                  >
                    {otpBusy ? 'Sending OTP...' : 'Resend OTP'}
                  </button>
                )}
              </div>
            </form>
          )
        ) : (
          <>
            <form onSubmit={handleSubmit(onSubmit)} className="mt-5 space-y-4">
              <div>
                <label className="block text-sm font-semibold text-navy-900">
                  Email or Mobile Number
                </label>
                <input
                  {...register('identifier')}
                  type="text"
                  autoComplete="username"
                  placeholder="arjun@cashconnect.local"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-electric-600"
                />
                {errors.identifier && (
                  <p className="mt-1 text-xs text-rose-600">{errors.identifier.message}</p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-sm font-semibold text-navy-900">Password</label>
                  <Link
                    to="/forgot-password"
                    className="text-xs font-semibold text-electric-600 hover:underline"
                  >
                    Forgot password?
                  </Link>
                </div>
                <div className="relative mt-1.5">
                  <input
                    {...register('password')}
                    type={showPwd ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder="••••••••"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 pr-10 text-sm outline-none focus:border-electric-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd(!showPwd)}
                    className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600"
                    aria-label="Toggle password visibility"
                  >
                    {showPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {errors.password && (
                  <p className="mt-1 text-xs text-rose-600">{errors.password.message}</p>
                )}
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] py-3.5 text-sm font-extrabold text-white shadow-lg shadow-electric-600/25 transition hover:from-[#5B21B6] hover:to-[#6D28D9] disabled:opacity-60"
              >
                {isSubmitting ? 'Signing in...' : 'Sign In'}
              </button>
            </form>

            {/* Quick-fill helper for clearly labelled local dev seed accounts */}
            <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-600">
              <p className="font-bold text-navy-900">Local Seed Accounts (if seeded):</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {[
                  { label: 'User (Arjun)', email: 'arjun@cashconnect.local' },
                  { label: 'User (Priya)', email: 'priya@cashconnect.local' },
                  { label: 'Admin', email: 'admin@cashconnect.local' },
                ].map((acc) => (
                  <button
                    key={acc.email}
                    type="button"
                    onClick={() => {
                      setValue('identifier', acc.email);
                      setValue('password', 'CashConnect@2026');
                    }}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-semibold text-navy-900 hover:border-electric-500"
                  >
                    {acc.label}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {authTab !== 'choose' && (
          <p className="mt-6 text-center text-sm text-slate-600">
            New here?{' '}
            <Link to="/signup" className="font-extrabold text-electric-600 hover:underline">
              Sign Up
            </Link>
          </p>
        )}
    </div>
  );
}

export function SignupPage() {
  const { signup } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState('');

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof signupSchema>>({
    resolver: zodResolver(signupSchema),
  });

  const onSubmit = async (values: z.infer<typeof signupSchema>) => {
    setError('');
    try {
      await signup(values);
      navigate('/app', { replace: true });
    } catch (err) {
      setError(getApiErrorMessage(err));
    }
  };

  return (
    <div className="w-full rounded-3xl border-0 bg-white p-2 sm:border sm:border-slate-200 sm:p-8 sm:shadow-card">
      <FlipZoLogo size="md" />
        <h1 className="mt-4 text-xl font-extrabold text-navy-900">Create your FlipZo account</h1>
        <p className="mt-2 text-sm text-slate-600">
          Join FlipZo to match with nearby cash and UPI peers.
        </p>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4">
          <div>
            <label className="block text-sm font-semibold text-navy-900">Full Name</label>
            <input
              {...register('name')}
              placeholder="Aarav Sharma"
              className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-electric-600"
            />
            {errors.name && <p className="mt-1 text-xs text-rose-600">{errors.name.message}</p>}
          </div>

          <div>
            <label className="block text-sm font-semibold text-navy-900">Email Address</label>
            <input
              {...register('email')}
              type="email"
              placeholder="aarav@example.com"
              className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-electric-600"
            />
            {errors.email && <p className="mt-1 text-xs text-rose-600">{errors.email.message}</p>}
          </div>

          <div>
            <label className="block text-sm font-semibold text-navy-900">Mobile Number</label>
            <input
              {...register('phone')}
              type="tel"
              inputMode="tel"
              placeholder="+919876543210"
              className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-electric-600"
            />
            {errors.phone && <p className="mt-1 text-xs text-rose-600">{errors.phone.message}</p>}
          </div>

          <div>
            <label className="block text-sm font-semibold text-navy-900">
              Preferred Public Meetup Area (Optional)
            </label>
            <input
              {...register('preferredMeetupArea')}
              placeholder="e.g. Indiranagar Metro / MG Road"
              className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-electric-600"
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-navy-900">Password</label>
            <input
              {...register('password')}
              type="password"
              placeholder="Min 8 chars, 1 uppercase, 1 number"
              className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-electric-600"
            />
            {errors.password && (
              <p className="mt-1 text-xs text-rose-600">{errors.password.message}</p>
            )}
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full rounded-xl bg-electric-600 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-electric-700 disabled:opacity-60"
          >
            {isSubmitting ? 'Creating account...' : 'Create Account'}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-600">
          Already registered?{' '}
          <Link to="/login" className="font-bold text-electric-600 hover:underline">
            Sign in
          </Link>
        </p>
    </div>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [devToken, setDevToken] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.post('/auth/forgot-password', { email });
      setMessage(res.data.data.message);
      if (res.data.data.devResetToken) setDevToken(res.data.data.devResetToken);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full rounded-3xl border-0 bg-white p-2 sm:border sm:border-slate-200 sm:p-8 sm:shadow-card">
      <Lock className="h-8 w-8 text-electric-600" />
      <h1 className="mt-3 text-xl font-extrabold text-navy-900">Forgot password</h1>
      <p className="mt-1 text-sm text-slate-600">
        Enter your email to receive a password reset link.
      </p>
      {error && <p className="mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      {message && (
        <div className="mt-4 rounded-xl bg-fresh-50 p-3 text-sm text-fresh-600">
          <p>{message}</p>
          {devToken && (
            <Link
              to={`/reset-password?token=${devToken}`}
              className="mt-2 inline-block font-bold underline"
            >
              Open Dev Reset Link →
            </Link>
          )}
        </div>
      )}
      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        <input
          required
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-electric-600"
        />
        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-xl bg-electric-600 py-2.5 text-sm font-bold text-white"
        >
          {loading ? 'Sending...' : 'Send Reset Link'}
        </button>
      </form>
    </div>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [token, setToken] = useState(params.get('token') || '');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api.post('/auth/reset-password', { token, newPassword });
      setDone(true);
      setTimeout(() => navigate('/login'), 1500);
    } catch (err) {
      setError(getApiErrorMessage(err));
    }
  };

  return (
    <div className="w-full rounded-3xl border-0 bg-white p-2 sm:border sm:border-slate-200 sm:p-8 sm:shadow-card">
      <h1 className="text-xl font-extrabold text-navy-900">Set new password</h1>
      {error && <p className="mt-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      {done && (
        <p className="mt-3 rounded-xl bg-fresh-50 p-3 text-sm text-fresh-600">
          Password updated! Redirecting to login...
        </p>
      )}
      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        <input
          required
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="Reset token"
          className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
        />
        <input
          required
          type="password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          placeholder="New password (min 8 chars, 1 uppercase, 1 number)"
          className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
        />
        <button
          type="submit"
          className="w-full rounded-xl bg-electric-600 py-2.5 text-sm font-bold text-white"
        >
          Update Password
        </button>
      </form>
    </div>
  );
}
