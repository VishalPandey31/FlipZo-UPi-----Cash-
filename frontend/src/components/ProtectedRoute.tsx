import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { UserRole } from '../types';

export function ProtectedRoute({ allowedRoles }: { allowedRoles?: UserRole[] }) {
  const { isAuthenticated, isLoading, user } = useAuth();
  const location = useLocation();

  const { data: integrations, isLoading: isLoadingGate } = useQuery({
    queryKey: ['integrations-gate'],
    queryFn: async () => {
      const res = await api.get('/auth/integrations');
      return res.data.data.integrations as { strictKycGate?: boolean };
    },
    staleTime: 60_000,
    enabled: Boolean(isAuthenticated && user?.role === 'USER'),
  });

  if (isLoading || (isAuthenticated && user?.role === 'USER' && isLoadingGate)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3">
          <div className="h-9 w-9 animate-spin rounded-full border-4 border-electric-600 border-t-transparent" />
          <p className="text-sm font-medium text-slate-600">Securing your session...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (allowedRoles && user && !allowedRoles.includes(user.role)) {
    return <Navigate to="/app" replace />;
  }

  const strictGate = Boolean(integrations?.strictKycGate);
  const isKycComplete = Boolean(
    user?.verificationStatus?.phoneVerified &&
      user?.verificationStatus?.emailVerified &&
      user?.verificationStatus?.identityVerified
  );
  if (
    strictGate &&
    user?.role === 'USER' &&
    !isKycComplete &&
    !location.pathname.startsWith('/verify-onboarding')
  ) {
    return (
      <Navigate
        to="/verify-onboarding"
        state={{ kycRequired: true, from: location.pathname }}
        replace
      />
    );
  }

  return <Outlet />;
}
