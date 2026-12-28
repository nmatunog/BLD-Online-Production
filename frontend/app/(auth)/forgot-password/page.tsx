'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowLeft, Loader2, CheckCircle } from 'lucide-react';
import { authService } from '@/services/auth.service';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { ThemeToggle } from '@/components/theme-toggle';
import { normalizePhoneNumber } from '@/utils/phone.util';

const verifyIdentitySchema = z.object({
  lastName: z.string().min(2, 'Last name is required'),
  phone: z.string().min(10, 'Mobile number is required'),
  encounterNumber: z
    .string()
    .regex(/^\d{1,3}$/, 'Encounter number must be numeric (e.g., 18 or 101)'),
});

const setPasswordSchema = z
  .object({
    password: z.string().min(6, 'Password must be at least 6 characters'),
    confirmPassword: z.string().min(6, 'Password must be at least 6 characters'),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

type VerifyIdentityValues = z.infer<typeof verifyIdentitySchema>;
type SetPasswordValues = z.infer<typeof setPasswordSchema>;

const fieldClass = 'h-12 min-h-12 text-lg';
const primaryBtn =
  'h-14 min-h-14 w-full text-xl font-semibold bg-rose-700 hover:bg-rose-800 text-white';

export default function ForgotPasswordPage() {
  const [isVerifying, setIsVerifying] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [verifiedToken, setVerifiedToken] = useState<string | null>(null);
  const [isSuccess, setIsSuccess] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<VerifyIdentityValues>({
    resolver: zodResolver(verifyIdentitySchema),
    defaultValues: {
      lastName: '',
      phone: '',
      encounterNumber: '',
    },
  });

  const {
    register: registerPassword,
    handleSubmit: handleSubmitPassword,
    formState: { errors: passwordErrors },
    reset: resetPasswordForm,
  } = useForm<SetPasswordValues>({
    resolver: zodResolver(setPasswordSchema),
    defaultValues: {
      password: '',
      confirmPassword: '',
    },
  });

  const onVerifyIdentity = async (data: VerifyIdentityValues) => {
    setIsVerifying(true);
    try {
      const normalizedPhone = normalizePhoneNumber(data.phone);
      if (!normalizedPhone) {
        toast.error('Invalid mobile number', {
          description: 'Please enter a valid Philippine mobile number.',
        });
        return;
      }

      const result = await authService.requestPasswordReset({
        lastName: data.lastName.trim(),
        phone: normalizedPhone,
        encounterNumber: data.encounterNumber.trim(),
      });
      if (result.resetToken) {
        setVerifiedToken(result.resetToken);
        toast.success('Identity verified', {
          description: 'Enter your new password below.',
        });
      } else {
        toast.error('Could not verify', {
          description: 'Check your last name, mobile number, and encounter number, then try again.',
        });
      }
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : 'Could not verify. Please try again.';
      toast.error('Could not verify', {
        description: errorMessage,
      });
    } finally {
      setIsVerifying(false);
    }
  };

  const onResetPassword = async (data: SetPasswordValues) => {
    if (!verifiedToken) return;
    setIsResetting(true);
    try {
      await authService.resetPassword({
        token: verifiedToken,
        password: data.password,
      });
      setIsSuccess(true);
      toast.success('Password saved', {
        description: 'You can now sign in with your new password.',
      });
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : 'Could not save the new password.';
      toast.error('Could not save password', {
        description: errorMessage,
      });
    } finally {
      setIsResetting(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-slate-50 p-4">
      <div className="absolute top-4 right-4">
        <ThemeToggle />
      </div>

      <div className="w-full max-w-md rounded-3xl border border-slate-100 bg-white p-6 shadow-xl shadow-slate-200/60 sm:p-8">
        <div className="mb-6 text-center">
          <Image
            src="/bld-logo.png"
            alt="BLD Cebu"
            width={64}
            height={64}
            className="mx-auto object-contain"
          />
          <h1 className="mt-4 text-[1.75rem] font-bold text-slate-900 md:text-[2rem]">
            Forgot password
          </h1>
          <p className="mt-2 text-lg text-slate-600">
            {isSuccess
              ? 'Your password has been saved'
              : verifiedToken
                ? 'Choose a new password'
                : 'Confirm it is you, then set a new password'}
          </p>
        </div>

        {isSuccess ? (
          <div className="space-y-6 text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-green-100">
              <CheckCircle className="h-8 w-8 text-green-700" />
            </div>
            <p className="text-lg text-slate-700">Please sign in using your new password.</p>
            <Link href="/login">
              <Button className={primaryBtn}>Back to sign in</Button>
            </Link>
          </div>
        ) : !verifiedToken ? (
          <form onSubmit={handleSubmit(onVerifyIdentity)} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="lastName">Last name</Label>
              <Input
                id="lastName"
                type="text"
                placeholder="Your last name"
                className={fieldClass}
                {...register('lastName')}
                disabled={isVerifying}
              />
              {errors.lastName && <p className="text-base text-red-700">{errors.lastName.message}</p>}
            </div>

            <div className="space-y-2">
              <Label htmlFor="phone">Mobile number</Label>
              <Input
                id="phone"
                type="tel"
                placeholder="09XXXXXXXXX"
                className={fieldClass}
                {...register('phone')}
                disabled={isVerifying}
              />
              {errors.phone && <p className="text-base text-red-700">{errors.phone.message}</p>}
            </div>

            <div className="space-y-2">
              <Label htmlFor="encounterNumber">Encounter number</Label>
              <Input
                id="encounterNumber"
                type="text"
                placeholder="e.g. 18 or 101"
                className={fieldClass}
                {...register('encounterNumber')}
                disabled={isVerifying}
              />
              {errors.encounterNumber && (
                <p className="text-base text-red-700">{errors.encounterNumber.message}</p>
              )}
            </div>

            <Button type="submit" className={primaryBtn} disabled={isVerifying}>
              {isVerifying ? (
                <>
                  <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                  Checking…
                </>
              ) : (
                'Continue'
              )}
            </Button>

            <div className="text-center">
              <Link
                href="/login"
                className="inline-flex min-h-12 items-center text-lg font-semibold text-rose-800 hover:underline"
              >
                <ArrowLeft className="mr-1 h-5 w-5" />
                Back to sign in
              </Link>
            </div>
          </form>
        ) : (
          <form onSubmit={handleSubmitPassword(onResetPassword)} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="password">New password</Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="Enter new password"
                  className={`${fieldClass} pr-24`}
                  {...registerPassword('password')}
                  disabled={isResetting}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2 top-1/2 inline-flex min-h-12 min-w-12 -translate-y-1/2 items-center justify-center px-3 text-lg font-semibold text-rose-800 hover:underline"
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
              {passwordErrors.password && (
                <p className="text-base text-red-700">{passwordErrors.password.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="confirmPassword">Confirm password</Label>
              <div className="relative">
                <Input
                  id="confirmPassword"
                  type={showConfirmPassword ? 'text' : 'password'}
                  placeholder="Confirm new password"
                  className={`${fieldClass} pr-24`}
                  {...registerPassword('confirmPassword')}
                  disabled={isResetting}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((v) => !v)}
                  className="absolute right-2 top-1/2 inline-flex min-h-12 min-w-12 -translate-y-1/2 items-center justify-center px-3 text-lg font-semibold text-rose-800 hover:underline"
                >
                  {showConfirmPassword ? 'Hide' : 'Show'}
                </button>
              </div>
              {passwordErrors.confirmPassword && (
                <p className="text-base text-red-700">{passwordErrors.confirmPassword.message}</p>
              )}
            </div>

            <Button type="submit" className={primaryBtn} disabled={isResetting}>
              {isResetting ? (
                <>
                  <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                  Saving…
                </>
              ) : (
                'Save new password'
              )}
            </Button>

            <div className="space-y-3">
              <Button
                type="button"
                onClick={() => {
                  setVerifiedToken(null);
                  resetPasswordForm();
                }}
                variant="outline"
                className="h-12 min-h-12 w-full text-lg"
              >
                Start over
              </Button>
              <Link
                href="/login"
                className="inline-flex min-h-12 w-full items-center justify-center text-lg font-semibold text-rose-800 hover:underline"
              >
                <ArrowLeft className="mr-1 h-5 w-5" />
                Back to sign in
              </Link>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
