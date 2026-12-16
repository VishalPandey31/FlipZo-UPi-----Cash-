import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Download, Share, Smartphone, X } from 'lucide-react';
import { ANDROID_APK_URL, isIosDevice, usePwaInstall } from '../../hooks/usePwaInstall';

export function DownloadAppModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const { canPromptInstall, isInstalled, triggerInstall } = usePwaInstall();
  const [installing, setInstalling] = useState(false);
  const [installedNow, setInstalledNow] = useState(false);
  const [showInstructions, setShowInstructions] = useState(false);

  const apkUrl = ANDROID_APK_URL;
  const isIOS = isIosDevice();

  if (!open) return null;

  const installed = isInstalled || installedNow;

  const handleInstall = async () => {
    if (canPromptInstall) {
      setInstalling(true);
      try {
        const outcome = await triggerInstall();
        if (outcome === 'accepted') {
          setInstalledNow(true);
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
      <div className="relative w-full max-w-[340px] overflow-hidden rounded-[2rem] bg-white px-6 pb-7 pt-8 text-center shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close download modal"
          className="absolute right-4 top-4 rounded-full p-1.5 text-slate-400 transition hover:bg-electric-50 hover:text-navy-900"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-[1.4rem] bg-gradient-to-br from-[#6D28D9] via-[#4C1D95] to-[#1E1B4B] shadow-xl shadow-electric-600/30">
          <span className="select-none text-4xl font-black italic tracking-tighter text-white drop-shadow">
            Fz
          </span>
        </div>

        <h2 id="download-app-title" className="mt-5 text-[22px] font-extrabold tracking-tight text-navy-900">
          Install FlipZo App
        </h2>
        <p className="mt-1.5 text-sm font-medium leading-snug text-slate-500">
          Install FlipZo directly on your phone — full screen, fast GPS, biometric & live camera.
        </p>

        {installed && isIOS ? (
          <div className="mt-6 rounded-2xl border border-fresh-100 bg-fresh-50 p-4 text-left">
            <div className="flex items-center gap-2 text-sm font-bold text-fresh-600">
              <CheckCircle2 className="h-5 w-5 shrink-0" />
              FlipZo Installed on Device!
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Open FlipZo directly from your phone&apos;s Home Screen or App Drawer.
            </p>
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate('/welcome?app=1');
              }}
              className="mt-3 w-full rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] py-3 text-sm font-bold text-white shadow-md"
            >
              Open FlipZo App
            </button>
          </div>
        ) : (
          <div className="mt-6 space-y-2.5">
            {apkUrl && !isIOS ? (
              <>
                <a
                  href={apkUrl}
                  download="FlipZo.apk"
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => setShowInstructions(true)}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] px-5 py-3.5 text-base font-bold text-white shadow-lg shadow-electric-600/30 transition hover:from-[#5B21B6] hover:to-[#6D28D9]"
                >
                  <Smartphone className="h-4 w-4" />
                  Download Android APK
                </a>
                <p className="rounded-xl bg-amber-50 px-3 py-2 text-left text-[11px] font-medium leading-relaxed text-amber-900">
                  <strong>Install Issue Fix:</strong> Purana Chrome FlipZo shortcut pehle uninstall karein. Agar Android puche toh{' '}
                  <strong>Allow from this source</strong> &amp; Play Protect par{' '}
                  <strong>More details → Install anyway</strong> dabaein.
                </p>
              </>
            ) : (
              <button
                type="button"
                onClick={handleInstall}
                disabled={installing}
                className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#6D28D9] to-[#7C3AED] px-5 py-3.5 text-base font-bold text-white shadow-lg shadow-electric-600/30 transition hover:from-[#5B21B6] hover:to-[#6D28D9] disabled:opacity-60"
              >
                <Download className="h-4 w-4" />
                {installing ? 'Installing...' : canPromptInstall ? 'Install App Now' : 'Install FlipZo on iPhone'}
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="w-full rounded-2xl py-2 text-sm font-bold text-electric-700 transition hover:bg-electric-50"
            >
              Close
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                navigate('/login');
              }}
              className="w-full pt-1 text-xs font-semibold text-slate-400 underline-offset-2 hover:text-electric-600 hover:underline"
            >
              Admin / Desktop Portal Login →
            </button>
          </div>
        )}

        {showInstructions && !(installed && isIOS) && (
          <div className="mt-4 rounded-2xl border border-electric-100 bg-electric-50/70 p-3.5 text-left text-xs text-slate-700">
            <div className="flex items-center gap-2 font-bold text-navy-900">
              <Smartphone className="h-4 w-4 text-electric-600" />
              {isIOS ? 'Install on iPhone / Safari' : 'Real Android APK Install Steps'}
            </div>
            {isIOS ? (
              <p className="mt-1.5 leading-relaxed">
                1. Bottom me <Share className="inline h-3.5 w-3.5 text-electric-600" /> <strong>Share</strong> icon dabao.
                <br />
                2. <strong className="text-navy-900">&quot;Add to Home Screen&quot;</strong> select karke <strong>Add</strong> dabao.
              </p>
            ) : (
              <p className="mt-1.5 leading-relaxed">
                1. Chrome notification me <strong className="text-navy-900">FlipZo.apk</strong> download complete hone do (sirf file download ke liye Chrome use hota hai).
                <br />
                2. <strong className="text-navy-900">Files app → Downloads → .apk</strong> par tap karo aur{' '}
                <strong className="text-navy-900">Install</strong> dabao (purana Chrome FlipZo shortcut pehle Uninstall kar dena!).
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
