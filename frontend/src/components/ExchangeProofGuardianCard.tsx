import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  FileImage,
  Loader2,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { api, getApiErrorMessage } from '../lib/api';
import {
  ActiveMatchDetail,
  ExchangeProofType,
  ParticipantExchangeRole,
} from '../types';

interface ExchangeProofGuardianCardProps {
  matchId: string;
  currentUserId: string;
  counterpartyName: string;
  agreedAmount: number;
  meetupOtpVerified: boolean;
  exchangeRole: ParticipantExchangeRole;
  exchangeRecord: ActiveMatchDetail['exchangeRecord'];
  upiReference: string;
  onRefresh: () => void;
}

function getCameraCoords(): Promise<{ latitude?: number; longitude?: number }> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve({});
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
      () => resolve({}),
      { enableHighAccuracy: true, timeout: 3000 }
    );
  });
}

function readCompressedImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read selected file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const maxSide = 1280;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Image canvas error.'));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.84));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export function ExchangeProofGuardianCard({
  matchId,
  currentUserId,
  counterpartyName,
  agreedAmount,
  meetupOtpVerified,
  exchangeRole,
  exchangeRecord,
  upiReference,
  onRefresh,
}: ExchangeProofGuardianCardProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [activeCameraSlot, setActiveCameraSlot] = useState<ExchangeProofType | null>(null);
  const [submittingSlot, setSubmittingSlot] = useState<ExchangeProofType | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const proofs = exchangeRecord?.exchangeProofs || [];

  const stopCamera = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setActiveCameraSlot(null);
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

  const uploadProof = async (
    proofType: ExchangeProofType,
    captureMode: 'LIVE_CAMERA' | 'SCREENSHOT_UPLOAD',
    imageDataUrl: string
  ) => {
    setSubmittingSlot(proofType);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const gps = await getCameraCoords();
      const res = await api.post(`/exchanges/${matchId}/proofs`, {
        proofType,
        captureMode,
        imageDataUrl,
        ...(upiReference.trim() ? { claimedUtr: upiReference.trim() } : {}),
        ...gps,
      });
      const data = res.data.data as {
        proof: { aiAudit: { reason: string; detectedAmount?: number } };
        mutualProofsVerified: boolean;
      };
      setSuccessMsg(
        data.mutualProofsVerified
          ? `All 4 AI-audited cross-proofs verified! Biometric Thumb confirmation is now unlocked.`
          : `Verified: ${data.proof.aiAudit.reason}`
      );
      onRefresh();
    } catch (err) {
      setErrorMsg(getApiErrorMessage(err));
    } finally {
      setSubmittingSlot(null);
    }
  };

  const openLiveCamera = async (proofType: ExchangeProofType) => {
    setErrorMsg('');
    setSuccessMsg('');
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setErrorMsg(
          'Live camera requires HTTPS on mobile browsers (gallery uploads blocked for handover proofs). Open FlipZo on HTTPS or use the FlipZo Mobile App.'
        );
        return;
      }
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 960 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      setActiveCameraSlot(proofType);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
      }, 60);
    } catch {
      setErrorMsg('Camera permission denied or busy. Enable camera access to capture live proof.');
    }
  };

  const captureFromLiveCamera = async () => {
    if (!videoRef.current || !activeCameraSlot) return;
    const slot = activeCameraSlot;
    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth || 800;
    canvas.height = videoRef.current.videoHeight || 600;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
    stopCamera();
    await uploadProof(slot, 'LIVE_CAMERA', dataUrl);
  };

  const handleUpiReceiptFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await readCompressedImageFile(file);
      await uploadProof('UPI_RECEIPT_SCREENSHOT', 'SCREENSHOT_UPLOAD', dataUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to process screenshot.');
    }
  };

  const isCashGiver = exchangeRole === 'CASH_GIVER_UPI_RECEIVER';

  const mySlots: Array<{
    type: ExchangeProofType;
    title: string;
    subtitle: string;
    allowScreenshotUpload?: boolean;
  }> = isCashGiver
    ? [
        {
          type: 'UPI_SCREEN_PHOTO',
          title: `1. Photo of ${counterpartyName}'s ₹${agreedAmount.toLocaleString('en-IN')} UPI Payment`,
          subtitle:
            'After seeing credit in YOUR bank app, photograph counterparty’s UPI Success screen live. AI checks exact ₹ amount & KYC name.',
        },
        {
          type: 'CASH_HANDOVER_CROSS_PHOTO',
          title: `2. Cross-Capture: ${counterpartyName} Holding ₹${agreedAmount.toLocaleString('en-IN')} Cash`,
          subtitle:
            'Zero-Loophole Rule: YOU capture peer holding cash in front of you (prevents hidden self-cash spoofing or false “not received” claim).',
        },
      ]
    : [
        {
          type: 'UPI_RECEIPT_SCREENSHOT',
          title: `1. Upload Your ₹${agreedAmount.toLocaleString('en-IN')} UPI Payment Screenshot`,
          subtitle:
            'Gemini AI audits exact ₹ amount, SUCCESS status, unique UTR, and KYC legal name match.',
          allowScreenshotUpload: true,
        },
        {
          type: 'CASH_RECEIVED_LIVE_PHOTO',
          title: `2. Live Photo of Counted ₹${agreedAmount.toLocaleString('en-IN')} Cash Received`,
          subtitle:
            'Count every note carefully first! Live camera only — press "Partial Fraud Freeze" immediately if even ₹1 is short.',
        },
      ];

  const myPassedCount = mySlots.filter((s) =>
    proofs.some((p) => p.uploadedByUserId === currentUserId && p.proofType === s.type && p.aiAudit?.passed)
  ).length;
  const peerProofs = proofs.filter((p) => p.uploadedByUserId !== currentUserId && p.aiAudit?.passed);
  const mutualReady = Boolean(exchangeRecord?.mutualProofsVerified);

  return (
    <div className="rounded-3xl border border-indigo-200 bg-gradient-to-br from-white via-indigo-50/40 to-violet-50/40 p-4 shadow-soft">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-600 text-white">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-navy-900">
              AI Proof Guardian (Cross-Capture Lock)
            </h3>
            <p className="text-[11px] font-medium text-slate-500">
              Role: {isCashGiver ? 'Cash Giver · UPI Receiver' : 'UPI Sender · Cash Receiver'} ·{' '}
              {mutualReady ? 'All 4 Mutual Proofs AI-Verified ✅' : `${myPassedCount}/2 Yours · ${peerProofs.length}/2 Peer`}
            </p>
          </div>
        </div>
        <span
          className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${
            mutualReady ? 'bg-fresh-50 text-fresh-600' : 'bg-indigo-100 text-indigo-800'
          }`}
        >
          {mutualReady ? 'Ready for Biometric' : 'Proofs Required'}
        </span>
      </div>

      {!meetupOtpVerified && (
        <p className="mt-2.5 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
          Verify the 4-digit face-to-face Meetup OTP above first to unlock live proof capture.
        </p>
      )}

      {errorMsg && (
        <div className="mt-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700">
          {successMsg}
        </div>
      )}

      {activeCameraSlot && (
        <div className="mt-3 rounded-2xl border border-indigo-200 bg-navy-950 p-3 text-white">
          <p className="mb-2 text-xs font-bold text-indigo-200">
            Live Camera Capture ({activeCameraSlot.replace(/_/g, ' ')})
          </p>
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="h-52 w-full rounded-xl bg-black object-cover"
          />
          <div className="mt-2.5 flex gap-2">
            <button
              type="button"
              onClick={captureFromLiveCamera}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 py-2 text-xs font-extrabold text-white hover:bg-emerald-600"
            >
              <Camera className="h-4 w-4" />
              Snap & Run AI Audit
            </button>
            <button
              type="button"
              onClick={stopCamera}
              className="rounded-xl bg-white/15 px-3 py-2 text-xs font-bold text-white"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="mt-3 space-y-2.5">
        {mySlots.map((slot) => {
          const uploaded = proofs.find(
            (p) => p.uploadedByUserId === currentUserId && p.proofType === slot.type
          );
          const isBusy = submittingSlot === slot.type;
          return (
            <div
              key={slot.type}
              className={`rounded-2xl border p-3 ${
                uploaded?.aiAudit?.passed
                  ? 'border-emerald-200 bg-emerald-50/70'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-extrabold text-navy-900">{slot.title}</p>
                  <p className="mt-0.5 text-[11px] leading-snug text-slate-500">{slot.subtitle}</p>
                </div>
                {uploaded?.aiAudit?.passed && (
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                )}
              </div>

              {uploaded?.aiAudit?.passed && (
                <div className="mt-2 flex items-center gap-2 rounded-xl bg-white/80 px-2.5 py-1.5 text-[11px] text-emerald-900">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
                  <span className="truncate font-semibold">
                    {uploaded.aiAudit.detectedAmount !== undefined
                      ? `₹${uploaded.aiAudit.detectedAmount.toLocaleString('en-IN')} Verified · `
                      : ''}
                    {uploaded.aiAudit.reason}
                  </span>
                </div>
              )}

              <div className="mt-2.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!meetupOtpVerified || isBusy}
                  onClick={() => openLiveCamera(slot.type)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
                  {uploaded ? 'Retake Live Photo' : 'Open Live Camera'}
                </button>

                {slot.allowScreenshotUpload && (
                  <label
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-800 hover:bg-indigo-100 ${
                      !meetupOtpVerified || isBusy ? 'pointer-events-none opacity-50' : ''
                    }`}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Upload UPI Screenshot
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      disabled={!meetupOtpVerified || isBusy}
                      onChange={handleUpiReceiptFile}
                    />
                  </label>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Counterparty proof transparency strip */}
      <div className="mt-3 rounded-2xl border border-slate-200 bg-white/80 p-3">
        <p className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
          <FileImage className="h-3.5 w-3.5 text-indigo-600" />
          {counterpartyName}'s Submitted Proofs ({peerProofs.length}/2)
        </p>
        {peerProofs.length === 0 ? (
          <p className="mt-1 text-[11px] text-slate-500">
            Waiting for {counterpartyName} to submit their cross-proofs...
          </p>
        ) : (
          <div className="mt-2 grid grid-cols-2 gap-2">
            {peerProofs.map((p) => (
              <div
                key={`${p.proofType}-${p.imageHash}`}
                className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/50 p-2 text-[11px]"
              >
                {p.imageUrl ? (
                  <img
                    src={p.imageUrl}
                    alt={p.proofType}
                    className="h-9 w-9 rounded-lg object-cover border border-emerald-200"
                  />
                ) : null}
                <div className="min-w-0">
                  <p className="truncate font-bold text-emerald-900">
                    {p.proofType.replace(/_/g, ' ')}
                  </p>
                  <p className="truncate text-[10px] text-emerald-700">
                    {p.aiAudit.detectedAmount !== undefined
                      ? `₹${p.aiAudit.detectedAmount.toLocaleString('en-IN')} Passed`
                      : 'AI Passed ✅'}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
