import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowLeftRight,
  Banknote,
  CheckCircle2,
  ChevronDown,
  Clock,
  Compass,
  Download,
  Lock,
  MapPin,
  MessageSquare,
  Scale,
  Shield,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
} from 'lucide-react';
import { DownloadAppModal } from '../../components/ui/DownloadAppModal';
import { ANDROID_APK_URL, isIosDevice, usePwaInstall } from '../../hooks/usePwaInstall';

const faqs = [
  {
    q: 'Does FlipZo hold my cash or UPI money?',
    a: 'No. FlipZo is strictly a hyperlocal matching and coordination platform. We never collect, pool, hold, escrow, or transfer funds. Both peers execute the physical cash handover and UPI transfer directly between themselves.',
  },
  {
    q: 'How does two-way matching work?',
    a: 'If you have ₹1,000 in physical cash and need ₹1,000 in UPI, FlipZo discovers nearby users who have UPI available and need ₹1,000 cash — and vice versa.',
  },
  {
    q: 'Is my exact home address or phone number shared?',
    a: 'Never. Discovery maps only show approximate neighborhood areas. Your phone number, email, and identity documents are never exposed publicly. You agree on a public daylight meetup point in chat only after accepting a match.',
  },
  {
    q: 'What happens if there is a disagreement during exchange?',
    a: 'Both participants must independently confirm completion in the app. If confirmations differ or someone raises an issue, the exchange is marked DISPUTED and preserved with an audit trail for support review.',
  },
];

