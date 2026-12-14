import React, { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Fingerprint,
  MapPin,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { FlipZoLogo } from '../../components/ui/FlipZoLogo';

export const APP_ONBOARDED_KEY = 'flipzo_app_onboarded_v1';

const ONBOARDING_SLIDES = [
  {
    badge: 'Step 1 · Nearby Discovery',
    title: 'Cash ↔ UPI in Minutes',
    description:
      'Find verified people near metros, malls, and bank lobbies who need what you have. FlipZo never holds your money — direct peer-to-peer swap.',
    highlights: [
      'Live hyperlocal radar & distance ETA',
      'Approximate privacy map until match accepted',
      'Meet only in public daylight CCTV spots',
    ],
    icon: MapPin,
    accent: 'from-[#6D28D9] to-[#7C3AED]',
  },
  {
    badge: 'Step 2 · Real Identity Trust',
    title: 'Verified Peers Only',
    description:
      'Browse nearby availability freely, then unlock exchanges with Phone OTP, Gmail OTP, Aadhaar/PAN & live 2-step selfie liveness.',
    highlights: [
      'Encrypted AES-256-GCM KYC vault',
      '4-digit Meetup OTP within 200m live GPS',
      'Live peer face check vs fraud blacklist',
    ],
    icon: ShieldCheck,
    accent: 'from-emerald-600 to-teal-600',
  },
  {
    badge: 'Step 3 · Zero-Loophole Safety',
    title: 'AI Proofs & Thumb Lock',
    description:
      'Gemini AI audits exact ₹ amount & KYC legal name on UPI/cash handover photos, sealed with your Fingerprint / FaceID before completion.',
    highlights: [
      'Cross-capture camera proof (no fake gallery cash)',
      'Instant Partial-Fraud Freeze + Cyber-Cell PDF',
      'Direct login & match room ready ahead',
    ],
    icon: Fingerprint,
    accent: 'from-indigo-600 to-violet-700',
  },
] as const;

export function AppWelcomeOnboardingPage() {
  const navigate = useNavigate();
  const { isAuthenticated, isLoading } = useAuth();
  const [step, setStep] = useState(0);

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8F7FC]">
        <div className="h-9 w-9 animate-spin rounded-full border-4 border-electric-600 border-t-transparent" />
      </div>
    );
  }

  if (isAuthenticated) {
    return <Navigate to="/app" replace />;
  }

  const alreadyOnboarded =
    typeof window !== 'undefined' && window.localStorage.getItem(APP_ONBOARDED_KEY) === 'true';

  if (alreadyOnboarded) {
    return <Navigate to="/login" replace />;
  }

  const finishOnboarding = () => {
    try {
      window.localStorage.setItem(APP_ONBOARDED_KEY, 'true');
    } catch {
      // Ignore storage quota issues
    }
    navigate('/login', { replace: true });
  };

  const slide = ONBOARDING_SLIDES[step];
  const SlideIcon = slide.icon;
  const isLast = step === ONBOARDING_SLIDES.length - 1;

  return (
    <div className="flex min-h-[100dvh] flex-col justify-between bg-gradient-to-b from-[#F5F3FF] via-white to-[#EDE9FE] px-5 pb-8 pt-6">
      {/* Top App Bar */}
      <div className="mx-auto flex w-full max-w-md items-center justify-between">
        <FlipZoLogo size="md" />
        <button
          type="button"
          onClick={finishOnboarding}
          className="rounded-full px-3 py-1.5 text-xs font-extrabold text-slate-500 transition hover:bg-electric-50 hover:text-electric-700"
        >
          Skip
        </button>
      </div>

      {/* Main Slide Card */}
      <div className="mx-auto my-auto w-full max-w-md py-6">
        <div className="rounded-[2.2rem] border border-electric-100 bg-white p-6 shadow-xl shadow-electric-600/10">
          <div
            className={`mx-auto flex h-20 w-20 items-center justify-center rounded-[1.5rem] bg-gradient-to-br ${slide.accent} text-white shadow-lg`}
          >
            <SlideIcon className="h-10 w-10" />
          </div>

          <div className="mt-5 text-center">
            <span className="inline-flex items-center gap-1 rounded-full bg-electric-50 px-3 py-1 text-[11px] font-extrabold text-electric-700">
              <Sparkles className="h-3 w-3" />
              {slide.badge}
            </span>
            <h1 className="mt-3 text-2xl font-black tracking-tight text-navy-900">
              {slide.title}
            </h1>
            <p className="mt-2 text-sm font-medium leading-relaxed text-slate-600">
              {slide.description}
            </p>
          </div>

          <ul className="mt-5 space-y-2.5 rounded-2xl bg-slate-50 p-4 text-left">
            {slide.highlights.map((item) => (
              <li key={item} className="flex items-start gap-2.5 text-xs font-semibold text-navy-900">
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-fresh-500 text-[10px] font-bold text-white">
                  ✓
                </span>
                <span>{item}</span>
              </li>
            ))}
          </ul>

          {/* Slide Dots */}
          <div className="mt-6 flex items-center justify-center gap-2">
            {ONBOARDING_SLIDES.map((s, idx) => (
              <button
                key={s.badge}
                type="button"
                aria-label={`Slide ${idx + 1}`}
                onClick={() => setStep(idx)}
                className={`h-2 rounded-full transition-all ${
                  idx === step ? 'w-7 bg-electric-600' : 'w-2 bg-slate-200'
                }`}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Next / Login Controls */}
      <div className="mx-auto flex w-full max-w-md items-center gap-3">
        {step > 0 && (
          <button
            type="button"
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            className="inline-flex h-12 items-center justify-center gap-1.5 rounded-2xl border border-slate-200 bg-white px-4 text-sm font-bold text-slate-700 shadow-sm"
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </button>
        )}

        {isLast ? (
          <button
            type="button"
            onClick={finishOnboarding}
            className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] px-6 text-base font-extrabold text-white shadow-lg shadow-electric-600/30 transition hover:from-[#5B21B6] hover:to-[#6D28D9]"
          >
            Continue to Login
            <ArrowRight className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setStep((s) => Math.min(ONBOARDING_SLIDES.length - 1, s + 1))}
            className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] px-6 text-base font-extrabold text-white shadow-lg shadow-electric-600/30 transition hover:from-[#5B21B6] hover:to-[#6D28D9]"
          >
            Next
            <ArrowRight className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}
