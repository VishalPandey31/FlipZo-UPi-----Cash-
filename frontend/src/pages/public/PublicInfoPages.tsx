import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Mail,
  MapPin,
  Shield,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { FlipZoAiConcierge } from '../../components/ai/FlipZoAiConcierge';

export function HowItWorksPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-extrabold text-navy-900">How FlipZo Works</h1>
      <p className="mt-3 text-slate-600">
        FlipZo connects people nearby who hold opposite forms of money — physical cash and
        UPI — so both get what they need without ATM hunts or awkward group messages.
      </p>

      <div className="mt-8 space-y-5">
        {[
          {
            title: '1. Select your exchange direction',
            text: 'Pick "I Have Cash, Need UPI" or "I Have UPI, Need Cash". Enter the exact rupee amount and choose whether partial matches are allowed.',
          },
          {
            title: '2. Set your nearby search radius',
            text: 'Choose 1 km, 2 km, 5 km, 10 km, or a custom radius. FlipZo uses approximate coordinates during discovery so your exact address stays private.',
          },
          {
            title: '3. Review ranked nearby matches & invite',
            text: 'See compatible requests ranked by amount match, distance, verification level, and exchange reliability. Send a match invitation or receive instant alerts.',
          },
          {
            title: '4. Coordinate in chat & meet safely',
            text: 'Once accepted, both participants agree on a busy, daylight public location in private chat, complete the handover directly, and independently confirm completion.',
          },
        ].map((step) => (
          <div
            key={step.title}
            className="rounded-2xl border border-slate-200 bg-white p-6 shadow-soft"
          >
            <h2 className="text-lg font-bold text-navy-900">{step.title}</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">{step.text}</p>
          </div>
        ))}
      </div>

      <div className="mt-8">
        <Link
          to="/app/create"
          className="inline-flex items-center gap-2 rounded-2xl bg-electric-600 px-6 py-3 text-sm font-bold text-white hover:bg-electric-700"
        >
          <ArrowLeftRight className="h-4 w-4" />
          Start Matching Now
        </Link>
      </div>
    </div>
  );
}

export function AboutPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-extrabold text-navy-900">About FlipZo</h1>
      <p className="mt-4 text-base leading-relaxed text-slate-600">
        FlipZo was designed to solve an everyday coordination gap in hyperlocal
        commerce: one person has physical cash in hand and needs digital UPI balance, while
        another person nearby has UPI balance and urgently needs physical cash.
      </p>
      <div className="mt-8 grid gap-6 sm:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-soft">
          <h2 className="text-base font-bold text-navy-900">Pure Coordination Model</h2>
          <p className="mt-2 text-sm text-slate-600">
            FlipZo does not operate as a bank, payment aggregator, wallet, or escrow
            intermediary. All transfers happen directly between peers.
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-soft">
          <h2 className="text-base font-bold text-navy-900">Privacy & Safety First</h2>
          <p className="mt-2 text-sm text-slate-600">
            We minimize personal data exposure, protect coordinates before acceptance, and
            enforce dual-party confirmation with audited dispute support.
          </p>
        </div>
      </div>
    </div>
  );
}

