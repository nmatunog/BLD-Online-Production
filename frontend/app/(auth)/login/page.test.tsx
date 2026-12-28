import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt: string; src: string }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={alt} src={src} />
  ),
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: React.ReactNode;
    className?: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock('@/components/theme-toggle', () => ({
  ThemeToggle: () => <button type="button">Theme</button>,
}));

vi.mock('@/components/chatbot/ChatbotSignUp', () => ({
  default: function ChatbotMock() {
    return <div data-testid="assistant-chatbot" />;
  },
}));

vi.mock('@/lib/qr-scanner-service', () => ({
  QRScanner: class {
    static isCameraAvailable = vi.fn().mockResolvedValue(false);
    start = vi.fn().mockResolvedValue(undefined);
    stop = vi.fn().mockResolvedValue(undefined);
  },
  qrUtils: { extractMemberData: vi.fn() },
}));

vi.mock('@/services/auth.service', () => ({
  authService: { login: vi.fn(), loginByQr: vi.fn() },
}));

import LoginPage from './page';

describe('LoginPage', () => {
  it('shows the password form first, without hiding it behind Manual Login', () => {
    render(<LoginPage />);

    expect(screen.getByRole('heading', { name: 'BLD Cebu' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByLabelText('Email or mobile number')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute(
      'href',
      '/forgot-password',
    );
    expect(screen.getByRole('button', { name: 'Sign in with my QR code' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Need help? Use the Assistant' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign up here' })).toHaveAttribute('href', '/signup');

    expect(screen.queryByText(/Manual Login/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Staff account/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Initial Signup Form/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open chatbot assistant' })).not.toBeInTheDocument();
    expect(screen.getByTestId('assistant-chatbot')).toBeInTheDocument();
  });

  it('toggles password visibility with a large Show control', async () => {
    const user = userEvent.setup();
    render(<LoginPage />);

    const password = screen.getByLabelText('Password') as HTMLInputElement;
    expect(password.type).toBe('password');
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password.type).toBe('text');
    await user.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(password.type).toBe('password');
  });

  it('shows a plain camera message when QR sign-in has no camera', async () => {
    const user = userEvent.setup();
    render(<LoginPage />);

    await user.click(screen.getByRole('button', { name: 'Sign in with my QR code' }));

    expect(
      await screen.findByText('This device has no camera, or camera access was blocked.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to sign in' })).toBeInTheDocument();
    expect(screen.queryByText('Checking camera…')).not.toBeInTheDocument();
  });
});
