import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { LandingPage } from '../pages/public/LandingPage';
import { LoginPage } from '../pages/public/AuthPages';
import { CreateAndMatchPage } from '../pages/app/CreateAndMatchPage';
import { ErrorState, EmptyState } from '../components/ui/StateViews';
import { FlipZoAiConcierge } from '../components/ai/FlipZoAiConcierge';
import { RapidoBroadcastModal } from '../components/rapido/RapidoBroadcastModal';
import { Compass } from 'lucide-react';
import * as AuthContextModule from '../context/AuthContext';
import { api } from '../lib/api';

vi.mock('../components/map/NearbyMap', () => ({
  NearbyMap: () => <div data-testid="mock-nearby-map">Map Preview</div>,
}));

vi.mock('../context/SocketContext', () => ({
  useSocket: () => ({ socket: null, connected: false }),
}));

function renderWithProviders(ui: React.ReactElement, initialEntries = ['/']) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('CashConnect Frontend Tests', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('1. LandingPage renders required headline, CTAs, and switches interactive preview direction', async () => {
    const user = userEvent.setup();
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: null,
      accessToken: null,
      isLoading: false,
      isAuthenticated: false,
      login: vi.fn(),
      loginWithOtp: vi.fn(),
      signup: vi.fn(),
      logout: vi.fn(),
      refreshUser: vi.fn(),
      setUser: vi.fn(),
    });

    renderWithProviders(<LandingPage />);
    expect(screen.getByText(/Made Easy!/i)).toBeInTheDocument();
    expect(screen.getAllByText('Find Your Match').length).toBeGreaterThan(0);
    expect(screen.getByText(/Legal & Regulatory Disclosure/i)).toBeInTheDocument();

    // Open "Download FlipZo App" modal from Website
    await user.click(screen.getAllByRole('button', { name: /Download FlipZo App/i })[0]);
    expect(await screen.findByText('Install FlipZo App')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Download Android APK/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'I Have UPI' }));
    expect(screen.getByText(/UPI to transfer/i)).toBeInTheDocument();
  });

  it('2. LoginPage supports both Rapido Mobile OTP and Password login tabs', async () => {
    const user = userEvent.setup();
    const mockLogin = vi.fn().mockResolvedValue({
      id: '1',
      name: 'Test User',
      role: 'USER',
    });
    const mockLoginOtp = vi.fn().mockResolvedValue({
      id: '2',
      name: 'Dost',
      role: 'USER',
    });

    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: null,
      accessToken: null,
      isLoading: false,
      isAuthenticated: false,
      login: mockLogin,
      loginWithOtp: mockLoginOtp,
      signup: vi.fn(),
      logout: vi.fn(),
      refreshUser: vi.fn(),
      setUser: vi.fn(),
    });

    const postSpy = vi.spyOn(api, 'post').mockResolvedValueOnce({
      data: {
        data: {
          phone: '+919876543210',
          isNewUser: true,
          devOtp: '123456',
        },
      },
    });

    renderWithProviders(<LoginPage />);

    // Screen 3 chooser: select Phone OTP
    await user.click(screen.getByRole('button', { name: /Continue with Phone \(OTP\)/i }));
    await user.type(screen.getByPlaceholderText('98765 43210'), '9876543210');
    await user.click(screen.getByRole('button', { name: 'Get Verification OTP' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/auth/otp/send', { phone: '9876543210' });
    });
    expect(await screen.findByText('123456')).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText('• • • • • •'), '123456');
    await user.type(screen.getByPlaceholderText('e.g. Rahul Verma'), 'Dost');
    await user.click(screen.getByRole('button', { name: 'Verify & Create Account' }));

    await waitFor(() => {
      expect(mockLoginOtp).toHaveBeenCalledWith({
        phone: '9876543210',
        otp: '123456',
        name: 'Dost',
      });
    });

    // Switch back and choose Email login
    await user.click(screen.getByRole('button', { name: /All sign-in options/i }));
    await user.click(screen.getByRole('button', { name: /Continue with Email/i }));
    await user.click(screen.getByRole('button', { name: 'Sign In' }));
    expect(await screen.findByText(/Enter your email or mobile number/i)).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText('arjun@cashconnect.local'), 'arjun@cashconnect.local');
    await user.type(screen.getByPlaceholderText('••••••••'), 'CashConnect@2026');
    await user.click(screen.getByRole('button', { name: 'Sign In' }));

    await waitFor(() => {
      expect(mockLogin).toHaveBeenCalledWith('arjun@cashconnect.local', 'CashConnect@2026');
    });
  });

  it('3. CreateAndMatchPage supports direction switching, radius selection, validation, and displays live matching states', async () => {
    const user = userEvent.setup();
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: null,
      accessToken: 'tok',
      isLoading: false,
      isAuthenticated: true,
      login: vi.fn(),
      loginWithOtp: vi.fn(),
      signup: vi.fn(),
      logout: vi.fn(),
      refreshUser: vi.fn(),
      setUser: vi.fn(),
    });

    const getSpy = vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: { data: { request: null, candidates: [] } },
    });

    const postSpy = vi.spyOn(api, 'post').mockResolvedValueOnce({
      data: { data: { request: { id: 'req1' }, candidates: [] } },
    });

    renderWithProviders(<CreateAndMatchPage />);

    // Wait for 5-step wizard to load (Step 1: What do you have?)
    expect(await screen.findByText('Create Request')).toBeInTheDocument();

    // Switch direction to UPI_TO_CASH & advance to Step 2
    await user.click(screen.getByLabelText('I HAVE UPI, NEED CASH'));
    await user.click(screen.getByRole('button', { name: /Next/i }));

    // Step 2: Validate amount bounds (below ₹100) when advancing
    const amountInput = screen.getByLabelText('Exchange amount in INR');
    await user.clear(amountInput);
    await user.type(amountInput, '50');
    await user.click(screen.getByRole('button', { name: /Next/i }));
    expect(
      await screen.findByText(/Please enter a valid rupee amount between ₹100 and ₹50,000/i)
    ).toBeInTheDocument();

    // Enter valid amount -> Step 3
    await user.clear(amountInput);
    await user.type(amountInput, '2000');
    await user.click(screen.getByRole('button', { name: /Next/i }));

    // Step 3: Select 5 KM radius -> Step 4 -> Step 5
    await user.click(screen.getByRole('button', { name: '5 KM' }));
    await user.click(screen.getByRole('button', { name: /Next/i }));
    await user.click(screen.getByRole('button', { name: /Next/i }));

    getSpy.mockResolvedValueOnce({
      data: {
        data: {
          request: {
            id: 'req1',
            direction: 'UPI_TO_CASH',
            amount: 2000,
            minimumMatchAmount: 2000,
            maximumMatchAmount: 2000,
            allowPartialMatch: false,
            approximateLocation: [77.641, 12.978],
            areaLabel: 'Indiranagar 100ft Road, Bengaluru',
            searchRadiusKm: 5,
            status: 'SEARCHING',
            expiresAt: new Date(Date.now() + 1800000).toISOString(),
            createdAt: new Date().toISOString(),
          },
          candidates: [
            {
              requestId: 'cand1',
              user: {
                id: 'u2',
                name: 'Priya Nair',
                verificationStatus: {
                  emailVerified: true,
                  phoneVerified: true,
                  identityVerified: false,
                  level: 'BASIC',
                },
                isAvailable: true,
                preferredMeetupArea: 'Domlur',
                reputation: {
                  score: 4.8,
                  totalRatings: 5,
                  completedExchanges: 5,
                  cancelledExchanges: 0,
                  disputedExchanges: 0,
                },
                accountStatus: 'ACTIVE',
                createdAt: new Date().toISOString(),
              },
              direction: 'CASH_TO_UPI',
              requestedAmount: 2000,
              agreedAmount: 2000,
              allowPartialMatch: false,
              compatibilityType: 'EXACT',
              distanceKm: 1.4,
              approximateLocation: [77.638, 12.961],
              areaLabel: 'Domlur',
              matchScore: 93,
              scoreBreakdown: {
                amountScore: 45,
                distanceScore: 22,
                reputationScore: 14,
                reliabilityScore: 9,
              },
              expiresAt: new Date(Date.now() + 1800000).toISOString(),
            },
          ],
        },
      },
    });

    await user.click(screen.getByRole('button', { name: /FIND NEARBY/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/requests',
        expect.objectContaining({
          direction: 'UPI_TO_CASH',
          amount: 2000,
          searchRadiusKm: 5,
        })
      );
    });

    expect(await screen.findByText(/MATCH FOUND!/i)).toBeInTheDocument();
    expect(screen.getByText('Priya Nair')).toBeInTheDocument();
  });

  it('4. ErrorState and EmptyState render clear feedback and retry callback', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    render(
      <div>
        <ErrorState message="Network timeout" onRetry={onRetry} />
        <EmptyState
          icon={Compass}
          title="No nearby matches right now."
          description="Try expanding your search radius."
        />
      </div>
    );

    expect(screen.getByText('Network timeout')).toBeInTheDocument();
    expect(screen.getByText('No nearby matches right now.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Try Again/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('5. FlipZoAiConcierge supports Help Topic + Phone Callback Request + Incoming Call + Chat', async () => {
    const user = userEvent.setup();
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: null,
      accessToken: null,
      isLoading: false,
      isAuthenticated: false,
      login: vi.fn(),
      loginWithOtp: vi.fn(),
      signup: vi.fn(),
      logout: vi.fn(),
      refreshUser: vi.fn(),
      setUser: vi.fn(),
    });

    const postSpy = vi
      .spyOn(api, 'post')
      .mockResolvedValueOnce({
        data: {
          data: {
            callRequest: { id: 'call-1', phone: '+919876543210', provider: 'in-app-ai-call' },
            message: 'Call request raised for +919876543210.',
          },
        },
      })
      .mockResolvedValueOnce({
        data: {
          data: {
            reply: 'Please try sometime later. Thank you for using FlipZo!',
            candidates: [],
            suggestEndCall: true,
          },
        },
      });
    vi.spyOn(api, 'patch').mockResolvedValueOnce({ data: { success: true } });

    renderWithProviders(<FlipZoAiConcierge initialMode="CALL" />);

    await user.click(screen.getByText('Verification & Account help'));
    await user.type(screen.getByLabelText('Mobile number for AI call back'), '9876543210');
    await user.click(screen.getByRole('button', { name: /Start Voice Call/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/ai/call/request',
        expect.objectContaining({
          phone: '9876543210',
          purpose: 'VERIFICATION_HELP',
        })
      );
    });

    expect(
      await screen.findByText(/Incoming Call from FlipZo AI Support/i)
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Answer Call/i }));

    expect(
      await screen.findByText(/Please try sometime later\. Thank you for using FlipZo!/i)
    ).toBeInTheDocument();
  });

  it('6. RapidoBroadcastModal displays nearby request alert and lets user Accept', async () => {
    const user = userEvent.setup();
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      user: {
        id: 'u2',
        name: 'Dost',
        email: 'dost@test.local',
        phone: '+919900000000',
        role: 'USER',
        verificationStatus: {
          emailVerified: true,
          phoneVerified: true,
          identityVerified: false,
          level: 'BASIC',
        },
        isAvailable: true,
        preferredMeetupArea: 'Metro',
        reputation: {
          score: 5,
          totalRatings: 0,
          completedExchanges: 0,
          cancelledExchanges: 0,
          disputedExchanges: 0,
        },
        accountStatus: 'ACTIVE',
        notificationPreferences: { push: true, email: true, nearbyAlerts: true, chatAlerts: true },
        blockedUsers: [],
        suspiciousFlagsCount: 0,
        createdAt: new Date().toISOString(),
      },
      accessToken: 'tok',
      isLoading: false,
      isAuthenticated: true,
      login: vi.fn(),
      loginWithOtp: vi.fn(),
      signup: vi.fn(),
      logout: vi.fn(),
      refreshUser: vi.fn(),
      setUser: vi.fn(),
    });

    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        data: {
          broadcasts: [
            {
              requestId: 'req-abc',
              requester: {
                id: 'u1',
                name: 'Vishal',
                verificationStatus: {
                  emailVerified: true,
                  phoneVerified: true,
                  identityVerified: true,
                  level: 'VERIFIED',
                },
                isAvailable: true,
                preferredMeetupArea: 'Indiranagar',
                reputation: {
                  score: 4.9,
                  totalRatings: 10,
                  completedExchanges: 10,
                  cancelledExchanges: 0,
                  disputedExchanges: 0,
                },
                accountStatus: 'ACTIVE',
                createdAt: new Date().toISOString(),
              },
              direction: 'CASH_TO_UPI',
              amount: 5000,
              distanceKm: 0.2,
              areaLabel: 'Indiranagar',
              headline: 'You have online ₹5,000?',
              message: 'Vishal has ₹5,000 Cash nearby and needs UPI!',
              expiresAt: new Date(Date.now() + 600000).toISOString(),
            },
          ],
        },
      },
    });

    const postSpy = vi.spyOn(api, 'post').mockResolvedValueOnce({
      data: { data: { match: { id: 'match-99' } } },
    });

    renderWithProviders(<RapidoBroadcastModal />);
    expect(await screen.findByText('You have online ₹5,000?')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Accept' }));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/requests/req-abc/accept-broadcast', {});
    });
  });
});
