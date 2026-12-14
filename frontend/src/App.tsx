import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AuthLayout } from './components/layout/AuthLayout';
import { AppShell } from './components/layout/AppShell';
import { PublicLayout } from './components/layout/PublicLayout';
import { LoadingSkeleton } from './components/ui/StateViews';
import { AuthProvider } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import { isStandaloneAppMode } from './hooks/usePwaInstall';

const AdminDashboardPage = lazy(() =>
  import('./pages/admin/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage }))
);
const ActiveMatchesListPage = lazy(() =>
  import('./pages/app/ActiveMatchPage').then((m) => ({ default: m.ActiveMatchesListPage }))
);
const MatchRoomPage = lazy(() =>
  import('./pages/app/ActiveMatchPage').then((m) => ({ default: m.MatchRoomPage }))
);
const AiConciergePage = lazy(() =>
  import('./pages/app/AiConciergePage').then((m) => ({ default: m.AiConciergePage }))
);
const CreateAndMatchPage = lazy(() =>
  import('./pages/app/CreateAndMatchPage').then((m) => ({ default: m.CreateAndMatchPage }))
);
const DashboardPage = lazy(() =>
  import('./pages/app/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const ExchangeHistoryPage = lazy(() =>
  import('./pages/app/HistoryAndNotificationsPage').then((m) => ({
    default: m.ExchangeHistoryPage,
  }))
);
const NotificationsPage = lazy(() =>
  import('./pages/app/HistoryAndNotificationsPage').then((m) => ({
    default: m.NotificationsPage,
  }))
);
const IncomingRequestsPage = lazy(() =>
  import('./pages/app/IncomingRequestsPage').then((m) => ({ default: m.IncomingRequestsPage }))
);
const NearbyMapPage = lazy(() =>
  import('./pages/app/NearbyMapPage').then((m) => ({ default: m.NearbyMapPage }))
);
const ProfilePage = lazy(() =>
  import('./pages/app/ProfileAndAccountPages').then((m) => ({ default: m.ProfilePage }))
);
const SettingsPage = lazy(() =>
  import('./pages/app/ProfileAndAccountPages').then((m) => ({ default: m.SettingsPage }))
);
const SupportPage = lazy(() =>
  import('./pages/app/ProfileAndAccountPages').then((m) => ({ default: m.SupportPage }))
);
const VerificationCenterPage = lazy(() =>
  import('./pages/app/ProfileAndAccountPages').then((m) => ({
    default: m.VerificationCenterPage,
  }))
);
const PreAppVerificationGatePage = lazy(() =>
  import('./pages/app/ProfileAndAccountPages').then((m) => ({
    default: m.PreAppVerificationGatePage,
  }))
);
const ForgotPasswordPage = lazy(() =>
  import('./pages/public/AuthPages').then((m) => ({ default: m.ForgotPasswordPage }))
);
const LoginPage = lazy(() =>
  import('./pages/public/AuthPages').then((m) => ({ default: m.LoginPage }))
);
const ResetPasswordPage = lazy(() =>
  import('./pages/public/AuthPages').then((m) => ({ default: m.ResetPasswordPage }))
);
const SignupPage = lazy(() =>
  import('./pages/public/AuthPages').then((m) => ({ default: m.SignupPage }))
);
const LandingPage = lazy(() =>
  import('./pages/public/LandingPage').then((m) => ({ default: m.LandingPage }))
);
const AppWelcomeOnboardingPage = lazy(() =>
  import('./pages/public/AppWelcomeOnboardingPage').then((m) => ({
    default: m.AppWelcomeOnboardingPage,
  }))
);
const AboutPage = lazy(() =>
  import('./pages/public/PublicInfoPages').then((m) => ({ default: m.AboutPage }))
);
const ContactPage = lazy(() =>
  import('./pages/public/PublicInfoPages').then((m) => ({ default: m.ContactPage }))
);
const FaqPage = lazy(() =>
  import('./pages/public/PublicInfoPages').then((m) => ({ default: m.FaqPage }))
);
const HowItWorksPage = lazy(() =>
  import('./pages/public/PublicInfoPages').then((m) => ({ default: m.HowItWorksPage }))
);
const LegalInfoPage = lazy(() =>
  import('./pages/public/PublicInfoPages').then((m) => ({ default: m.LegalInfoPage }))
);
const PrivacyPage = lazy(() =>
  import('./pages/public/PublicInfoPages').then((m) => ({ default: m.PrivacyPage }))
);
const SafetyPage = lazy(() =>
  import('./pages/public/PublicInfoPages').then((m) => ({ default: m.SafetyPage }))
);
const TermsPage = lazy(() =>
  import('./pages/public/PublicInfoPages').then((m) => ({ default: m.TermsPage }))
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 10000,
    },
  },
});

function WebsiteOrInstalledAppHome() {
  if (isStandaloneAppMode()) {
    return <Navigate to="/welcome" replace />;
  }
  return <LandingPage />;
}

export function AppRoutes() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-4xl p-6">
          <LoadingSkeleton rows={4} />
        </div>
      }
    >
      <Routes>
      {/* Installed App First-Launch Onboarding Walkthrough (Next -> Next -> Login) */}
      <Route path="/welcome" element={<AppWelcomeOnboardingPage />} />

      {/* Public Website Routes */}
      <Route element={<PublicLayout />}>
        <Route path="/" element={<WebsiteOrInstalledAppHome />} />
        <Route path="/how-it-works" element={<HowItWorksPage />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/safety" element={<SafetyPage />} />
        <Route path="/faq" element={<FaqPage />} />
        <Route path="/contact" element={<ContactPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/legal" element={<LegalInfoPage />} />
      </Route>

      {/* Dedicated App Auth Screens (No website navbar or footer on mobile) */}
      <Route element={<AuthLayout />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
      </Route>

      {/* Authenticated User App & Standalone Pre-App KYC Onboarding */}
      <Route element={<ProtectedRoute />}>
        <Route path="/verify-onboarding" element={<PreAppVerificationGatePage />} />
        <Route path="/app" element={<AppShell />}>
          <Route index element={<DashboardPage />} />
          <Route path="create" element={<CreateAndMatchPage />} />
          <Route path="map" element={<NearbyMapPage />} />
          <Route path="requests" element={<IncomingRequestsPage />} />
          <Route path="active-match" element={<ActiveMatchesListPage />} />
          <Route path="ai-concierge" element={<AiConciergePage />} />
          <Route path="match/:matchId" element={<MatchRoomPage />} />
          <Route path="history" element={<ExchangeHistoryPage />} />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="verification" element={<VerificationCenterPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="support" element={<SupportPage />} />
        </Route>
      </Route>

      {/* Admin & Support Console */}
      <Route element={<ProtectedRoute allowedRoles={['ADMIN', 'SUPPORT']} />}>
        <Route path="/admin" element={<AdminDashboardPage />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <SocketProvider>
          <BrowserRouter>
            <AppRoutes />
          </BrowserRouter>
        </SocketProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
