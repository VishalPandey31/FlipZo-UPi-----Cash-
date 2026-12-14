import React, { useRef, useState } from 'react';
import {
  AlertOctagon,
  Camera,
  Download,
  ExternalLink,
  Loader2,
  ShieldAlert,
} from 'lucide-react';
import { api, getApiErrorMessage } from '../lib/api';

interface FraudFreezeModalCardProps {
  matchId: string;
  counterpartyName: string;
  agreedAmount: number;
  existingFreeze?: {
    reasonCode: string;
    complaintCode?: string;
    complaintId?: string;
    shortfallAmount?: number;
    description: string;
  };
  onFrozen: () => void;
}

const FRAUD_REASONS = [
  { code: 'PARTIAL_CASH', label: 'Kam Cash Mila (e.g. ₹500 only)' },
  { code: 'PARTIAL_UPI', label: 'Kam UPI Aaya (e.g. ₹800 only)' },
  { code: 'MULE_ACCOUNT', label: '3rd-Party / Mule Account UPI' },
  { code: 'COUNTERFEIT_NOTES', label: 'Fake / Torn Notes' },
  { code: 'NO_SHOW_OR_FLED', label: 'Peer Bhaag Gaya / Refused' },
  { code: 'HARASSMENT_SPAM', label: 'Harassment / Spam / Abuse' },
] as const;

