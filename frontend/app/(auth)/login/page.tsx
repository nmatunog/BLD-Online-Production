'use client';

import { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { Eye, EyeOff, QrCode, ArrowLeft, Sparkles } from 'lucide-react';
import { authService } from '@/services/auth.service';
import { toast } from 'sonner';
import ChatbotSignUp, { ChatbotSignUpHandle } from '@/components/chatbot/ChatbotSignUp';
import { normalizePhoneNumber } from '@/utils/phone.util';
import { parseAuthError } from '@/utils/error-handler';
import { ThemeToggle } from '@/components/theme-toggle';
import { QRScanner, qrUtils } from '@/lib/qr-scanner-service';
import {
  extractCardToken,
  resolveCardScan,
  UNKNOWN_CARD_MESSAGE,
} from '@/lib/card-scan';
import { deviceMemory } from '@/lib/device-memory';
import { postLoginPathFromSearch } from '@/lib/safe-return-path';
import type { AuthResult } from '@/types/api.types';

const QR_LOGIN_REGION_ID = 'qr-reader-login';

const LOGIN_FAILED_MESSAGE =
  'Email/mobile or password is wrong. Try again, or tap Forgot password.';

const fieldClass =
  'w-full min-h-12 rounded-xl border-2 border-slate-200 bg-white px-4 py-3 text-lg outline-none transition-all placeholder:text-slate-400 focus:border-rose-700 focus:ring-2 focus:ring-rose-700/20 disabled:opacity-50';

export default function LoginPage() {
  const router = useRouter();
  const chatbotRef = useRef<ChatbotSignUpHandle>(null);

  const [showPassword, setShowPassword] = useState(false);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [qrLoginStep, setQrLoginStep] = useState<'idle' | 'scanning' | 'password'>('idle');
  const [qrScannedCommunityId, setQrScannedCommunityId] = useState<string | null>(null);
  const [qrScannedName, setQrScannedName] = useState<string | null>(null);
  const [qrLoginPassword, setQrLoginPassword] = useState('');
  const [qrLoginShowPassword, setQrLoginShowPassword] = useState(false);
  const [cameraStatus, setCameraStatus] = useState<'idle' | 'checking' | 'available' | 'unavailable'>(
    'idle',
  );
  const qrScannerRef = useRef<QRScanner | null>(null);

  useEffect(() => {
    if (qrLoginStep !== 'scanning') {
      setCameraStatus('idle');
      return;
    }
    let mounted = true;
    const start = async () => {
      setCameraStatus('checking');
      let available = false;
      try {
        available = await QRScanner.isCameraAvailable();
      } catch {
        available = false;
      }
      if (!mounted) return;
      if (!available) {
        setCameraStatus('unavailable');
        return;
      }
      await new Promise((r) => setTimeout(r, 100));
      const element = document.getElementById(QR_LOGIN_REGION_ID);
      if (!element || !mounted) return;
      try {
        qrScannerRef.current = new QRScanner(
          QR_LOGIN_REGION_ID,
          handleQrScanSuccess,
          () => {},
          { continuousMode: false, scanCooldown: 2000 }
        );
        await qrScannerRef.current.start();
        if (mounted) setCameraStatus('available');
      } catch (err) {
        console.error('QR scanner start failed:', err);
        if (mounted) setCameraStatus('unavailable');
      }
    };
    start();
    return () => {
      mounted = false;
      if (qrScannerRef.current) {
        qrScannerRef.current.stop().catch(() => {});
        qrScannerRef.current = null;
      }
    };
  }, [qrLoginStep]);

  const handleQrScanSuccess = async (decodedText: string) => {
    let memberData: { communityId: string; name?: string } | null = null;
    const cardToken = extractCardToken(decodedText);
    if (cardToken) {
      try {
        const card = await resolveCardScan(cardToken);
        if (card.kind !== 'member') {
          toast.error(card.kind === 'revoked' ? 'Card revoked' : 'Card not found', {
            description: card.kind === 'revoked' ? 'This ID card has been revoked.' : UNKNOWN_CARD_MESSAGE,
          });
          return;
        }
        memberData = { communityId: card.communityId, name: card.name };
      } catch {
        toast.error('Could not read this ID card', { description: 'Please try again.' });
        return;
      }
    } else {
      memberData = qrUtils.extractMemberData(decodedText);
    }
    if (!memberData?.communityId) {
      toast.error('Invalid QR code', { description: 'Please scan your member QR code.' });
      return;
    }
    if (qrScannerRef.current) {
      qrScannerRef.current.stop().catch(() => {});
      qrScannerRef.current = null;
    }
    setQrScannedCommunityId(memberData.communityId);
    setQrScannedName(memberData.name ?? null);
    setQrLoginStep('password');
    setQrLoginPassword('');
    setFormError(null);
  };

  const resetQrLogin = () => {
    setQrLoginStep('idle');
    setQrScannedCommunityId(null);
    setQrScannedName(null);
    setQrLoginPassword('');
    setFormError(null);
    if (qrScannerRef.current) {
      qrScannerRef.current.stop().catch(() => {});
      qrScannerRef.current = null;
    }
  };

  const rememberMemberAfterLogin = async (result: AuthResult) => {
    if (!result.member?.communityId) return;
    const { membersService } = await import('@/services/members.service');
    try {
      const memberProfile = await membersService.getMe();
      if (memberProfile?.id) {
        deviceMemory.rememberMember({
          communityId: result.member.communityId,
          memberId: memberProfile.id,
          firstName: result.member.firstName,
          lastName: result.member.lastName,
          nickname: result.member.nickname,
        });
      }
    } catch (error) {
      console.error('Failed to remember member after login:', error);
    }
  };

  const showLoginFailure = (error: unknown) => {
    const parsed = parseAuthError(error);
    const message =
      parsed.type === 'password' || parsed.type === 'validation'
        ? LOGIN_FAILED_MESSAGE
        : parsed.message;
    setFormError(message);
    toast.error(parsed.title, { description: message, duration: 8000 });
  };

  const submitQrLogin = async () => {
    if (!qrScannedCommunityId || !qrLoginPassword.trim()) {
      setFormError('Enter your account password.');
      toast.error('Password required', { description: 'Enter your account password.' });
      return;
    }
    if (qrLoginPassword.length < 6) {
      setFormError('Password must be at least 6 characters.');
      toast.error('Invalid password', { description: 'Password must be at least 6 characters.' });
      return;
    }
    setIsLoading(true);
    setFormError(null);
    try {
      const result = await authService.loginByQr({
        communityId: qrScannedCommunityId,
        password: qrLoginPassword,
      });
      await rememberMemberAfterLogin(result);
      toast.success('Signed in', { description: 'Continuing…' });
      router.push(postLoginPathFromSearch(window.location.search));
    } catch (error) {
      showLoginFailure(error);
    } finally {
      setIsLoading(false);
    }
  };

  const detectInputType = (value: string): 'email' | 'phone' | null => {
    if (!value || value.trim().length === 0) return null;
    if (value.includes('@')) return 'email';
    const digitsOnly = value.replace(/\D/g, '');
    if (digitsOnly.length >= 10) return 'phone';
    return 'phone';
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    const inputType = detectInputType(identifier);
    if (!inputType) {
      setFormError('Please enter your email or mobile number.');
      toast.error('Input required', { description: 'Please enter your email or mobile number.' });
      return;
    }

    const loginData: { email?: string; phone?: string; password: string } = { password };
    if (inputType === 'email') {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(identifier.trim())) {
        setFormError('Please enter a valid email address.');
        toast.error('Invalid email', { description: 'Please enter a valid email address.' });
        return;
      }
      loginData.email = identifier.trim().toLowerCase();
    } else {
      const normalizedPhone = normalizePhoneNumber(identifier);
      if (!normalizedPhone) {
        setFormError('Please enter a valid Philippine mobile number (e.g., 09123456789).');
        toast.error('Invalid mobile number', {
          description: 'Please enter a valid Philippine mobile number (e.g., 09123456789).',
        });
        return;
      }
      loginData.phone = normalizedPhone;
    }

    if (password.length < 6) {
      setFormError('Password must be at least 6 characters.');
      toast.error('Invalid password', { description: 'Password must be at least 6 characters.' });
      return;
    }

    setIsLoading(true);
    setFormError(null);
    try {
      const result = await authService.login(loginData);
      await rememberMemberAfterLogin(result);
      toast.success('Signed in', { description: 'Continuing…' });
      router.push(postLoginPathFromSearch(window.location.search));
    } catch (error) {
      showLoginFailure(error);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="relative flex min-h-screen min-h-[100dvh] flex-col items-center justify-center bg-slate-50 p-3 font-sans text-slate-800 sm:p-4">
      <div className="fixed top-4 right-4 z-50">
        <ThemeToggle />
      </div>

      <div className="relative flex w-full max-w-md flex-col overflow-y-auto rounded-3xl border border-slate-100 bg-white shadow-xl shadow-slate-200/60">
        <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden rounded-3xl" aria-hidden="true">
          <div
            className="absolute inset-0 bg-center bg-no-repeat opacity-[0.08] dark:opacity-[0.06]"
            style={{
              backgroundImage: 'url(/logo-watermark.png)',
              backgroundSize: 'min(72%, 260px)',
            }}
          />
        </div>

        <div className="relative z-10 px-6 pb-8 pt-8 text-center">
          <Image
            src="/bld-logo.png"
            alt="BLD Cebu"
            width={72}
            height={72}
            priority
            className="mx-auto object-contain"
          />
          <h1 className="mt-4 text-[1.75rem] font-bold leading-tight tracking-tight text-slate-900 md:text-[2rem]">
            BLD Cebu
          </h1>
          <p className="mt-1 text-lg text-slate-600">Sign in</p>
        </div>

        <div className="relative z-10 px-6 pb-8">
          {qrLoginStep === 'scanning' && (
            <div className="space-y-4">
              <p className="text-center text-lg text-slate-700">
                Scan your member QR code (from your profile or ID card)
              </p>
              <div
                id={QR_LOGIN_REGION_ID}
                className="min-h-[200px] overflow-hidden rounded-xl bg-slate-100"
              />
              {cameraStatus === 'unavailable' && (
                <p className="text-center text-lg text-slate-700">
                  This device has no camera, or camera access was blocked.
                </p>
              )}
              <button
                type="button"
                onClick={resetQrLogin}
                className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-slate-300 text-lg font-semibold text-slate-800 hover:bg-slate-50"
              >
                <ArrowLeft size={20} aria-hidden />
                Back to sign in
              </button>
            </div>
          )}

          {qrLoginStep === 'password' && qrScannedCommunityId && (
            <div className="space-y-4">
              <p className="text-center text-lg text-slate-700">
                Member:{' '}
                <span className="font-mono font-semibold">{qrScannedCommunityId}</span>
                {qrScannedName ? (
                  <span className="mt-1 block text-base text-slate-600">{qrScannedName}</span>
                ) : null}
              </p>
              <div>
                <label htmlFor="qrPassword" className="mb-1.5 block text-lg font-semibold text-slate-800">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="qrPassword"
                    type={qrLoginShowPassword ? 'text' : 'password'}
                    value={qrLoginPassword}
                    onChange={(e) => setQrLoginPassword(e.target.value)}
                    placeholder="Enter password"
                    className={`${fieldClass} pr-24`}
                    disabled={isLoading}
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    onClick={() => setQrLoginShowPassword(!qrLoginShowPassword)}
                    className="absolute right-2 top-1/2 inline-flex min-h-12 min-w-12 -translate-y-1/2 items-center justify-center px-3 text-lg font-semibold text-rose-800 hover:underline"
                  >
                    {qrLoginShowPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>
              {formError ? (
                <p role="alert" className="text-lg text-red-700">
                  {formError}
                </p>
              ) : null}
              <button
                type="button"
                onClick={submitQrLogin}
                disabled={isLoading || qrLoginPassword.length < 6}
                className="inline-flex min-h-14 w-full items-center justify-center rounded-xl bg-rose-700 text-xl font-semibold text-white hover:bg-rose-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isLoading ? (
                  <span className="h-6 w-6 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                ) : (
                  'Sign in'
                )}
              </button>
              <button
                type="button"
                onClick={resetQrLogin}
                className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-slate-300 text-lg font-semibold text-slate-800 hover:bg-slate-50"
              >
                <ArrowLeft size={20} aria-hidden />
                Back
              </button>
            </div>
          )}

          {qrLoginStep === 'idle' && (
            <>
              <form onSubmit={handleSignIn} className="space-y-4">
                <div>
                  <label htmlFor="identifier" className="mb-1.5 block text-lg font-semibold text-slate-800">
                    Email or mobile number
                  </label>
                  <input
                    id="identifier"
                    type="text"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="Enter email or mobile number"
                    className={fieldClass}
                    disabled={isLoading}
                    autoComplete="username"
                  />
                </div>

                <div>
                  <label htmlFor="password" className="mb-1.5 block text-lg font-semibold text-slate-800">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter password"
                      className={`${fieldClass} pr-24`}
                      disabled={isLoading}
                      autoComplete="current-password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-2 top-1/2 inline-flex min-h-12 min-w-12 -translate-y-1/2 items-center justify-center gap-1 px-3 text-lg font-semibold text-rose-800 hover:underline"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>

                {formError ? (
                  <p role="alert" className="text-lg text-red-700">
                    {formError}
                  </p>
                ) : null}

                <button
                  type="submit"
                  disabled={isLoading}
                  className="inline-flex min-h-14 w-full items-center justify-center rounded-xl bg-rose-700 text-xl font-semibold text-white hover:bg-rose-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isLoading ? (
                    <span className="h-6 w-6 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  ) : (
                    'Sign in'
                  )}
                </button>
              </form>

              <div className="mt-4 text-center">
                <Link
                  href="/forgot-password"
                  className="inline-flex min-h-12 items-center text-lg font-semibold text-rose-800 hover:underline"
                >
                  Forgot password?
                </Link>
              </div>

              <button
                type="button"
                onClick={() => {
                  setFormError(null);
                  setQrLoginStep('scanning');
                }}
                className="mt-3 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-slate-300 text-lg font-semibold text-slate-800 hover:bg-slate-50"
              >
                <QrCode size={20} aria-hidden />
                Sign in with my QR code
              </button>

              <button
                type="button"
                onClick={() => chatbotRef.current?.open()}
                className="mt-3 inline-flex min-h-12 w-full items-center justify-center gap-2 text-lg font-medium text-slate-600 hover:text-slate-900 hover:underline"
              >
                <Sparkles size={18} aria-hidden />
                Need help? Use the Assistant
              </button>

              <p className="mt-6 flex flex-wrap items-center justify-center gap-x-1 text-lg text-slate-700">
                New member?{' '}
                <Link
                  href="/signup"
                  className="inline-flex min-h-12 items-center font-semibold text-rose-800 hover:underline"
                >
                  Sign up here
                </Link>
              </p>
            </>
          )}
        </div>
      </div>

      <ChatbotSignUp ref={chatbotRef} hideLauncher />
    </div>
  );
}
