import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckSquare, PhoneCall, Share2, ShieldAlert, ShieldCheck, Square } from 'lucide-react';

interface PreHandoverSafetyChecklistProps {
  counterpartyName: string;
  agreedAmount: number;
  direction: string;
  onReadyChange: (ready: boolean) => void;
  onNameMismatchCancel?: () => void;
}

export function PreHandoverSafetyChecklist({
  counterpartyName,
  agreedAmount,
  direction,
  onReadyChange,
  onNameMismatchCancel,
}: PreHandoverSafetyChecklistProps) {
  const [checks, setChecks] = useState({
    publicSpot: false,
    bankNameMatched: false,
    bankCreditConfirmed: false,
    notesVerified: false,
  });

  const allChecked =
    checks.publicSpot &&
    checks.bankNameMatched &&
    checks.bankCreditConfirmed &&
    checks.notesVerified;

  useEffect(() => {
    onReadyChange(allChecked);
  }, [allChecked, onReadyChange]);

  const toggle = (key: keyof typeof checks) => {
    setChecks((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const items: Array<{ key: keyof typeof checks; title: string; detail: string }> = [
    {
      key: 'publicSpot',
      title: 'Verified Public Meetup Spot (CCTV)',
      detail: 'Exchanging in a crowded mall, bank ATM lobby, or metro gate — not a secluded spot.',
    },
    {
      key: 'bankNameMatched',
      title: `UPI / Bank Name Matches "${counterpartyName}"`,
      detail: `Check GPay / PhonePe / Paytm screen: receiver or sender banking name matches ${counterpartyName}. Never pay a 3rd-party or friend QR.`,
    },
    {
      key: 'bankCreditConfirmed',
      title:
        direction === 'CASH_TO_UPI'
          ? 'Own Bank SMS / UPI Credit Verified'
          : 'UPI App Paid Directly to Counterparty',
      detail:
        direction === 'CASH_TO_UPI'
          ? `Confirm ₹${agreedAmount.toLocaleString('en-IN')} credited in YOUR bank/UPI app. Never trust screenshots or payment requests.`
          : `Never accept third-party UPI payers without matching ${counterpartyName}'s verified account.`,
    },
    {
      key: 'notesVerified',
      title: 'Physical Cash Count & RBI Security Thread Checked',
      detail: 'Count every note carefully and verify watermark + colour-shift RBI strip before tapping confirm.',
    },
  ];

  return (
    <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-700" />
          <p className="text-xs font-extrabold uppercase tracking-wider text-emerald-900">
            Mandatory Fraud-Shield Checklist
          </p>
        </div>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
            allChecked
              ? 'bg-emerald-600 text-white'
              : 'bg-amber-100 text-amber-800'
          }`}
        >
          {Object.values(checks).filter(Boolean).length}/4 Checked
        </span>
      </div>

      <div className="mt-2.5 space-y-2">
        {items.map((item) => {
          const checked = checks[item.key];
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => toggle(item.key)}
              className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2 text-left transition ${
                checked
                  ? 'border-emerald-300 bg-white text-emerald-950'
                  : 'border-emerald-200/70 bg-white/75 text-slate-700 hover:bg-white'
              }`}
            >
              {checked ? (
                <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <Square className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              )}
              <div>
                <p className="text-xs font-bold leading-snug">{item.title}</p>
                <p className="mt-0.5 text-[11px] leading-snug text-slate-500">{item.detail}</p>
              </div>
            </button>
          );
        })}
      </div>

      {!allChecked && (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] font-semibold text-amber-800">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          Tick all 4 safety checks above to unlock Final Confirmation.
        </p>
      )}
      {onNameMismatchCancel && (
        <button
          type="button"
          onClick={onNameMismatchCancel}
          className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] font-bold text-rose-700 hover:bg-rose-100"
        >
          Banking Name Match Nahi Hua? Cancel Exchange
        </button>
      )}
    </div>
  );
}

interface EmergencySafetyStripProps {
  exchangeCode?: string;
  counterpartyName?: string;
  areaLabel?: string;
  agreedAmount?: number;
}

export function EmergencySafetyStrip({
  exchangeCode,
  counterpartyName,
  areaLabel,
  agreedAmount,
}: EmergencySafetyStripProps) {
  const [sharedMsg, setSharedMsg] = useState('');

  const handleShareMeetup = async () => {
    const summary = [
      'FlipZo Safety Check-In:',
      counterpartyName ? `Meeting ${counterpartyName}` : 'Peer exchange meetup',
      agreedAmount ? `Amount: ₹${agreedAmount.toLocaleString('en-IN')}` : '',
      areaLabel ? `Area: ${areaLabel}` : '',
      exchangeCode ? `Exchange Code: ${exchangeCode}` : '',
      'I will confirm when done safely.',
    ]
      .filter(Boolean)
      .join(' · ');

    try {
      if (navigator.share) {
        await navigator.share({ title: 'FlipZo Live Meetup Safety', text: summary });
        setSharedMsg('Shared');
        return;
      }
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(summary);
        setSharedMsg('Copied details');
        setTimeout(() => setSharedMsg(''), 2500);
      }
    } catch {
      // User dismissed native share sheet
    }
  };

  return (
    <div className="mt-3 rounded-2xl border border-rose-200/80 bg-rose-50/70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-rose-800">
          <ShieldAlert className="h-3.5 w-3.5" />
          Emergency & Cyber Safety
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <a
            href="tel:112"
            className="inline-flex items-center gap-1 rounded-xl bg-rose-600 px-2.5 py-1.5 text-[11px] font-extrabold text-white shadow-sm hover:bg-rose-700"
          >
            <PhoneCall className="h-3 w-3" />
            SOS 112
          </a>
          <a
            href="tel:1930"
            className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-white px-2.5 py-1.5 text-[11px] font-extrabold text-rose-800 hover:bg-rose-100"
          >
            Cyber 1930
          </a>
          <button
            type="button"
            onClick={handleShareMeetup}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
          >
            <Share2 className="h-3 w-3" />
            {sharedMsg || 'Share Meetup'}
          </button>
        </div>
      </div>
    </div>
  );
}
