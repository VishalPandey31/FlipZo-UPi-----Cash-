import React from 'react';
import { FlipZoAiConcierge } from '../../components/ai/FlipZoAiConcierge';

export function AiConciergePage() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold text-navy-900">FlipZo AI Voice Call & Chat</h1>
        <p className="mt-1 text-sm text-slate-600">
          Can’t find a nearby match? Talk to FlipZo AI by voice or chat — AI scans wider
          radii for real peers and lets you know right away.
        </p>
      </div>
      <FlipZoAiConcierge initialMode="CALL" />
    </div>
  );
}
