import React from 'react';
import { Link, Outlet } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { FlipZoLogo } from '../ui/FlipZoLogo';

export function AuthLayout() {
  return (
    <div className="relative flex min-h-screen flex-col overflow-x-hidden bg-gradient-to-b from-[#FAF8FF] via-white to-electric-50/60">
      {/* Decorative soft top & bottom purple waves */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-0 overflow-hidden leading-none opacity-85">
        <svg
          viewBox="0 0 1440 220"
          fill="none"
          preserveAspectRatio="none"
          className="h-32 w-full sm:h-44"
          aria-hidden="true"
        >
          <path
            d="M0 110C260 30 520 180 790 120C1060 60 1260 150 1440 90V220H0V110Z"
            fill="url(#flipzo-auth-wave-1)"
          />
          <path
            d="M0 155C320 95 620 205 940 145C1190 98 1340 165 1440 135V220H0V155Z"
            fill="url(#flipzo-auth-wave-2)"
          />
          <defs>
            <linearGradient id="flipzo-auth-wave-1" x1="0" y1="0" x2="1440" y2="220" gradientUnits="userSpaceOnUse">
              <stop stopColor="#DDD6FE" stopOpacity="0.55" />
              <stop offset="1" stopColor="#8B5CF6" stopOpacity="0.45" />
            </linearGradient>
            <linearGradient id="flipzo-auth-wave-2" x1="0" y1="0" x2="1440" y2="220" gradientUnits="userSpaceOnUse">
              <stop stopColor="#7C3AED" stopOpacity="0.7" />
              <stop offset="1" stopColor="#5B21B6" stopOpacity="0.85" />
            </linearGradient>
          </defs>
        </svg>
      </div>

      {/* Mobile App Top Bar */}
      <div className="sticky top-0 z-20 flex items-center justify-between border-b border-electric-100/70 bg-white/85 px-4 py-3 backdrop-blur-md sm:hidden">
        <Link to="/" className="inline-flex items-center gap-1.5 text-sm font-bold text-navy-900">
          <ArrowLeft className="h-4 w-4 text-electric-600" /> Back
        </Link>
        <span className="rounded-full bg-electric-50 px-3 py-1 text-[11px] font-extrabold text-electric-700">
          Secure Sign In
        </span>
      </div>

      {/* Desktop Top Bar */}
      <div className="relative z-10 hidden items-center justify-between px-8 py-5 sm:flex">
        <Link to="/" className="inline-flex items-center gap-2">
          <FlipZoLogo size="md" />
        </Link>
        <Link
          to="/how-it-works"
          className="rounded-xl border border-electric-100 bg-white/90 px-3.5 py-2 text-xs font-bold text-navy-900 shadow-sm transition hover:border-electric-200 hover:text-electric-600"
        >
          How FlipZo Works →
        </Link>
      </div>

      <main className="relative z-10 flex flex-1 items-center justify-center px-4 py-6 pb-16 sm:py-10">
        <div className="w-full max-w-md">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
