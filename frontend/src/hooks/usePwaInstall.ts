import { useEffect, useState } from 'react';

export const ANDROID_APK_URL =
  (import.meta.env.VITE_ANDROID_APK_URL as string | undefined)?.trim() ||
  'https://github.com/VishalPandey31/FlipZo-UPi-----Cash-/releases/download/v1.6.0-build12/FlipZo-v1.6.0-build12.apk';

export function isIosDevice(): boolean {
  return typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent);
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const LAUNCHED_AS_APP_SESSION_KEY = 'flipzo_launched_as_app';

export function isStandaloneAppMode(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  const mqStandalone = Boolean(
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
      window.matchMedia?.('(display-mode: minimal-ui)')?.matches
  );
  const iosStandalone = Boolean(nav.standalone);
  const queryAppLaunch =
    typeof window.location?.search === 'string' &&
    new URLSearchParams(window.location.search).get('app') === '1';

  if (mqStandalone || iosStandalone || queryAppLaunch) {
    try {
      window.sessionStorage.setItem(LAUNCHED_AS_APP_SESSION_KEY, '1');
      document.documentElement.setAttribute('data-flipzo-app', '1');
    } catch {
      // Ignore storage error
    }
    return true;
  }

  try {
    const active = window.sessionStorage.getItem(LAUNCHED_AS_APP_SESSION_KEY) === '1';
    if (active) {
      document.documentElement.setAttribute('data-flipzo-app', '1');
    }
    return active;
  } catch {
    return false;
  }
}

let globalDeferredPrompt: BeforeInstallPromptEvent | null = null;
let globalInstalled = isStandaloneAppMode();

const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((fn) => fn());
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    globalDeferredPrompt = e as BeforeInstallPromptEvent;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    globalInstalled = true;
    globalDeferredPrompt = null;
    notifyListeners();
  });
}

export function usePwaInstall() {
  const [, setTick] = useState(0);

  useEffect(() => {
    const update = () => setTick((t) => t + 1);
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  }, []);

  const triggerInstall = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!globalDeferredPrompt) return 'unavailable';
    await globalDeferredPrompt.prompt();
    const choice = await globalDeferredPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      globalInstalled = true;
    }
    globalDeferredPrompt = null;
    notifyListeners();
    return choice.outcome;
  };

  return {
    canPromptInstall: Boolean(globalDeferredPrompt),
    isInstalled: globalInstalled,
    triggerInstall,
  };
}
