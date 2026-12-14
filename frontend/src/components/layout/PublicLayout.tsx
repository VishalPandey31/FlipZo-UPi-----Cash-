import React, { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { Download, Menu, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ANDROID_APK_URL, isIosDevice, usePwaInstall } from '../../hooks/usePwaInstall';
import { DownloadAppModal } from '../ui/DownloadAppModal';
import { FlipZoLogo } from '../ui/FlipZoLogo';

const navLinks = [
  { to: '/how-it-works', label: 'How It Works' },
  { to: '/safety', label: 'Safety & Trust' },
  { to: '/legal', label: 'Legal Info' },
  { to: '/about', label: 'About' },
  { to: '/faq', label: 'FAQ' },
  { to: '/contact', label: 'Contact' },
];

export function PublicLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const { isAuthenticated } = useAuth();
  const { canPromptInstall, triggerInstall } = usePwaInstall();

  const handleDownloadAction = async () => {
    if ((!ANDROID_APK_URL || isIosDevice()) && canPromptInstall) {
      const outcome = await triggerInstall();
      if (outcome === 'accepted') return;
    }
    setDownloadOpen(true);
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-navy-900">
      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link to="/" className="flex items-center">
            <FlipZoLogo size="md" />
          </Link>

          <nav className="hidden items-center gap-6 md:flex">
            {navLinks.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `text-sm font-medium transition ${
                    isActive ? 'text-electric-600' : 'text-slate-600 hover:text-navy-900'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="hidden items-center gap-2.5 md:flex">
            <button
              type="button"
              onClick={handleDownloadAction}
              className="inline-flex items-center gap-1.5 rounded-xl border border-orange-200 bg-orange-50 px-3.5 py-2 text-xs font-extrabold text-orange-600 transition hover:bg-orange-100"
            >
              <Download className="h-3.5 w-3.5" />
              Download App
            </button>
            {isAuthenticated ? (
              <Link
                to="/app"
                className="rounded-xl bg-electric-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-electric-700"
              >
                Open App
              </Link>
            ) : (
              <Link
                to="/login"
                className="rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-navy-800"
              >
                Open App / Login
              </Link>
            )}
          </div>

          <div className="flex items-center gap-2 md:hidden">
            <button
              type="button"
              onClick={handleDownloadAction}
              className="inline-flex items-center gap-1 rounded-xl bg-orange-500 px-3 py-2 text-xs font-extrabold text-white shadow-sm"
            >
              <Download className="h-3.5 w-3.5" />
              Get App
            </button>
            <button
              type="button"
              onClick={() => setMobileOpen(!mobileOpen)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-navy-900"
              aria-label="Toggle navigation menu"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div className="border-t border-slate-200 bg-white px-4 py-4 md:hidden">
            <div className="flex flex-col space-y-1.5">
              {navLinks.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileOpen(false)}
                  className="rounded-xl px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  {item.label}
                </Link>
              ))}
              <div className="mt-2 flex flex-col gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    setDownloadOpen(true);
                  }}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-bold text-white"
                >
                  <Download className="h-4 w-4" />
                  Download Our App Now
                </button>
                <Link
                  to={isAuthenticated ? '/app' : '/login'}
                  onClick={() => setMobileOpen(false)}
                  className="rounded-xl bg-electric-600 px-4 py-2.5 text-center text-sm font-semibold text-white"
                >
                  {isAuthenticated ? 'Open FlipZo App' : 'Open Web App / Login'}
                </Link>
              </div>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="border-t border-electric-100 bg-white">
        <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
          <div className="grid gap-8 md:grid-cols-4">
            <div className="md:col-span-2">
              <FlipZoLogo size="sm" showTagline />
              <p className="mt-3 max-w-md text-sm text-slate-600">
                Cash ↔ UPI. Nearby. Instantly. Hyperlocal peer-to-peer matching
                for people with opposite physical cash and UPI needs.
              </p>
              <div className="mt-4 inline-flex items-start gap-2 rounded-2xl border border-electric-100 bg-electric-50/70 px-3.5 py-2.5 text-xs text-navy-900">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-electric-600" />
                <span>
                  FlipZo is a coordination platform only. We never hold, pool, transfer,
                  or guarantee customer funds.
                </span>
              </div>
            </div>
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Platform
              </h4>
              <ul className="mt-3 space-y-2 text-sm text-slate-600">
                <li>
                  <Link to="/how-it-works" className="hover:text-electric-600">
                    How It Works
                  </Link>
                </li>
                <li>
                  <Link to="/safety" className="hover:text-electric-600">
                    Safety & Trust
                  </Link>
                </li>
                <li>
                  <Link to="/about" className="hover:text-electric-600">
                    About FlipZo
                  </Link>
                </li>
                <li>
                  <Link to="/faq" className="hover:text-electric-600">
                    FAQ
                  </Link>
                </li>
              </ul>
            </div>
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Legal & Support
              </h4>
              <ul className="mt-3 space-y-2 text-sm text-slate-600">
                <li>
                  <Link to="/legal" className="hover:text-electric-600">
                    Legal & Compliance Info
                  </Link>
                </li>
                <li>
                  <Link to="/terms" className="hover:text-electric-600">
                    Terms & Conditions
                  </Link>
                </li>
                <li>
                  <Link to="/privacy" className="hover:text-electric-600">
                    Privacy Policy
                  </Link>
                </li>
                <li>
                  <Link to="/contact" className="hover:text-electric-600">
                    Contact Support & AI Call
                  </Link>
                </li>
              </ul>
            </div>
          </div>
          <div className="mt-8 border-t border-slate-100 pt-6 text-xs text-slate-500">
            © {new Date().getFullYear()} FlipZo. Peer-to-peer matching platform. Always meet
            in safe, public, daylight locations.
          </div>
        </div>
      </footer>

      <DownloadAppModal open={downloadOpen} onClose={() => setDownloadOpen(false)} />
    </div>
  );
}
