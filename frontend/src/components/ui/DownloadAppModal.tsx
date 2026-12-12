import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Share, Smartphone, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function DownloadAppModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [showInstructions, setShowInstructions] = useState(false);

  const isIOS =
    typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  if (!open) return null;

  const handleInstall = async () => {
    if (deferredPrompt) {
      setInstalling(true);
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice.outcome === 'accepted') {
          setInstalled(true);
          setDeferredPrompt(null);
          return;
        }
      } finally {
        setInstalling(false);
      }
    }
    setShowInstructions(true);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#161032]/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="download-app-title"
    >
      <div className="relative w-full max-w-[330px] overflow-hidden rounded-[2rem] bg-white px-6 pb-7 pt-8 text-center shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close download modal"
          className="absolute right-4 top-4 rounded-full p-1.5 text-slate-400 transition hover:bg-electric-50 hover:text-navy-900"
        >
          <X className="h-5 w-5" />
        </button>

        {/* Glossy Dark Indigo-to-Violet Fz Icon matching Screen 2 */}
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-[1.4rem] bg-gradient-to-br from-[#6D28D9] via-[#4C1D95] to-[#1E1B4B] shadow-xl shadow-electric-600/30">
          <span className="select-none text-4xl font-black italic tracking-tighter text-white drop-shadow">
            Fz
          </span>
        </div>

        <h2 id="download-app-title" className="mt-5 text-[22px] font-extrabold tracking-tight text-navy-900">
          Install FlipZo App
        </h2>
        <p className="mt-1.5 text-sm font-medium leading-snug text-slate-500">
          Get the app for a better experience!
        </p>

        {installed ? (
          <div className="mt-6 rounded-2xl border border-fresh-100 bg-fresh-50 p-4 text-left">
            <div className="flex items-center gap-2 text-sm font-bold text-fresh-600">
              <CheckCircle2 className="h-5 w-5 shrink-0" />
              Added to Home Screen!
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Launch FlipZo anytime right from your home screen.
            </p>
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate('/login');
              }}
              className="mt-3 w-full rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] py-3 text-sm font-bold text-white shadow-md"
            >
              Open FlipZo App
            </button>
          </div>
        ) : (
          <div className="mt-6 space-y-2.5">
            <button
              type="button"
              onClick={handleInstall}
              disabled={installing}
              className="w-full rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] px-5 py-3.5 text-base font-bold text-white shadow-lg shadow-electric-600/30 transition hover:from-[#5B21B6] hover:to-[#6D28D9] disabled:opacity-60"
            >
              {installing ? 'Installing...' : 'Install'}
            </button>

            <button
              type="button"
              onClick={onClose}
              className="w-full rounded-2xl py-2 text-sm font-bold text-electric-700 transition hover:bg-electric-50"
            >
              Maybe Later
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                navigate('/login');
              }}
              className="w-full pt-1 text-xs font-semibold text-slate-400 underline-offset-2 hover:text-electric-600 hover:underline"
            >
              Open Mobile Web App Now →
            </button>
          </div>
        )}

        {showInstructions && !installed && (
          <div className="mt-4 rounded-2xl border border-electric-100 bg-electric-50/70 p-3.5 text-left text-xs text-slate-700">
            <div className="flex items-center gap-2 font-bold text-navy-900">
              <Smartphone className="h-4 w-4 text-electric-600" />
              {isIOS ? 'Install on iPhone / Safari' : 'Install on Android / Chrome'}
            </div>
            {isIOS ? (
              <p className="mt-1 leading-relaxed">
                Tap <Share className="inline h-3.5 w-3.5 text-electric-600" /> Share →{' '}
                <strong className="text-navy-900">Add to Home Screen</strong>.
              </p>
            ) : (
              <p className="mt-1 leading-relaxed">
                Open Chrome menu (<strong className="text-navy-900">⋮</strong>) →{' '}
                <strong className="text-navy-900">Install app</strong> or{' '}
                <strong className="text-navy-900">Add to Home screen</strong>.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
