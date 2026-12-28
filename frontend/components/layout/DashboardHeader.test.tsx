import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/dashboard',
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: React.ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock('@/services/auth.service', () => ({
  authService: { logout: vi.fn() },
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: {
      id: 'u1',
      email: 'nilo@example.com',
      phone: null,
      role: 'SUPER_USER',
      member: {
        nickname: 'Juan',
        firstName: 'Juan',
        lastName: 'Dela Cruz',
        communityId: 'CEB-ME4001',
      },
    },
  }),
}));

import DashboardHeader from './DashboardHeader';

describe('DashboardHeader', () => {
  it('uses one slim Menu button for every screen size and plain page title Home', () => {
    render(<DashboardHeader />);

    const menu = screen.getByRole('button', { name: 'Menu' });
    expect(menu).toHaveTextContent('Menu');
    expect(screen.getByText('Home')).toBeInTheDocument();
    expect(screen.queryByText('BLD Cebu Community Online Portal')).not.toBeInTheDocument();
    expect(screen.queryByText('SUPER_USER')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /sign out/i })).not.toBeInTheDocument();
  });
});