export function FraudFreezeModalCard({
  matchId,
  counterpartyName,
  agreedAmount,
  existingFreeze,
  onFrozen,
}: FraudFreezeModalCardProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [reasonCode, setReasonCode] = useState<(typeof FRAUD_REASONS)[number]['code']>('PARTIAL_CASH');
  const [receivedAmount, setReceivedAmount] = useState('');
  const [description, setDescription] = useState('');
  const [utrProvided, setUtrProvided] = useState('');
  const [evidencePhotoUrl, setEvidencePhotoUrl] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [err, setErr] = useState('');
  const [freezeResult, setFreezeResult] = useState<{
    complaintId: string;
    complaintCode: string;
    pdfUrl: string;
    message: string;
  } | null>(
    existingFreeze?.complaintId && existingFreeze.complaintCode
      ? {
          complaintId: existingFreeze.complaintId,
          complaintCode: existingFreeze.complaintCode,
          pdfUrl: `/api/ai/complaints/${existingFreeze.complaintId}/pdf`,
          message: `Exchange permanently frozen (${existingFreeze.reasonCode}). Cyber-Cell Evidence Dossier ready.`,
        }
      : null
  );

  const stopCamera = () => {
    if (streamRef.current) {
      for (const t of streamRef.current.getTracks()) t.stop();
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  const openEvidenceCamera = async () => {
    setErr('');
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setErr('Live camera requires HTTPS on mobile browsers.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 800 }, height: { ideal: 600 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
      }, 60);
    } catch {
      setErr('Camera access denied.');
    }
  };

  const snapEvidencePhoto = () => {
    if (!videoRef.current) return;
    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth || 640;
    canvas.height = videoRef.current.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
    setEvidencePhotoUrl(canvas.toDataURL('image/jpeg', 0.84));
    stopCamera();
  };

  const handleFreezeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setSubmitting(true);
    try {
      const res = await api.post(`/exchanges/${matchId}/fraud-freeze`, {
        reasonCode,
        ...(receivedAmount.trim() ? { receivedAmount: Number(receivedAmount) } : {}),
        description: description.trim(),
        ...(evidencePhotoUrl ? { evidencePhotoDataUrl: evidencePhotoUrl } : {}),
        ...(utrProvided.trim() ? { utrProvided: utrProvided.trim() } : {}),
      });
      const data = res.data.data as {
        complaint: { id: string; complaintCode: string; pdfUrl: string };
        message: string;
      };
      setFreezeResult({
        complaintId: data.complaint.id,
        complaintCode: data.complaint.complaintCode,
        pdfUrl: data.complaint.pdfUrl,
        message: data.message,
      });
      onFrozen();
    } catch (error) {
      setErr(getApiErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!freezeResult) return;
    setDownloadingPdf(true);
    try {
      const apiPath = freezeResult.pdfUrl.replace(/^\/api/, '');
      const res = await api.get(apiPath, { responseType: 'blob' });
      const blob = new Blob([res.data], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${freezeResult.complaintCode}-cybercell-evidence.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setErr(getApiErrorMessage(error));
    } finally {
      setDownloadingPdf(false);
    }
  };

  if (freezeResult) {
    return (
      <div className="mt-3 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-xs text-rose-950">
        <div className="flex items-center gap-2 font-extrabold text-rose-800">
          <ShieldAlert className="h-4 w-4" />
          Fraud Freeze Active · {freezeResult.complaintCode}
        </div>
        <p className="mt-1.5 leading-snug">{freezeResult.message}</p>
        <p className="mt-1 text-[11px] text-rose-800">
          Owner email/phone alerted, accused peer blocked from matching you again, and evidence locked for Cyber Cell (1930).
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={downloadingPdf}
            onClick={handleDownloadPdf}
            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-700 px-3 py-1.5 font-bold text-white hover:bg-rose-800 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            {downloadingPdf ? 'Preparing PDF...' : 'Download Cyber-Cell Evidence PDF'}
          </button>
          <a
            href="https://cybercrime.gov.in"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-white px-3 py-1.5 font-bold text-rose-800"
          >
            cybercrime.gov.in (1930)
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleFreezeSubmit}
      className="mt-3 space-y-2.5 rounded-2xl border border-rose-200 bg-rose-50/70 p-3.5 text-xs"
    >
      <div className="flex items-center gap-1.5 font-extrabold text-rose-800">
        <AlertOctagon className="h-4 w-4" />
        Instant Fraud Freeze, Block & Cyber-Cell Complaint vs {counterpartyName}
      </div>

      {err && <p className="rounded-lg bg-rose-100 px-2.5 py-1.5 font-bold text-rose-800">{err}</p>}

      <div className="grid grid-cols-2 gap-1.5">
        {FRAUD_REASONS.map((r) => (
          <button
            key={r.code}
            type="button"
            onClick={() => setReasonCode(r.code)}
            className={`rounded-xl border px-2.5 py-1.5 text-left text-[11px] font-bold transition ${
              reasonCode === r.code
                ? 'border-rose-500 bg-rose-600 text-white'
                : 'border-rose-200 bg-white text-rose-900 hover:bg-rose-100'
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>

      {(reasonCode === 'PARTIAL_CASH' || reasonCode === 'PARTIAL_UPI') && (
        <div className="flex items-center gap-2">
          <input
            type="number"
            min={0}
            max={agreedAmount}
            value={receivedAmount}
            onChange={(e) => setReceivedAmount(e.target.value)}
            placeholder={`Amount actually received (Agreed ₹${agreedAmount})`}
            className="flex-1 rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs outline-none focus:border-rose-500"
          />
          {receivedAmount !== '' && (
            <span className="rounded-lg bg-rose-100 px-2 py-1 text-[11px] font-extrabold text-rose-800">
              Shortfall: ₹{Math.max(0, agreedAmount - Number(receivedAmount || 0)).toLocaleString('en-IN')}
            </span>
          )}
        </div>
      )}

      <input
        value={utrProvided}
        onChange={(e) => setUtrProvided(e.target.value.slice(0, 60))}
        placeholder="Optional UTR / Reference seen on peer's screen"
        className="w-full rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs outline-none focus:border-rose-500"
      />

      <textarea
        required
        minLength={10}
        rows={2}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Exact issue batayein (e.g., UPI ₹1000 bheja par unhone sirf ₹500 cash diya aur baaki udhar bol rahe hain)..."
        className="w-full rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs outline-none focus:border-rose-500"
      />

      {cameraOpen && (
        <div className="rounded-xl bg-navy-950 p-2 text-white">
          <video ref={videoRef} autoPlay playsInline muted className="h-40 w-full rounded-lg object-cover" />
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={snapEvidencePhoto}
              className="flex-1 rounded-lg bg-rose-600 py-1.5 text-xs font-bold text-white"
            >
              Snap Fraud Evidence
            </button>
            <button type="button" onClick={stopCamera} className="rounded-lg bg-white/15 px-3 py-1.5 text-xs">
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={openEvidenceCamera}
          className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-rose-800"
        >
          <Camera className="h-3.5 w-3.5" />
          {evidencePhotoUrl ? 'Evidence Photo Attached ✅ (Retake)' : 'Attach Live Evidence Photo'}
        </button>

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-rose-700 disabled:opacity-50"
        >
          {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <AlertOctagon className="h-3.5 w-3.5" />}
          Freeze Exchange & Block User
        </button>
      </div>
    </form>
  );
}
