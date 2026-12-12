import React from 'react';

export function FlipZoLogo({
  size = 'md',
  showTagline = false,
  light = false,
}: {
  size?: 'sm' | 'md' | 'lg';
  showTagline?: boolean;
  light?: boolean;
}) {
  const iconBoxClass =
    size === 'sm'
      ? 'h-8 w-8 rounded-xl'
      : size === 'lg'
        ? 'h-12 w-12 rounded-2xl'
        : 'h-9 w-9 rounded-xl';

  const boltSize = size === 'sm' ? 'h-4 w-4' : size === 'lg' ? 'h-6 w-6' : 'h-5 w-5';
  const textClass =
    size === 'sm' ? 'text-base' : size === 'lg' ? 'text-2xl' : 'text-lg';

  return (
    <div className="inline-flex items-center gap-2.5">
      <div
        aria-label="FlipZo logo"
        className={`${iconBoxClass} relative flex shrink-0 items-center justify-center bg-gradient-to-br from-[#8B5CF6] via-[#6D28D9] to-[#4C1D95] shadow-md shadow-electric-600/25 ring-1 ring-white/25`}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={`${boltSize} text-white drop-shadow-sm`}
          aria-hidden="true"
        >
          <path
            d="M13.5 2.5L5.5 13h6l-1 8.5L18.5 11h-6l1-8.5z"
            fill="currentColor"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      <div className="leading-tight">
        <span
          className={`${textClass} font-extrabold tracking-tight ${
            light ? 'text-white' : 'text-navy-900'
          }`}
        >
          Flip<span className={light ? 'text-violet-200' : 'text-electric-600'}>Zo</span>
        </span>
        {showTagline && (
          <p className={`text-[11px] font-semibold ${light ? 'text-violet-200' : 'text-slate-500'}`}>
            Cash ↔ UPI. Nearby. Instantly.
          </p>
        )}
      </div>
    </div>
  );
}