export function LandingPage() {
  const [downloadOpen, setDownloadOpen] = useState(false);
  const { canPromptInstall, triggerInstall } = usePwaInstall();
  const [previewMode, setPreviewMode] = useState<'CASH_TO_UPI' | 'UPI_TO_CASH'>('CASH_TO_UPI');
  const [previewAmount, setPreviewAmount] = useState(1000);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const handleDownloadClick = async () => {
    if ((!ANDROID_APK_URL || isIosDevice()) && canPromptInstall) {
      const outcome = await triggerInstall();
      if (outcome === 'accepted') return;
    }
    setDownloadOpen(true);
  };

  return (
    <div>
      {/* Hero Section matching Screen 1 */}
      <section className="relative overflow-hidden border-b border-electric-100 bg-gradient-to-b from-white via-[#F6F3FF] to-[#EDE9FE]">
        <div className="relative z-10 mx-auto max-w-7xl px-4 pb-0 pt-10 sm:px-6 lg:grid lg:grid-cols-12 lg:items-center lg:gap-12 lg:px-8 lg:pt-16">
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45 }}
            className="text-center lg:col-span-6 lg:pb-16 lg:text-left"
          >
            <h1 className="text-4xl font-black tracking-tight text-[#161032] sm:text-5xl sm:leading-[1.08]">
              Cash ↔ UPI
              <br />
              Made Easy!
            </h1>

            <p className="mx-auto mt-3.5 max-w-md text-base font-medium leading-relaxed text-slate-600 lg:mx-0 sm:text-lg">
              Find people nearby who need what you have. Cash in your pocket. UPI in theirs.
            </p>

            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center lg:justify-start">
              <button
                type="button"
                onClick={handleDownloadClick}
                className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] px-6 py-4 text-base font-extrabold text-white shadow-lg shadow-electric-600/30 transition hover:from-[#5B21B6] hover:to-[#6D28D9] sm:w-auto"
              >
                Download FlipZo App
                <Download className="h-5 w-5" />
              </button>
              <Link
                to="/app/create"
                className="inline-flex items-center justify-center gap-2 rounded-2xl border border-electric-200 bg-white px-6 py-4 text-base font-bold text-electric-700 shadow-sm transition hover:bg-electric-50"
              >
                <Compass className="h-5 w-5" />
                Find Your Match
              </Link>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs font-medium text-slate-500 lg:justify-start">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-fresh-600" />
                No platform wallet
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Lock className="h-4 w-4 text-electric-600" />
                Approx GPS privacy
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-fresh-600" />
                Meetup OTP
              </span>
            </div>
          </motion.div>

          {/* Screen 1 Cityscape + Glowing Location Pin Illustration (mobile hero bottom + desktop visual) */}
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.1 }}
            className="mt-8 lg:col-span-6 lg:mt-0 lg:pb-10"
          >
            <div className="mx-auto max-w-md overflow-hidden rounded-[2rem] border border-electric-200/80 bg-white shadow-card">
              <div className="relative h-44 w-full bg-gradient-to-b from-[#EDE9FE] via-[#DDD6FE] to-[#4C1D95]">
                <svg viewBox="0 0 420 180" fill="none" className="h-full w-full" aria-hidden="true">
                  <path
                    d="M0 180V115H28V82H54V124H76V64H112V120H136V90H168V52H206V118H232V74H264V122H292V60H328V110H354V86H386V116H420V180H0Z"
                    fill="#3B0764"
                    fillOpacity="0.68"
                  />
                  <path
                    d="M0 180V134H42V104H74V138H110V92H144V132H180V88H216V136H252V102H290V130H330V96H368V132H420V180H0Z"
                    fill="#1E1B4B"
                    fillOpacity="0.88"
                  />
                  {/* Glowing road reflection */}
                  <ellipse cx="235" cy="166" rx="110" ry="12" fill="#8B5CF6" fillOpacity="0.4" />
                  {/* Glowing Yellow Pin matching Screen 1 */}
                  <g transform="translate(214, 72)">
                    <circle cx="22" cy="54" r="14" fill="#FACC15" fillOpacity="0.28" />
                    <path
                      d="M22 4C11.5 4 3 12.5 3 23c0 13.8 19 31 19 31s19-17.2 19-31C41 12.5 32.5 4 22 4z"
                      fill="#FBBF24"
                      stroke="#FEF08A"
                      strokeWidth="2"
                    />
                    <circle cx="22" cy="22" r="7" fill="#FFFBEB" />
                  </g>
                </svg>
              </div>
              <div className="flex items-center justify-center gap-5 bg-[#0B0A16] px-4 py-2.5 text-xs font-bold text-white">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-fresh-500" /> Safe
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-fresh-500" /> Fast
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-fresh-500" /> Local
                </span>
              </div>

              {/* Compact Interactive Match Preview */}
              <div className="bg-[#F8F7FC] p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-navy-900">FlipZo Live Match</span>
                  <span className="rounded-full bg-fresh-50 px-2.5 py-0.5 text-[11px] font-bold text-fresh-600">
                    Interactive Preview
                  </span>
                </div>

                {/* Direction Switcher */}
                <div className="mt-4 grid grid-cols-2 gap-2 rounded-2xl bg-slate-200/70 p-1">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('CASH_TO_UPI')}
                    className={`rounded-xl px-3 py-2 text-xs font-bold transition ${
                      previewMode === 'CASH_TO_UPI'
                        ? 'bg-white text-navy-900 shadow-sm'
                        : 'text-slate-600'
                    }`}
                  >
                    I Have Cash
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode('UPI_TO_CASH')}
                    className={`rounded-xl px-3 py-2 text-xs font-bold transition ${
                      previewMode === 'UPI_TO_CASH'
                        ? 'bg-white text-navy-900 shadow-sm'
                        : 'text-slate-600'
                    }`}
                  >
                    I Have UPI
                  </button>
                </div>

                {/* Amount Pill Selector */}
                <div className="mt-3 flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5">
                  <div>
                    <p className="text-[11px] font-medium text-slate-500">
                      {previewMode === 'CASH_TO_UPI' ? 'Cash to hand over' : 'UPI to transfer'}
                    </p>
                    <p className="text-lg font-extrabold text-navy-900">
                      ₹{previewAmount.toLocaleString('en-IN')}
                    </p>
                  </div>
                  <div className="flex gap-1.5">
                    {[500, 1000, 2000].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setPreviewAmount(amt)}
                        className={`rounded-lg px-2 py-1 text-xs font-semibold transition ${
                          previewAmount === amt
                            ? 'bg-electric-600 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        ₹{amt}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Simulated Nearby Map Radar Preview */}
                <div className="relative mt-3 h-40 overflow-hidden rounded-2xl border border-slate-200 bg-gradient-to-br from-electric-50 via-white to-fresh-50 p-3">
                  <div className="absolute inset-0 flex items-center justify-center">
                    <div className="h-32 w-32 rounded-full border border-electric-300/60 bg-electric-500/5" />
                    <div className="absolute h-20 w-20 rounded-full border border-electric-400/60 bg-electric-500/10" />
                    <div className="relative flex h-8 w-8 items-center justify-center rounded-full bg-electric-600 text-white shadow">
                      <MapPin className="h-4 w-4" />
                    </div>
                  </div>
                  <div className="relative flex items-center justify-between">
                    <span className="rounded-lg bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-navy-900 shadow-sm">
                      2 km search radius
                    </span>
                    <span className="rounded-lg bg-fresh-500 px-2 py-1 text-[11px] font-bold text-white shadow-sm">
                      Opposite Match
                    </span>
                  </div>
                  <div className="absolute bottom-3 left-3 rounded-xl border border-slate-200 bg-white/95 px-2.5 py-1.5 text-[11px] shadow-sm">
                    <span className="font-bold text-navy-900">
                      {previewMode === 'CASH_TO_UPI' ? 'UPI Available' : 'Cash Available'}
                    </span>{' '}
                    <span className="text-slate-500">· ~0.6 km</span>
                  </div>
                </div>

                {/* Sample Match Card */}
                <div className="mt-3 rounded-2xl border border-fresh-500/30 bg-white p-3.5 shadow-soft">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-bold text-fresh-600">EXACT AMOUNT MATCH</p>
                      <p className="mt-0.5 text-sm font-bold text-navy-900">
                        {previewMode === 'CASH_TO_UPI'
                          ? `Needs ₹${previewAmount.toLocaleString('en-IN')} Cash · Has UPI`
                          : `Needs ₹${previewAmount.toLocaleString('en-IN')} UPI · Has Cash`}
                      </p>
                      <p className="text-xs text-slate-500">Commercial Hub · ~0.6 km away</p>
                    </div>
                    <Link
                      to="/app/create"
                      className="rounded-xl bg-electric-600 px-3 py-2 text-xs font-bold text-white hover:bg-electric-700"
                    >
                      Try Live
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* Section 1: How CashConnect Works */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <p className="text-xs font-bold uppercase tracking-wider text-electric-600">
            Simple 4-step flow
          </p>
          <h2 className="mt-2 text-2xl font-extrabold text-navy-900 sm:text-3xl">
            How FlipZo works
          </h2>
          <p className="mt-2 text-slate-600">
            Built for instant nearby matching and crystal-clear neighborhood discovery.
          </p>
        </div>

        <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              step: '01',
              title: 'Choose direction & amount',
              desc: 'Select "I Have Cash" or "I Have UPI", enter the rupee amount, and pick your radius.',
              icon: Banknote,
            },
            {
              step: '02',
              title: 'Discover nearby matches',
              desc: 'Our geospatial engine finds real users nearby with the exact opposite requirement.',
              icon: Compass,
            },
            {
              step: '03',
              title: 'Accept & coordinate in chat',
              desc: 'Send or accept an invitation, agree on a public meetup point via protected chat.',
              icon: MessageSquare,
            },
            {
              step: '04',
              title: 'Exchange & confirm',
              desc: 'Complete cash & UPI directly face-to-face, then both parties confirm completion.',
              icon: CheckCircle2,
            },
          ].map((item) => (
            <div
              key={item.step}
              className="rounded-2xl border border-slate-200 bg-white p-6 shadow-soft"
            >
              <div className="flex items-center justify-between">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-electric-50 text-electric-600">
                  <item.icon className="h-5 w-5" />
                </div>
                <span className="text-xs font-extrabold text-slate-400">{item.step}</span>
              </div>
              <h3 className="mt-4 text-base font-bold text-navy-900">{item.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Section 2: Two-Way Cash and UPI Exchange */}
      <section className="border-y border-slate-200 bg-white py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-wider text-electric-600">
              Symmetric matching
            </p>
            <h2 className="mt-2 text-2xl font-extrabold text-navy-900 sm:text-3xl">
              Built for both sides of the exchange
            </h2>
          </div>

          <div className="mt-8 grid gap-6 md:grid-cols-2">
            <div className="rounded-3xl border border-emerald-200 bg-emerald-50/40 p-7">
              <div className="inline-flex items-center gap-2 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">
                <Banknote className="h-4 w-4" />
                MODE A: CASH TO UPI
              </div>
              <h3 className="mt-4 text-xl font-bold text-navy-900">
                I Have Physical Cash, Need UPI
              </h3>
              <p className="mt-2 text-sm text-slate-600">
                Have ₹1,000 in notes and need digital balance in your bank account? Tap{' '}
                <strong>Find Nearby</strong> and get matched with someone nearby who has UPI
                ready and needs cash.
              </p>
            </div>

            <div className="rounded-3xl border border-electric-200 bg-electric-50/40 p-7">
              <div className="inline-flex items-center gap-2 rounded-full bg-electric-100 px-3 py-1 text-xs font-bold text-electric-800">
                <Smartphone className="h-4 w-4" />
                MODE B: UPI TO CASH
              </div>
              <h3 className="mt-4 text-xl font-bold text-navy-900">
                I Have UPI Balance, Need Cash
              </h3>
              <p className="mt-2 text-sm text-slate-600">
                Need physical notes without hunting for an ATM? Select{' '}
                <strong>I Have UPI</strong>, choose your radius, and connect with nearby users
                looking to convert cash into UPI.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 3 & 4: How Nearby Matching Works + Trust & Safety */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-2">
          <div className="rounded-3xl border border-slate-200 bg-white p-7 shadow-soft">
            <p className="text-xs font-bold uppercase tracking-wider text-electric-600">
              Real-time matching engine
            </p>
            <h2 className="mt-2 text-2xl font-extrabold text-navy-900">
              How nearby matching works
            </h2>
            <ul className="mt-6 space-y-4 text-sm text-slate-600">
              <li className="flex gap-3">
                <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-electric-600" />
                <span>
                  <strong className="text-navy-900">Geospatial radius search:</strong> Powered
                  by MongoDB 2dsphere queries across 1 km, 2 km, 5 km, 10 km, or custom radii.
                </span>
              </li>
              <li className="flex gap-3">
                <ArrowLeftRight className="mt-0.5 h-5 w-5 shrink-0 text-electric-600" />
                <span>
                  <strong className="text-navy-900">Exact amount priority:</strong> Exact
                  rupee matches rank first. Partial amounts are matched only when both users
                  explicitly opt in.
                </span>
              </li>
              <li className="flex gap-3">
                <Clock className="mt-0.5 h-5 w-5 shrink-0 text-electric-600" />
                <span>
                  <strong className="text-navy-900">Atomic reservation:</strong> First
                  acceptance atomically locks the match so two users never accept the same
                  request twice.
                </span>
              </li>
            </ul>
          </div>

          <div className="rounded-3xl border border-slate-200 bg-white p-7 shadow-soft">
            <p className="text-xs font-bold uppercase tracking-wider text-fresh-600">
              Trust & safety architecture
            </p>
            <h2 className="mt-2 text-2xl font-extrabold text-navy-900">
              Built for safer peer coordination
            </h2>
            <ul className="mt-6 space-y-4 text-sm text-slate-600">
              <li className="flex gap-3">
                <Shield className="mt-0.5 h-5 w-5 shrink-0 text-fresh-600" />
                <span>
                  <strong className="text-navy-900">Privacy-first coordinates:</strong> Only
                  approximate areas appear before acceptance. Phone numbers and emails stay
                  private.
                </span>
              </li>
              <li className="flex gap-3">
                <Lock className="mt-0.5 h-5 w-5 shrink-0 text-fresh-600" />
                <span>
                  <strong className="text-navy-900">Protected chat guardrails:</strong>{' '}
                  Automatic redaction prevents accidental sharing of UPI PINs, OTPs, or card
                  numbers.
                </span>
              </li>
              <li className="flex gap-3">
                <Users className="mt-0.5 h-5 w-5 shrink-0 text-fresh-600" />
                <span>
                  <strong className="text-navy-900">Dual confirmation & dispute trail:</strong>{' '}
                  Both sides must independently confirm, or either party can raise an audited
                  dispute.
                </span>
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* Section 5: Why CashConnect */}
      <section className="border-y border-slate-200 bg-white py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <h2 className="text-2xl font-extrabold text-navy-900 sm:text-3xl">
              Why FlipZo
            </h2>
            <p className="mt-2 text-slate-600">
              Eliminate awkward group messages, dead ATMs, and shopkeeper refusals.
            </p>
          </div>
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            {[
              {
                title: 'Zero custody risk',
                body: 'FlipZo never holds or pools your money. You transact directly with your matched peer.',
              },
              {
                title: 'Hyperlocal & immediate',
                body: 'Live Socket.IO matching alerts compatible people in your neighborhood within seconds.',
              },
              {
                title: 'Transparent reputation',
                body: 'Review verification levels, completed exchange counts, and cancellation history before meeting.',
              },
            ].map((card) => (
              <div
                key={card.title}
                className="rounded-2xl border border-slate-200 bg-slate-50/70 p-6"
              >
                <h3 className="text-base font-bold text-navy-900">{card.title}</h3>
                <p className="mt-2 text-sm text-slate-600">{card.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Section 6: FAQ */}
      <section className="mx-auto max-w-4xl px-4 py-16 sm:px-6 lg:px-8">
        <h2 className="text-center text-2xl font-extrabold text-navy-900 sm:text-3xl">
          Frequently asked questions
        </h2>
        <div className="mt-8 space-y-3">
          {faqs.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div
                key={item.q}
                className="rounded-2xl border border-slate-200 bg-white shadow-soft"
              >
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  className="flex w-full items-center justify-between px-5 py-4 text-left text-sm font-bold text-navy-900 sm:text-base"
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-slate-500 transition ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="border-t border-slate-100 px-5 py-4 text-sm leading-relaxed text-slate-600">
                    {item.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Section 6.5: Legal & Regulatory Transparency */}
      <section className="mx-auto max-w-7xl px-4 pb-12 sm:px-6 lg:px-8">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-soft sm:p-8">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-navy-900 text-white">
                <Scale className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-navy-900">
                  Legal &amp; Regulatory Disclosure
                </h2>
                <p className="mt-1 max-w-2xl text-sm text-slate-600">
                  FlipZo acts strictly as a hyperlocal peer-to-peer matching directory. We do
                  not collect, pool, hold, escrow, or transfer money, and confirmations are
                  participant self-reported.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link
                to="/legal"
                className="rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold text-navy-900 hover:bg-slate-200"
              >
                Read Legal Info
              </Link>
              <Link
                to="/terms"
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                Terms &amp; Privacy
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Section 7: Final CTA */}
      <section className="mx-auto max-w-7xl px-4 pb-16 sm:px-6 lg:px-8">
        <div className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#1E1B4B] via-[#312E81] to-[#6D28D9] px-6 py-12 text-center text-white shadow-card sm:px-12">
          <h2 className="text-2xl font-extrabold sm:text-3xl">
            Download the FlipZo App &amp; Start Matching Nearby
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-sm text-violet-100 sm:text-base">
            Install FlipZo directly on your Android or iPhone in seconds — get real-time nearby
            match alerts, 4-digit Meetup OTP verification, and AI Call Support.
          </p>
          <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
            <button
              type="button"
              onClick={handleDownloadClick}
              className="inline-flex items-center justify-center gap-2 rounded-2xl bg-white px-7 py-3.5 text-sm font-extrabold text-electric-700 shadow-lg transition hover:bg-electric-50"
            >
              <Download className="h-4 w-4" />
              Download Our App Now
            </button>
            <Link
              to="/login"
              className="rounded-2xl bg-electric-500 px-7 py-3.5 text-sm font-bold text-white shadow-md transition hover:bg-electric-600"
            >
              Open Mobile Web App
            </Link>
            <Link
              to="/safety"
              className="rounded-2xl border border-white/25 bg-white/10 px-7 py-3.5 text-sm font-semibold text-white transition hover:bg-white/20"
            >
              Read Safety Guidelines
            </Link>
          </div>
        </div>
      </section>

      <DownloadAppModal open={downloadOpen} onClose={() => setDownloadOpen(false)} />
    </div>
  );
}