export function SafetyPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      {/* Screen 16 Safety First Hero Card */}
      <div className="rounded-[2rem] border border-electric-100 bg-white p-6 text-center shadow-card sm:p-8">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-[#8B5CF6] to-[#6D28D9] text-white shadow-lg shadow-electric-600/25">
          <ShieldCheck className="h-8 w-8" />
        </div>
        <div className="mt-4 inline-flex items-center gap-2 rounded-full bg-fresh-50 px-3 py-1 text-xs font-bold text-fresh-600">
          Safety &amp; Trust Guidelines
        </div>
        <h1 className="mt-3 text-3xl font-extrabold text-navy-900">
          Safety First 🔒
        </h1>
        <p className="mx-auto mt-2 max-w-lg text-sm text-slate-600">
          Staying safe on every hyperlocal peer exchange — zero wallet custody, public meetups,
          and 4-digit OTP verification.
        </p>
      </div>

      <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <p>
            <strong>Important Disclaimer:</strong> FlipZo connects peers and records
            self-reported confirmations. FlipZo does not hold funds, certify bank/UPI
            settlements, or guarantee any participant’s conduct or payment.
          </p>
        </div>
      </div>

      <div className="mt-6 grid gap-5 sm:grid-cols-2">
        {[
          {
            icon: Sun,
            title: 'Meet in daylight at busy public places',
            desc: 'Choose metro stations, malls, bank branches, or busy commercial cafes. Never meet in isolated areas or private residences.',
          },
          {
            icon: CheckCircle2,
            title: 'Verify UPI receipt in your own bank/UPI app',
            desc: 'Never rely on screenshots or SMS alerts alone. Always open your official UPI or banking app to verify funds settled before handing over cash.',
          },
          {
            icon: Shield,
            title: 'Never share PINs, OTPs, or passwords',
            desc: 'You never need a PIN or OTP to receive UPI funds. FlipZo chat automatically redacts sensitive credentials.',
          },
          {
            icon: MapPin,
            title: 'Count cash carefully before confirming',
            desc: 'Inspect notes carefully at the meetup spot and tap Confirm only after both sides have completed their part.',
          },
        ].map((item) => (
          <div
            key={item.title}
            className="rounded-3xl border border-electric-100 bg-white p-6 shadow-soft"
          >
            <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-electric-50 text-electric-600">
              <item.icon className="h-5 w-5" />
            </div>
            <h2 className="mt-3 text-base font-bold text-navy-900">{item.title}</h2>
            <p className="mt-1.5 text-sm text-slate-600">{item.desc}</p>
          </div>
        ))}
      </div>

      <div className="mt-8 text-center">
        <Link
          to="/contact"
          className="inline-flex items-center justify-center rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] px-7 py-3.5 text-sm font-extrabold text-white shadow-lg shadow-electric-600/25 hover:from-[#5B21B6] hover:to-[#6D28D9]"
        >
          Contact Support →
        </Link>
      </div>
    </div>
  );
}

