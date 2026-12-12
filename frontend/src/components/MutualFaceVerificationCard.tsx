import React, { useEffect, useRef, useState } from 'react';
import {
  AlertOctagon,
  Camera,
  CheckCircle2,
  Loader2,
  ScanFace,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { api, getApiErrorMessage } from '../lib/api';
import { ActiveMatchDetail } from '../types';

interface MutualFaceVerificationCardProps {
  matchId: string;
  currentUserId: string;
  counterpartyId: string;
  counterpartyName: string;
  exchangeRecord: ActiveMatchDetail['exchangeRecord'];
  riskAccepted: boolean;
  onRiskAcceptedChange: (accepted: boolean) => void;
  onRefresh: () => void;
}

async function compressImageFileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read camera photo.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format.'));
      img.onload = () => {
        const maxWidth = 640;
        const scale = Math.min(1, maxWidth / Math.max(img.width, 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Camera canvas unavailable.'));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function MutualFaceVerificationCard({
  matchId,
  currentUserId,
  counterpartyId,
  counterpartyName,
  exchangeRecord,
  riskAccepted,
  onRiskAcceptedChange,
  onRefresh,
}: MutualFaceVerificationCardProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [verdictMsg, setVerdictMsg] = useState('');
  const [blacklistAlert, setBlacklistAlert] = useState('');

  const faceChecks = exchangeRecord?.faceChecks || [];
  const myCaptureOfPeer = faceChecks.find(
    (fc) => fc.capturedByUserId === currentUserId && fc.subjectUserId === counterpartyId
  );
  const peerCaptureOfMe = faceChecks.find(
    (fc) => fc.capturedByUserId === counterpartyId && fc.subjectUserId === currentUserId
  );
  const mutualClear = Boolean(exchangeRecord?.mutualFaceVerified);

  const stopCamera = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) {
          track.stop();
        }
      }
    };
  }, []);

  const submitCapturedDataUrl = async (imageDataUrl: string) => {
    setSubmitting(true);
    setErrorMsg('');
    setVerdictMsg('');
    setBlacklistAlert('');
    try {
      const res = await api.post(`/exchanges/${matchId}/face-check`, { imageDataUrl });
      const data = res.data.data as {
        status: string;
        message?: string;
        warning?: string;
      };
      if (data.status === 'BLACKLIST_MATCH' && data.warning) {
        setBlacklistAlert(data.warning);
      } else if (data.message) {
        setVerdictMsg(data.message);
      }
      onRefresh();
    } catch (err: unknown) {
      const msg = getApiErrorMessage(err);
      if (msg.toLowerCase().includes('fraud alert') || msg.toLowerCase().includes('blocked')) {
        setBlacklistAlert(msg);
      } else {
        setErrorMsg(msg);
      }
      onRefresh();
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenCamera = async () => {
    setErrorMsg('');
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setErrorMsg(
          'Live browser camera requires HTTPS or desktop localhost. Use "Take Camera Photo" below.'
        );
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      }, 60);
    } catch {
      setErrorMsg(
        'Camera permission blocked on this URL — tap "Take Camera Photo" to use your phone camera directly.'
      );
    }
  };

  const handleSnapFromVideo = async () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const width = Math.min(640, video.videoWidth || 640);
    const height = Math.round((video.videoHeight || 480) * (width / (video.videoWidth || 640)));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    stopCamera();
    await submitCapturedDataUrl(dataUrl);
  };

  const handleFileCapture = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      await submitCapturedDataUrl(dataUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to process photo.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="rounded-3xl border border-indigo-200 bg-white p-4 shadow-soft">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700">
            <ScanFace className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-extrabold text-navy-900">
              Mutual Meetup Face & Blacklist Check
            </h2>
            <p className="text-[11px] font-medium text-slate-500">
              Capture each other&apos;s face live to screen against banned fraud accounts
            </p>
          </div>
        </div>
        <span
          className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${
            blacklistAlert || myCaptureOfPeer?.status === 'BLACKLIST_MATCH'
              ? 'bg-rose-100 text-rose-700'
              : mutualClear
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-amber-100 text-amber-800'
          }`}
        >
          {blacklistAlert || myCaptureOfPeer?.status === 'BLACKLIST_MATCH'
            ? 'FRAUD MATCH ALERT'
            : mutualClear
              ? 'Mutual Check Clear ✓'
              : myCaptureOfPeer?.status === 'CLEAR'
                ? '1/2 Screened'
                : 'Verification Pending'}
        </span>
      </div>

      {/* 2-way Peer Face Check Status */}
      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div
          className={`rounded-2xl border px-3 py-2 ${
            myCaptureOfPeer?.status === 'CLEAR'
              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
              : myCaptureOfPeer?.status === 'BLACKLIST_MATCH'
                ? 'border-rose-300 bg-rose-50 text-rose-900'
                : 'border-slate-200 bg-slate-50 text-slate-700'
          }`}
        >
          <p className="text-[10px] font-bold uppercase tracking-wider opacity-75">
            You → {counterpartyName}
          </p>
          <p className="mt-0.5 font-extrabold">
            {myCaptureOfPeer?.status === 'CLEAR'
              ? 'No Past Fraud Found ✓'
              : myCaptureOfPeer?.status === 'BLACKLIST_MATCH'
                ? 'BLACKLIST HIT ⚠'
                : 'Capture Required'}
          </p>
        </div>

        <div
          className={`rounded-2xl border px-3 py-2 ${
            peerCaptureOfMe?.status === 'CLEAR'
              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
              : 'border-slate-200 bg-slate-50 text-slate-700'
          }`}
        >
          <p className="text-[10px] font-bold uppercase tracking-wider opacity-75">
            {counterpartyName} → You
          </p>
          <p className="mt-0.5 font-extrabold">
            {peerCaptureOfMe?.status === 'CLEAR' ? 'Verified You ✓' : 'Waiting on Peer'}
          </p>
        </div>
      </div>

      {blacklistAlert && (
        <div className="mt-3 flex items-start gap-2 rounded-2xl border border-rose-300 bg-rose-50 p-3 text-xs font-bold text-rose-800">
          <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <p>{blacklistAlert}</p>
        </div>
      )}

      {verdictMsg && (
        <div className="mt-3 flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-900">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <p>{verdictMsg}</p>
        </div>
      )}

      {errorMsg && (
        <div className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
          {errorMsg}
        </div>
      )}

      {cameraOpen ? (
        <div className="mt-3 overflow-hidden rounded-2xl border border-indigo-200 bg-slate-950">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="max-h-60 w-full object-cover"
          />
          <div className="flex gap-2 bg-slate-900 p-2.5">
            <button
              type="button"
              disabled={submitting}
              onClick={handleSnapFromVideo}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 py-2 text-xs font-extrabold text-white hover:bg-emerald-600 disabled:opacity-60"
            >
              {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
              Capture & Verify Peer Face
            </button>
            <button
              type="button"
              onClick={stopCamera}
              className="rounded-xl bg-slate-700 px-3 py-2 text-xs font-bold text-white"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={handleOpenCamera}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-indigo-600 px-3.5 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60"
          >
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
            Live Camera Capture
          </button>

          <label className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-2xl border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-xs font-extrabold text-indigo-800 hover:bg-indigo-100">
            <Upload className="h-3.5 w-3.5" />
            Take Camera Photo
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFileCapture}
              className="hidden"
              disabled={submitting}
            />
          </label>
        </div>
      )}

      {/* Explicit Own-Risk Consent Banner */}
      <label className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/75 p-3 text-xs text-amber-950">
        <input
          type="checkbox"
          checked={riskAccepted}
          onChange={(e) => onRiskAcceptedChange(e.target.checked)}
          className="mt-0.5 h-4 w-4 rounded border-amber-400 text-electric-600 focus:ring-electric-500"
        />
        <span className="leading-snug">
          <strong>Transfer at Your Own Risk Notice:</strong> FlipZo AI has screened{' '}
          <span className="font-bold">{counterpartyName}</span>&apos;s live photo and fraud
          blacklist records. Even when verification is clear, please complete cash or UPI transfers
          at your own discretion only after verifying your bank SMS credit and checking physical notes.
          {riskAccepted && (
            <span className="ml-1 inline-flex items-center gap-0.5 font-extrabold text-emerald-700">
              <CheckCircle2 className="h-3 w-3" /> Accepted
            </span>
          )}
        </span>
      </label>
    </div>
  );
}