export function FaqPage() {
  const items = [
    {
      q: 'What are the exchange limits?',
      a: 'Default configurable limits are ₹100 minimum and ₹50,000 maximum per exchange request, within up to a 25 km radius.',
    },
    {
      q: 'Can I accept a partial amount?',
      a: 'Only if both you and the matched counterparty explicitly enabled "Allow partial amount matches" and the overlapping amount falls within both bounds.',
    },
    {
      q: 'Does FlipZo verify bank transfers?',
      a: 'No. Always check your own UPI/bank app directly. Confirmations recorded in FlipZo are self-reported by participants.',
    },
    {
      q: 'How do I report suspicious behavior or a dispute?',
      a: 'Inside any active match or exchange history item, use the Report or Raise Dispute action to create an audited safety ticket.',
    },
  ];
  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-extrabold text-navy-900">Frequently Asked Questions</h1>
      <div className="mt-8 space-y-4">
        {items.map((i) => (
          <div key={i.q} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-soft">
            <h2 className="text-base font-bold text-navy-900">{i.q}</h2>
            <p className="mt-2 text-sm text-slate-600">{i.a}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ContactPage() {
  const [submitted, setSubmitted] = useState(false);

  return (
    <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-extrabold text-navy-900">Contact FlipZo & AI Concierge</h1>
      <p className="mt-2 text-sm text-slate-600">
        No nearby match found? Talk directly to our FlipZo AI Concierge via Voice Call or
        Chat — AI searches wider radii for real peers or helps you right away.
      </p>

      <div className="mt-8 grid gap-8 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <FlipZoAiConcierge initialMode="CALL" />
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-soft lg:col-span-5">
          <h2 className="text-lg font-extrabold text-navy-900">Send Written Support Ticket</h2>
          <p className="mt-1 text-xs text-slate-500">
            For account restrictions, verification reviews, or general questions.
          </p>
          {submitted ? (
            <div className="py-8 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-fresh-600" />
              <h3 className="mt-3 text-lg font-bold text-navy-900">Inquiry noted</h3>
              <p className="mt-1 text-sm text-slate-600">
                For active exchange disputes, log in and submit directly via your Match Room
                so it links to your audit log.
              </p>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setSubmitted(true);
              }}
              className="mt-5 space-y-4"
            >
              <div>
                <label className="block text-sm font-semibold text-navy-900">Full Name</label>
                <input
                  required
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-electric-600"
                  placeholder="Your name"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-navy-900">Email</label>
                <input
                  required
                  type="email"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-electric-600"
                  placeholder="you@example.com"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-navy-900">Message</label>
                <textarea
                  required
                  rows={4}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-electric-600"
                  placeholder="Describe how we can help..."
                />
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-2 rounded-xl bg-electric-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-electric-700"
              >
                <Mail className="h-4 w-4" />
                Send Message
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export function TermsPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
      <div className="relative overflow-hidden rounded-[2rem] border border-electric-100 bg-white p-7 shadow-card">
        <h1 className="text-3xl font-extrabold text-navy-900">Terms &amp; Conditions</h1>
        <p className="mt-1 text-sm text-slate-500">
          By using FlipZo, you agree to our transparent non-custodial peer matching terms.
        </p>
        <div className="mt-6 space-y-5 text-sm leading-relaxed text-slate-600">
        <p>
          <strong>1. Platform Role:</strong> FlipZo provides hyperlocal peer discovery and
          coordination tools only. FlipZo does not collect, pool, hold, escrow, transmit,
          or guarantee customer funds.
        </p>
        <p>
          <strong>2. User Responsibility:</strong> Users are solely responsible for verifying
          physical currency authenticity and confirming settled UPI transfers in their own
          banking/UPI apps before completing an exchange.
        </p>
        <p>
          <strong>3. Prohibited Conduct:</strong> Sharing payment credentials (UPI PINs, OTPs,
          passwords), harassment, fraudulent confirmations, or commercial money-laundering
          activity will result in immediate account suspension and audit escalation.
        </p>
        <p>
          <strong>4. Self-Reported Confirmations:</strong> Exchange completion records reflect
          user-submitted confirmations and are not bank-certified settlement proofs.
        </p>
        </div>
      </div>
    </div>
  );
}

export function PrivacyPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-extrabold text-navy-900">Privacy Policy</h1>
      <div className="mt-6 space-y-5 rounded-3xl border border-slate-200 bg-white p-7 text-sm leading-relaxed text-slate-600 shadow-soft">
        <p>
          <strong>1. Location Privacy:</strong> FlipZo uses browser geolocation solely when
          you initiate an active exchange request. Public discovery APIs and maps display
          approximate neighborhood coordinates only, never your exact home address.
        </p>
        <p>
          <strong>2. Contact & Document Confidentiality:</strong> Mobile numbers, email
          addresses, and optional verification documents are never shared with other users.
        </p>
        <p>
          <strong>3. Data Retention:</strong> Active search requests automatically expire after
          your chosen window, and notifications follow a bounded retention schedule.
        </p>
      </div>
    </div>
  );
}

export function LegalInfoPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
      <div className="rounded-[2rem] border border-electric-100 bg-white p-7 shadow-card">
        <span className="inline-flex rounded-full bg-electric-50 px-3 py-1 text-xs font-bold text-electric-700">
          FlipZo Compliance
        </span>
        <h1 className="mt-3 text-3xl font-extrabold text-navy-900">Legal &amp; Compliance Information</h1>
        <p className="mt-2 text-sm text-slate-600">
          Clear disclosures on how FlipZo operates, what we do not do, and user responsibilities.
        </p>
        <div className="mt-6 space-y-5 text-sm leading-relaxed text-slate-600">
        <p>
          <strong>1. Non-Custodial Matching Platform:</strong> FlipZo is strictly a peer-to-peer
          discovery and coordination platform. FlipZo is not a bank, NBFC, payment aggregator,
          wallet, or escrow intermediary, and never collects, holds, pools, or transmits money.
        </p>
        <p>
          <strong>2. No Bank-Certified Verification:</strong> All completion records inside the
          FlipZo app are self-reported by the participating peers. Always verify settled UPI
          receipts in your official bank or UPI app before handing over physical cash.
        </p>
        <p>
          <strong>3. Face-to-Face Meetup OTP &amp; Public Safety:</strong> Every accepted match
          generates a 4-digit Meetup PIN verified face-to-face. Users must meet only in well-lit,
          busy commercial public places during daylight hours.
        </p>
        <p>
          <strong>4. AML / Prohibited Use Policy:</strong> Commercial money-changing, fraud,
          counterfeit currency circulation, or credential solicitation is strictly prohibited. All
          disputes and reports are logged in immutable audit trails for compliance review.
        </p>
        <div className="flex flex-wrap gap-3 pt-2">
          <Link to="/terms" className="text-xs font-bold text-electric-600 hover:underline">
            View Terms &amp; Conditions →
          </Link>
          <Link to="/privacy" className="text-xs font-bold text-electric-600 hover:underline">
            View Privacy Policy →
          </Link>
        </div>
        </div>
      </div>
    </div>
  );
}
