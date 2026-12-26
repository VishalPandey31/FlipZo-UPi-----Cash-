import crypto from 'crypto';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { ExchangeRecord } from '../models/ExchangeRecord.js';
import { FraudComplaint, IFraudComplaint } from '../models/FraudComplaint.js';
import { Match } from '../models/Match.js';
import { Report } from '../models/Report.js';
import { Session } from '../models/Session.js';
import { IUser, User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import { sendAlertSms, sendEmail } from './adapters.js';
import { recordAuditLog } from './auditService.js';
import { blacklistUserAccount } from './faceVerificationService.js';
import { applySuspiciousFlagAndAutoSuspend } from './fraudGuard.js';
import { createAndDispatchNotification } from './notificationService.js';

function sanitizePdfText(raw: string): string {
  return raw
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

export function classifyFraudIncident(message: string): {
  reasonCode: string;
  guidanceEn: string;
  guidanceHi: string;
  guidanceMr: string;
} {
  const lower = message.toLowerCase();
  if (/(fake\s*note|counterfeit|nakli|jhootha\s*note|duplicate\s*note)/i.test(lower)) {
    return {
      reasonCode: 'COUNTERFEIT_CASH',
      guidanceEn:
        'Options to recover funds: (1) Freeze match & upload note serial/photo evidence in Match Room; (2) File an immediate police FIR under BNS Sec 178/179/318 with this PDF; (3) Report accused phone/KYC to 1930 Cyber Helpline.',
      guidanceHi:
        'Paisa recover karne ke options: (1) Match Room me turant Fraud Freeze dabakar note ki live photo upload karein; (2) Is PDF dossier ke saath nazdiki Police Station me BNS Sec 178/318 FIR darj karein; (3) Helpline 1930 / cybercrime.gov.in par report karein.',
      guidanceMr:
        'पैसे परत मिळवण्याचे पर्याय: (१) Match Room मध्ये Fraud Freeze दाबून नोटेचा फोटो अपलोड करा; (२) या PDF सह जवळच्या पोलीस ठाण्यात BNS Sec 178/318 अंतर्गत FIR नोंदवा; (३) 1930 Cyber Helpline वर तक्रार करा.',
    };
  }
  if (/(half|kam|less|partial|pura\s*nahi|poora\s*nahi|shortfall|baaki)/i.test(lower)) {
    return {
      reasonCode: /(cash|note|rupee)/i.test(lower) && !/upi/i.test(lower) ? 'PARTIAL_CASH' : 'PARTIAL_UPI',
      guidanceEn:
        'Options to recover shortfall: (1) Tap "Partial Cash / UPI Scam? Freeze & Block" in your Match Room immediately; (2) Call 1930 within 1 hour for NPCI/Bank lien freeze on the accused UPI/account; (3) Raise a Wrong/Partial Amount Dispute in your bank UPI app and attach this PDF on cybercrime.gov.in.',
      guidanceHi:
        'Bacha hua paisa wapas lene ke options: (1) Match Room me "Partial Scam? Freeze & Block" dabakar peer ko lock karein; (2) 1 ghante ke andar 1930 par call karke accused ke bank/UPI par lien hold lagwayein; (3) Apni UPI bank app me dispute raise karein aur cybercrime.gov.in par yeh PDF attach karein.',
      guidanceMr:
        'उर्वरित रक्कम परत मिळवण्याचे पर्याय: (१) Match Room मध्ये Freeze & Block करा; (२) १ तासाच्या आत 1930 वर कॉल करून समोरील खात्यावर बँक होल्ड लावा; (३) तुमच्या बँक UPI अ‍ॅपमध्ये तक्रार नोंदवून cybercrime.gov.in वर ही PDF जोडा.',
    };
  }
  if (/(threat|dhamki|force|snatch|cheen|wrong\s*person|impersonat)/i.test(lower)) {
    return {
      reasonCode: 'SAFETY_OR_IMPERSONATION',
      guidanceEn:
        'Urgent safety options: (1) Move to a crowded public spot and dial 112 Police Emergency immediately; (2) Dial 1930 for financial hold; (3) Share this FlipZo PDF (with accused KYC, GPS meetup spot & live face capture) with local police.',
      guidanceHi:
        'Suraksha aur recovery options: (1) Turant safe public jagah jaakar 112 Police Emergency dial karein; (2) Financial lien ke liye 1930 par call karein; (3) Accused ki KYC, GPS location aur face photo wala yeh FlipZo PDF police ko dikhayein.',
      guidanceMr:
        'सुरक्षा व पैसे परत मिळवण्याचे पर्याय: (१) सुरक्षित ठिकाणी जाऊन 112 पोलीस मदत क्रमांकावर कॉल करा; (२) बँक होल्डसाठी 1930 डायल करा; (३) आरोपीचा KYC व GPS असलेली ही FlipZo PDF पोलिसांना द्या.',
    };
  }
  if (/(cash\s*de|upi\s*nahi|upi\s*nhi|online\s*nhi|didn'?t\s*pay|not\s*paid|bhag|bhaag|transfer\s*nahi)/i.test(lower)) {
    return {
      reasonCode: 'UPI_NOT_RECEIVED',
      guidanceEn:
        'Options to recover your money: (1) Freeze the exchange in Match Room so accused is blocked & logged; (2) Call National Cyber Helpline 1930 immediately (Golden Hour lien freezes the receiver bank account); (3) File at cybercrime.gov.in & file a bank NPCI UDIR dispute + Police FIR (BNS Sec 316/318) using this FlipZo PDF.',
      guidanceHi:
        'Apna paisa wapas lene ke 4 options: (1) Match Room me turant Fraud Freeze karein; (2) Turant 1930 Cyber Helpline par call karein (Golden Hour me accused ka bank account lien/freeze ho jata hai); (3) cybercrime.gov.in par yeh PDF upload karein; (4) Police Station me BNS Sec 316/318 complaint + bank me NPCI dispute file karein.',
      guidanceMr:
        'पैसे परत मिळवण्याचे ४ पर्याय: (१) Match Room मध्ये लगेच Fraud Freeze करा; (२) तात्काळ 1930 Cyber Helpline वर कॉल करून समोरील बँक खाते फ्रिज करा; (३) cybercrime.gov.in वर ही PDF अपलोड करा; (४) BNS Sec 316/318 अंतर्गत पोलीस तक्रार नोंदवा.',
    };
  }
  return {
    reasonCode: 'GENERAL_SCAM',
    guidanceEn:
      'Options to recover your funds: (1) Call 1930 Cyber Helpline immediately for bank lien hold; (2) Submit this Evidence PDF on cybercrime.gov.in; (3) File NPCI dispute in your bank app & submit a Police FIR (BNS Sec 316/318); FlipZo Owner team is also reviewing accused KYC logs.',
    guidanceHi:
      'Paisa recover karne ke options: (1) Turant 1930 par call karke bank account lien lagwayein; (2) cybercrime.gov.in par yeh Evidence PDF submit karein; (3) Apne bank/UPI app me transaction dispute aur Police me BNS Sec 316/318 complaint karein.',
    guidanceMr:
      'पैसे परत मिळवण्याचे पर्याय: (१) लगेच 1930 वर कॉल करून बँक होल्ड लावा; (२) cybercrime.gov.in वर ही Evidence PDF सबमिट करा; (३) बँक अ‍ॅपमध्ये तक्रार व पोलिसांत BNS Sec 316/318 नोंदवा.',
  };
}

export function signComplaintPdfToken(complaintId: string): string {
  return crypto
    .createHmac('sha256', env.JWT_ACCESS_SECRET)
    .update(`fz-pdf:${complaintId}`)
    .digest('hex')
    .slice(0, 32);
}

export function verifyComplaintPdfToken(complaintId: string, token?: string): boolean {
  if (!token) return false;
  const expected = signComplaintPdfToken(complaintId);
  if (expected.length !== token.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(token));
}

function wrapTextLines(text: string, maxLen = 84): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxLen) {
      current = `${current} ${w}`;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Generates a standards-compliant PDF 1.4 Cyber-Crime & Police Evidence Dossier buffer
 * without external binary dependencies.
 */
export function buildCyberComplaintPdfBuffer(complaint: IFraudComplaint): Buffer {
  const e = complaint.evidenceSnapshot;
  const createdAt = new Date(complaint.createdAt || Date.now());
  const istTime = createdAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: true });
  const rows: Array<{ text: string; bold?: boolean; size?: number }> = [
    { text: 'FLIPZO CYBER-CRIME & POLICE EVIDENCE DOSSIER', bold: true, size: 15 },
    { text: `Case Reference ID: ${complaint.complaintCode}`, bold: true, size: 11 },
    { text: `Date & Time (IST): ${istTime} | UTC: ${createdAt.toISOString()}`, size: 9.5 },
    {
      text: `Disputed Amount: INR ${(complaint.disputedAmount || 0).toLocaleString('en-IN')}${
        complaint.reasonCode ? ` | Fraud Category: ${complaint.reasonCode}` : ''
      }`,
      bold: true,
      size: 11,
    },
    ...(complaint.receivedAmount !== undefined
      ? [
          {
            text: `Received: INR ${complaint.receivedAmount.toLocaleString('en-IN')} | Shortfall Claimed: INR ${(
              complaint.shortfallAmount ??
              Math.max(0, (complaint.disputedAmount || 0) - complaint.receivedAmount)
            ).toLocaleString('en-IN')}`,
            size: 10,
          },
        ]
      : []),
    { text: '------------------------------------------------------------------------------------', size: 10 },
    { text: '1. COMPLAINANT (VICTIM) DETAILS', bold: true, size: 11 },
    { text: `   Name: ${e.reporterName || 'FlipZo User'}`, size: 10 },
    { text: `   Phone: ${e.reporterPhone || 'Not available'}   Email: ${e.reporterEmail || 'Not available'}`, size: 10 },
    { text: ' ', size: 8 },
    { text: '2. ACCUSED COUNTERPARTY EVIDENCE (LOCKED & FLAGGED BY FLIPZO)', bold: true, size: 11 },
    { text: `   Accused Name: ${e.accusedName || complaint.accusedNameHint || 'Under Investigation'}`, size: 10 },
    { text: `   Accused Registered Phone: ${e.accusedPhone || 'Preserved in FlipZo Audit DB'}`, size: 10 },
    { text: `   Accused Email: ${e.accusedEmail || 'N/A'}`, size: 10 },
    {
      text: `   Verification Tier: ${e.accusedVerificationLevel || 'UNVERIFIED'} | Device Fingerprints Logged: ${e.accusedDeviceCount ?? 0}`,
      size: 10,
    },
    {
      text: `   Exchange Code: ${e.exchangeCode || 'N/A'} | Meetup Area: ${e.meetupArea || 'N/A'}`,
      size: 10,
    },
    {
      text: `   GPS Coordinates: ${
        e.meetupCoordinates && e.meetupCoordinates.length === 2
          ? `${e.meetupCoordinates[1]}, ${e.meetupCoordinates[0]}`
          : 'Preserved on server'
      } | Live Face Capture: ${e.faceCheckCaptured ? 'YES (Stored in DB)' : 'Not captured'} | Proof Photos: ${
        e.proofPhotosCapturedCount ?? 0
      }`,
      size: 10,
    },
    { text: ' ', size: 8 },
    { text: '3. INCIDENT STATEMENT', bold: true, size: 11 },
  ];

  for (const wrapped of wrapTextLines(complaint.summary, 86).slice(0, 6)) {
    rows.push({ text: `   ${wrapped}`, size: 10 });
  }

  rows.push(
    { text: ' ', size: 8 },
    { text: '4. NATIONAL CYBER-CRIME & POLICE RECOVERY ACTION (BNS SEC 316 / 318)', bold: true, size: 11 },
    ...(complaint.utrCounterProof
      ? [{ text: `   - Counterparty UTR Submitted on Record: ${complaint.utrCounterProof} (Verify in Bank Statement)`, size: 10 }]
      : []),
    { text: '   - Call National Cyber Helpline 1930 immediately or submit at https://cybercrime.gov.in', size: 10 },
    { text: '   - Attach this FlipZo Dossier PDF + UPI/Bank statement + accused phone number above.', size: 10 },
    { text: '   - Request Bank Account Lien / Debit Freeze under BNS Sec 316/318 & IT Act Sec 66D.', size: 10 },
    { text: '   - Police FIR Draft: Counterparty took cash/payment in P2P exchange without completing transfer.', size: 10 },
    { text: '   - FlipZo Support & Owner Alert Team has preserved accused logs & identity trail.', size: 10 }
  );

  const ops: string[] = ['BT'];
  let y = 760;
  for (const row of rows) {
    const size = row.size || 10;
    const fontKey = row.bold ? '/F2' : '/F1';
    ops.push(`${fontKey} ${size} Tf`);
    ops.push(`1 0 0 1 44 ${y} Tm (${sanitizePdfText(row.text)}) Tj`);
    y -= size + 6;
    if (y < 48) break;
  }
  ops.push('ET');
  const streamBody = ops.join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${Buffer.byteLength(streamBody, 'utf8')} >>\nstream\n${streamBody}\nendstream\nendobj\n`,
  ];

  const header = '%PDF-1.4\n';
  const offsets: number[] = [];
  let cursor = Buffer.byteLength(header, 'utf8');
  const chunks = [header];
  for (const obj of objects) {
    offsets.push(cursor);
    chunks.push(obj);
    cursor += Buffer.byteLength(obj, 'utf8');
  }

  const xrefStart = cursor;
  const xrefRows = ['xref\n', `0 ${objects.length + 1}\n`, '0000000000 65535 f \n'];
  for (const off of offsets) {
    xrefRows.push(`${String(off).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(xrefRows.join(''), trailer);

  return Buffer.from(chunks.join(''), 'utf8');
}

function escapeHtmlText(value?: string | number | null): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildComplaintSignedPdfUrl(complaintId: string): string {
  const publicBase = (env.API_BASE_URL.startsWith('https://')
    ? env.API_BASE_URL
    : process.env.RENDER_EXTERNAL_URL || 'https://flipzo-api.onrender.com'
  ).replace(/\/$/, '');
  return `${publicBase}/api/ai/complaints/${complaintId}/pdf?dl=${signComplaintPdfToken(complaintId)}`;
}

function buildPolishedFraudAlertEmail(params: {
  complaint: IFraudComplaint;
  sourceLabel: string;
  statement: string;
  signedPdfUrl: string;
  accusedActionLabel: string;
}): { text: string; html: string } {
  const c = params.complaint;
  const e = c.evidenceSnapshot;
  const createdAt = new Date(c.createdAt || Date.now());
  const filedIst = createdAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: true });
  const agreedText = c.disputedAmount !== undefined ? `INR ${c.disputedAmount.toLocaleString('en-IN')}` : 'N/A';
  const receivedText = c.receivedAmount !== undefined ? `INR ${c.receivedAmount.toLocaleString('en-IN')}` : 'N/A';
  const shortfallVal =
    c.shortfallAmount ??
    (c.disputedAmount !== undefined && c.receivedAmount !== undefined
      ? Math.max(0, c.disputedAmount - c.receivedAmount)
      : undefined);
  const shortfallText = shortfallVal !== undefined ? `INR ${shortfallVal.toLocaleString('en-IN')}` : agreedText;
  const reasonLabel = c.reasonCode || 'PAYMENT_DISPUTE';
  const coordsText =
    e.meetupCoordinates && e.meetupCoordinates.length === 2
      ? `${e.meetupCoordinates[1].toFixed(5)}, ${e.meetupCoordinates[0].toFixed(5)}`
      : 'Logged on FlipZo Server';

  const text = [
    `FLIPZO SECURITY & 1930 CYBER-CELL ESCALATION (${c.complaintCode})`,
    `Alert Type: ${params.sourceLabel}`,
    `Filed At (IST): ${filedIst}`,
    `Fraud Category: ${reasonLabel}`,
    `Agreed Amount: ${agreedText} | Received: ${receivedText} | Disputed Shortfall: ${shortfallText}`,
    `Exchange Code: ${e.exchangeCode || 'N/A'} | Meetup Area: ${e.meetupArea || 'N/A'}`,
    `GPS Coordinates: ${coordsText}`,
    ``,
    `1. COMPLAINANT (VICTIM):`,
    `   Name: ${e.reporterName || 'FlipZo User'}`,
    `   Phone: ${e.reporterPhone || 'N/A'} | Email: ${e.reporterEmail || 'N/A'}`,
    ``,
    `2. ACCUSED COUNTERPARTY (${params.accusedActionLabel}):`,
    `   Name: ${e.accusedName || c.accusedNameHint || 'Pending Lookup'}`,
    `   Phone: ${e.accusedPhone || 'N/A'} | Email: ${e.accusedEmail || 'N/A'}`,
    `   KYC Level: ${e.accusedVerificationLevel || 'UNVERIFIED'} | Devices Logged: ${e.accusedDeviceCount ?? 0}`,
    ...(c.utrCounterProof ? [`   Counterparty UTR Submitted: ${c.utrCounterProof}`] : []),
    ``,
    `3. VICTIM STATEMENT:`,
    `   ${params.statement}`,
    ``,
    `4. DOWNLOAD OFFICIAL 1930 CYBER-CELL DOSSIER PDF:`,
    `   ${params.signedPdfUrl}`,
  ].join('\n');

  const html = `
  <div style="margin:0;padding:24px;background:#F1F5F9;font-family:'Segoe UI',Arial,sans-serif;color:#0F172A;">
    <div style="max-width:640px;margin:0 auto;background:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #E2E8F0;box-shadow:0 4px 18px rgba(15,23,42,0.08);">
      <div style="background:linear-gradient(135deg,#4C1D95,#BE123C);padding:22px 24px;color:#FFFFFF;">
        <div style="font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;opacity:0.9;">FlipZo Security &amp; 1930 Cyber-Cell Escalation</div>
        <h1 style="margin:6px 0 4px;font-size:21px;line-height:1.3;color:#FFFFFF;">${escapeHtmlText(params.sourceLabel)}</h1>
        <div style="font-size:13px;opacity:0.95;">Case ID: <strong>${escapeHtmlText(c.complaintCode)}</strong> &nbsp;|&nbsp; ${escapeHtmlText(filedIst)} (IST)</div>
      </div>

      <div style="padding:22px 24px;">
        <div style="display:inline-block;background:#FEE2E2;color:#991B1B;font-size:12px;font-weight:700;padding:6px 12px;border-radius:999px;margin-bottom:16px;">
          Category: ${escapeHtmlText(reasonLabel)} &nbsp;•&nbsp; ${escapeHtmlText(params.accusedActionLabel)}
        </div>

        <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:18px;">
          <tr>
            <td style="padding:9px 12px;background:#F8FAFC;border:1px solid #E2E8F0;font-weight:700;width:38%;">Agreed Amount</td>
            <td style="padding:9px 12px;border:1px solid #E2E8F0;font-weight:700;color:#0F172A;">${escapeHtmlText(agreedText)}</td>
          </tr>
          <tr>
            <td style="padding:9px 12px;background:#F8FAFC;border:1px solid #E2E8F0;font-weight:700;">Received / Disputed Shortfall</td>
            <td style="padding:9px 12px;border:1px solid #E2E8F0;"><strong style="color:#BE123C;">Shortfall: ${escapeHtmlText(shortfallText)}</strong> (Received: ${escapeHtmlText(receivedText)})</td>
          </tr>
          <tr>
            <td style="padding:9px 12px;background:#F8FAFC;border:1px solid #E2E8F0;font-weight:700;">Exchange Code &amp; Area</td>
            <td style="padding:9px 12px;border:1px solid #E2E8F0;">${escapeHtmlText(e.exchangeCode || 'N/A')} &nbsp;•&nbsp; ${escapeHtmlText(e.meetupArea || 'N/A')}</td>
          </tr>
          <tr>
            <td style="padding:9px 12px;background:#F8FAFC;border:1px solid #E2E8F0;font-weight:700;">Logged GPS Coordinates</td>
            <td style="padding:9px 12px;border:1px solid #E2E8F0;">${escapeHtmlText(coordsText)}</td>
          </tr>
          ${
            c.utrCounterProof
              ? `<tr>
                  <td style="padding:9px 12px;background:#F8FAFC;border:1px solid #E2E8F0;font-weight:700;">Counterparty UTR ID</td>
                  <td style="padding:9px 12px;border:1px solid #E2E8F0;font-family:monospace;">${escapeHtmlText(c.utrCounterProof)}</td>
                </tr>`
              : ''
          }
        </table>

        <div style="background:#F0FDF4;border:1px solid #BBF7D0;border-radius:12px;padding:14px 16px;margin-bottom:14px;">
          <div style="font-size:11px;font-weight:800;color:#166534;letter-spacing:0.6px;margin-bottom:6px;">COMPLAINANT (VICTIM) DETAILS</div>
          <div style="font-size:13px;line-height:1.6;">
            <strong>Name:</strong> ${escapeHtmlText(e.reporterName || 'FlipZo User')}<br/>
            <strong>Phone:</strong> ${escapeHtmlText(e.reporterPhone || 'N/A')} &nbsp;|&nbsp; <strong>Email:</strong> ${escapeHtmlText(e.reporterEmail || 'N/A')}
          </div>
        </div>

        <div style="background:#FFF1F2;border:1px solid #FECDD3;border-radius:12px;padding:14px 16px;margin-bottom:14px;">
          <div style="font-size:11px;font-weight:800;color:#9F1239;letter-spacing:0.6px;margin-bottom:6px;">ACCUSED COUNTERPARTY AUDIT TRAIL</div>
          <div style="font-size:13px;line-height:1.6;">
            <strong>Name:</strong> ${escapeHtmlText(e.accusedName || c.accusedNameHint || 'Pending Lookup')}<br/>
            <strong>Phone:</strong> ${escapeHtmlText(e.accusedPhone || 'N/A')} &nbsp;|&nbsp; <strong>Email:</strong> ${escapeHtmlText(e.accusedEmail || 'N/A')}<br/>
            <strong>KYC Tier:</strong> ${escapeHtmlText(e.accusedVerificationLevel || 'UNVERIFIED')} &nbsp;|&nbsp; <strong>Devices Logged:</strong> ${e.accusedDeviceCount ?? 0} &nbsp;|&nbsp; <strong>Live Face Check:</strong> ${e.faceCheckCaptured ? 'Captured' : 'Not Captured'}
          </div>
        </div>

        <div style="background:#F8FAFC;border-left:4px solid #6D28D9;border-radius:8px;padding:12px 16px;margin-bottom:18px;">
          <div style="font-size:11px;font-weight:800;color:#4C1D95;letter-spacing:0.5px;margin-bottom:4px;">USER COMPLAINT / STATEMENT</div>
          <div style="font-size:14px;color:#1E293B;line-height:1.55;">${escapeHtmlText(params.statement)}</div>
        </div>

        <div style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:12px;padding:14px 16px;margin-bottom:20px;">
          <div style="font-size:12px;font-weight:800;color:#1E40AF;margin-bottom:6px;">Recommended Action (BNS Sec 316 / 318 &amp; IT Act 66D)</div>
          <ol style="margin:0;padding-left:18px;font-size:12.5px;color:#1E3A8A;line-height:1.65;">
            <li>Review the attached PDF Dossier &amp; verify victim statement against chat/UPI UTR logs inside FlipZo Admin Dashboard.</li>
            <li>For live financial recovery, advise complainant to call <strong>1930</strong> or file on <strong>https://cybercrime.gov.in</strong> with the Cyber-Cell PDF attached.</li>
            <li>Keep accused account frozen until Admin adjudication confirms scam ban or false claim.</li>
          </ol>
        </div>

        <div style="text-align:center;margin:20px 0 8px;">
          <a href="${escapeHtmlText(params.signedPdfUrl)}" style="display:inline-block;background:#6D28D9;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:10px;">Download Official Cyber-Cell Dossier PDF</a>
        </div>
      </div>

      <div style="background:#F8FAFC;border-top:1px solid #E2E8F0;padding:12px 24px;font-size:11px;color:#64748B;text-align:center;">
        Automated Security Dispatch from FlipZo Risk &amp; Trust Desk &nbsp;•&nbsp; Case ${escapeHtmlText(c.complaintCode)}
      </div>
    </div>
  </div>`;

  return { text, html };
}

export async function escalateFraudComplaintFromAi(params: {
  user?: IUser;
  message: string;
  amount?: number;
}) {
  const complaintCode = `FZ-CYBER-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  let matchedExchange = params.user
    ? await ExchangeRecord.findOne({ participants: params.user._id }).sort({ createdAt: -1 })
    : null;
  let accusedUser: IUser | null = null;
  let meetupArea: string | undefined;
  let meetupCoords: [number, number] | undefined;

  if (params.user) {
    const recentMatches = await Match.find({
      $or: [{ requesterId: params.user._id }, { receiverId: params.user._id }],
    })
      .sort({ createdAt: -1 })
      .limit(5);

    const lowerMsg = params.message.toLowerCase();
    for (const m of recentMatches) {
      const otherId =
        m.requesterId.toString() === params.user._id.toString() ? m.receiverId : m.requesterId;
      const otherUser = await User.findById(otherId);
      if (otherUser) {
        const nameLower = otherUser.name.toLowerCase();
        const nameMatches = nameLower.split(' ').some((part) => part.length >= 3 && lowerMsg.includes(part));
        if (nameMatches || !accusedUser) {
          accusedUser = otherUser;
          meetupArea = m.meetupPoint?.label;
          meetupCoords = m.meetupPoint?.coordinates as [number, number] | undefined;
          const rec = await ExchangeRecord.findOne({ matchId: m._id });
          if (rec) matchedExchange = rec;
          if (nameMatches) break;
        }
      }
    }
  }

  // Fallback: match by first name hint across recent counterparties if no user match linked above
  if (!accusedUser && matchedExchange && params.user) {
    const otherId = matchedExchange.participants.find(
      (p) => p.toString() !== params.user!._id.toString()
    );
    if (otherId) accusedUser = await User.findById(otherId);
  }

  const accusedUtr = accusedUser
    ? matchedExchange?.participantConfirmations?.find(
        (c) => c.userId.toString() === accusedUser!._id.toString()
      )?.upiReference
    : undefined;

  // Put exchange in neutral UNDER_REVIEW dispute without blindly banning/penalizing before verification
  if (matchedExchange && !['CANCELLED', 'DISPUTED'].includes(matchedExchange.completionStatus)) {
    matchedExchange.completionStatus = 'DISPUTED';
    matchedExchange.disputeStatus = 'UNDER_REVIEW';
    matchedExchange.disputeReason = 'PAYMENT_DISPUTE';
    matchedExchange.disputeReportedBy = params.user?._id;
    await matchedExchange.save();
  }

  if (accusedUser && params.user) {
    await Report.create({
      reporterId: params.user._id,
      reportedUserId: accusedUser._id,
      ...(matchedExchange ? { matchId: matchedExchange.matchId } : {}),
      reason: 'PAYMENT_DISPUTE',
      description: params.message.slice(0, 1000),
      status: 'INVESTIGATING',
    });

    await recordAuditLog({
      actorId: params.user._id,
      action: 'AI_FRAUD_COMPLAINT_UNDER_REVIEW',
      targetType: 'User',
      targetId: accusedUser._id.toString(),
      metadata: {
        complaintCode,
        hasCounterUtrProof: Boolean(accusedUtr),
        utrCounterProof: accusedUtr,
      },
    });
  }

  const disputedAmount = params.amount || matchedExchange?.agreedAmount;
  const classification = classifyFraudIncident(params.message);
  const adminUsers = await User.find({ role: 'ADMIN' }).select('email phone _id').limit(5);
  const ownerAlertEmail =
    env.OWNER_ALERT_EMAIL?.trim() ||
    adminUsers.find((a) => a.email)?.email ||
    'vishalpandey000090@gmail.com';
  const ownerAlertPhone =
    env.OWNER_ALERT_PHONE?.trim() || adminUsers.find((a) => a.phone)?.phone || '';

  const faceCaptured = Boolean(
    matchedExchange?.faceChecks?.some(
      (fc) => accusedUser && fc.subjectUserId.toString() === accusedUser._id.toString()
    )
  );

  const complaint = await FraudComplaint.create({
    complaintCode,
    reporterId: params.user?._id,
    accusedUserId: accusedUser?._id,
    exchangeRecordId: matchedExchange?._id,
    matchId: matchedExchange?.matchId,
    disputedAmount,
    reasonCode: classification.reasonCode,
    utrCounterProof: accusedUtr,
    resolutionDecision: 'PENDING_REVIEW',
    summary: params.message,
    evidenceSnapshot: {
      reporterName: params.user?.name || 'FlipZo User',
      reporterPhone: params.user?.phone,
      reporterEmail: params.user?.email,
      accusedName: accusedUser?.name,
      accusedPhone: accusedUser?.phone,
      accusedEmail: accusedUser?.email,
      accusedVerificationLevel: accusedUser?.verificationStatus?.level,
      accusedDeviceCount: accusedUser?.knownDeviceHashes?.length || 0,
      exchangeCode: matchedExchange?.exchangeCode,
      meetupArea: meetupArea || params.user?.currentAreaLabel,
      meetupCoordinates: meetupCoords,
      faceCheckCaptured: faceCaptured,
    },
    ownerAlertEmail: ownerAlertEmail || undefined,
    ownerAlertPhone: ownerAlertPhone || undefined,
    status: 'ESCALATED',
  });

  const pdfBuffer = buildCyberComplaintPdfBuffer(complaint);
  const signedPdfUrl = buildComplaintSignedPdfUrl(complaint._id.toString());

  let ownerEmailDelivered = false;
  let ownerSmsDelivered = false;

  if (ownerAlertEmail) {
    try {
      const formattedMail = buildPolishedFraudAlertEmail({
        complaint,
        sourceLabel: 'AI Fraud Desk Escalation',
        statement: params.message,
        signedPdfUrl,
        accusedActionLabel: 'Account Flagged for Review',
      });
      const emailRes = await sendEmail({
        to: ownerAlertEmail,
        subject: `[URGENT FLIPZO FRAUD] ${complaintCode} (${classification.reasonCode}) — INR ${disputedAmount ?? 'N/A'}`,
        text: formattedMail.text,
        html: formattedMail.html,
        attachments: [
          {
            filename: `${complaintCode}-cybercell-evidence.pdf`,
            content: pdfBuffer,
            contentType: 'application/pdf',
          },
        ],
      });
      ownerEmailDelivered = emailRes.delivered || emailRes.mode === 'dev-log';
    } catch {
      // Keep escalation flow non-fatal if SMTP transient error occurs
    }
  }

  if (ownerAlertPhone) {
    try {
      const smsRes = await sendAlertSms(
        ownerAlertPhone,
        `FLIPZO FRAUD ALERT ${complaintCode}: ${complaint.evidenceSnapshot.reporterName} reported INR ${
          disputedAmount ?? '?'
        } fraud vs ${accusedUser?.name || 'peer'}. Check email & Admin Panel immediately.`
      );
      ownerSmsDelivered = smsRes.delivered || smsRes.mode === 'dev-log';
    } catch {
      // Keep non-fatal if Twilio rejects unverified trial recipient
    }
  }

  complaint.ownerEmailDelivered = ownerEmailDelivered;
  complaint.ownerSmsDelivered = ownerSmsDelivered;
  await complaint.save();

  for (const admin of adminUsers) {
    await createAndDispatchNotification({
      userId: admin._id,
      type: 'SAFETY_UPDATE',
      title: `Urgent Fraud Complaint ${complaintCode}`,
      body: `${complaint.evidenceSnapshot.reporterName} reported a ₹${
        disputedAmount ?? 0
      } scam. Cyber-Cell Evidence PDF ready.`,
      data: { complaintId: complaint._id.toString(), complaintCode },
    });
  }

  await recordAuditLog({
    actorId: params.user?._id || new Types.ObjectId(),
    action: 'FRAUD_COMPLAINT_ESCALATED',
    targetType: 'FraudComplaint',
    targetId: complaint._id.toString(),
    metadata: {
      complaintCode,
      accusedUserId: accusedUser?._id?.toString(),
      disputedAmount,
      ownerEmailDelivered,
      ownerSmsDelivered,
    },
  });

    return {
    guidance: classification,
    complaint: {
      id: complaint._id.toString(),
      complaintCode: complaint.complaintCode,
      pdfUrl: `/api/ai/complaints/${complaint._id.toString()}/pdf`,
      cyberPortalUrl: 'https://cybercrime.gov.in',
      helpline: '1930',
      accusedName: accusedUser?.name,
      disputedAmount,
      utrCounterProof: accusedUtr,
      resolutionDecision: 'PENDING_REVIEW' as const,
      ownerNotifiedEmail: Boolean(ownerAlertEmail),
      ownerNotifiedPhone: Boolean(ownerAlertPhone),
      accusedFlaggedForReview: Boolean(accusedUser),
    },
  };
}

export async function createFraudComplaintFromRoomFreeze(params: {
  reporter: IUser;
  accusedUser: IUser | null;
  matchId: Types.ObjectId;
  exchangeRecordId: Types.ObjectId;
  exchangeCode: string;
  agreedAmount: number;
  meetupArea?: string;
  meetupCoords?: [number, number];
  reasonCode: string;
  receivedAmount?: number;
  shortfallAmount?: number;
  description: string;
  utrCounterProof?: string;
  faceCheckCaptured: boolean;
  proofPhotosCapturedCount: number;
  fraudEvidenceCaptured: boolean;
}) {
  const complaintCode = `FZ-CYBER-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const adminUsers = await User.find({ role: 'ADMIN' }).select('email phone _id').limit(5);
  const ownerAlertEmail =
    env.OWNER_ALERT_EMAIL?.trim() ||
    adminUsers.find((a) => a.email)?.email ||
    'vishalpandey000090@gmail.com';
  const ownerAlertPhone =
    env.OWNER_ALERT_PHONE?.trim() || adminUsers.find((a) => a.phone)?.phone || '';

  const complaint = await FraudComplaint.create({
    complaintCode,
    reporterId: params.reporter._id,
    accusedUserId: params.accusedUser?._id,
    exchangeRecordId: params.exchangeRecordId,
    matchId: params.matchId,
    disputedAmount: params.agreedAmount,
    receivedAmount: params.receivedAmount,
    shortfallAmount: params.shortfallAmount,
    reasonCode: params.reasonCode,
    utrCounterProof: params.utrCounterProof,
    resolutionDecision: 'PENDING_REVIEW',
    summary: `[${params.reasonCode}] ${params.description}`,
    evidenceSnapshot: {
      reporterName: params.reporter.name,
      reporterPhone: params.reporter.phone,
      reporterEmail: params.reporter.email,
      accusedName: params.accusedUser?.name,
      accusedPhone: params.accusedUser?.phone,
      accusedEmail: params.accusedUser?.email,
      accusedVerificationLevel: params.accusedUser?.verificationStatus?.level,
      accusedDeviceCount: params.accusedUser?.knownDeviceHashes?.length || 0,
      exchangeCode: params.exchangeCode,
      meetupArea: params.meetupArea || params.reporter.currentAreaLabel,
      meetupCoordinates: params.meetupCoords,
      faceCheckCaptured: params.faceCheckCaptured,
      proofPhotosCapturedCount: params.proofPhotosCapturedCount,
      fraudEvidenceCaptured: params.fraudEvidenceCaptured,
    },
    ownerAlertEmail: ownerAlertEmail || undefined,
    ownerAlertPhone: ownerAlertPhone || undefined,
    status: 'ESCALATED',
  });

  const pdfBuffer = buildCyberComplaintPdfBuffer(complaint);
  const signedPdfUrl = buildComplaintSignedPdfUrl(complaint._id.toString());
  let ownerEmailDelivered = false;
  let ownerSmsDelivered = false;

  if (ownerAlertEmail) {
    try {
      const formattedMail = buildPolishedFraudAlertEmail({
        complaint,
        sourceLabel: `In-Room Fraud Freeze (${params.reasonCode})`,
        statement: params.description,
        signedPdfUrl,
        accusedActionLabel: 'Exchange Frozen & Peer Blocked',
      });
      const emailRes = await sendEmail({
        to: ownerAlertEmail,
        subject: `[FLIPZO MATCH FREEZE - ${params.reasonCode}] ${complaintCode} (INR ${params.agreedAmount})`,
        text: formattedMail.text,
        html: formattedMail.html,
        attachments: [
          {
            filename: `${complaintCode}-cybercell-evidence.pdf`,
            content: pdfBuffer,
            contentType: 'application/pdf',
          },
        ],
      });
      ownerEmailDelivered = emailRes.delivered || emailRes.mode === 'dev-log';
    } catch {
      // Non-fatal
    }
  }

  if (ownerAlertPhone) {
    try {
      const smsRes = await sendAlertSms(
        ownerAlertPhone,
        `FLIPZO FREEZE ${complaintCode}: ${params.reporter.name} reported ${params.reasonCode} (INR ${params.agreedAmount}) vs ${
          params.accusedUser?.name || 'peer'
        }. Check Admin Panel.`
      );
      ownerSmsDelivered = smsRes.delivered || smsRes.mode === 'dev-log';
    } catch {
      // Non-fatal
    }
  }

  complaint.ownerEmailDelivered = ownerEmailDelivered;
  complaint.ownerSmsDelivered = ownerSmsDelivered;
  await complaint.save();

  for (const admin of adminUsers) {
    await createAndDispatchNotification({
      userId: admin._id,
      type: 'SAFETY_UPDATE',
      title: `Match Fraud Freeze ${complaintCode}`,
      body: `${params.reporter.name} froze ${params.exchangeCode} (${params.reasonCode}). Cyber-Cell PDF ready.`,
      data: { complaintId: complaint._id.toString(), complaintCode },
    });
  }

  return {
    complaint,
    pdfUrl: `/api/ai/complaints/${complaint._id.toString()}/pdf`,
    cyberPortalUrl: 'https://cybercrime.gov.in',
    helpline: '1930',
  };
}

/**
 * 2-Sided Admin Adjudication (Zero-Wallet Matchmaking Model):
 * Bans & blacklists confirmed scammers OR penalizes dishonest false-claim complainants.
 */
export async function adjudicateFraudComplaintByAdmin(params: {
  complaintId: string;
  decision: 'CONFIRM_SCAM_BAN' | 'FALSE_CLAIM_REJECTED';
  adminId: Types.ObjectId;
  adminNotes?: string;
}) {
  const complaint = await FraudComplaint.findById(params.complaintId);
  if (!complaint) {
    throw new AppError('Fraud complaint not found.', 404, 'COMPLAINT_NOT_FOUND');
  }
  if (complaint.status === 'RESOLVED') {
    throw new AppError('Complaint is already resolved.', 409, 'ALREADY_RESOLVED');
  }

  let accusedSuspended = false;
  let falseReporterFlagged = false;

  if (params.decision === 'CONFIRM_SCAM_BAN') {
    if (complaint.accusedUserId) {
      const accused = await User.findById(complaint.accusedUserId);
      if (accused && accused.role === 'USER') {
        accused.accountStatus = 'SUSPENDED';
        accused.isAvailable = false;
        accused.reputation.disputedExchanges += 1;
        await accused.save();
        await Session.deleteMany({ userId: accused._id });
        await blacklistUserAccount({
          userId: accused._id,
          reason: `Confirmed fraud case ${complaint.complaintCode}: ${params.adminNotes || 'Confirmed by admin'}`,
        });
        accusedSuspended = true;
      }
    }
  } else {
    // FALSE_CLAIM_REJECTED: Keep accused peer clear & penalize false complainant
    if (complaint.reporterId) {
      await applySuspiciousFlagAndAutoSuspend({
        targetUserId: complaint.reporterId,
        actorId: params.adminId,
        auditAction: 'FALSE_FRAUD_CLAIM_PENALTY',
        targetType: 'User',
        targetId: complaint.reporterId.toString(),
        metadata: { complaintCode: complaint.complaintCode, notes: params.adminNotes },
      });
      falseReporterFlagged = true;
    }
    if (complaint.accusedUserId) {
      await createAndDispatchNotification({
        userId: complaint.accusedUserId,
        type: 'SAFETY_UPDATE',
        title: `Dispute Cleared (${complaint.complaintCode})`,
        body: 'FlipZo verification confirmed your compliance and cleared this complaint against your profile.',
        data: { complaintCode: complaint.complaintCode },
      });
    }
  }

  if (complaint.exchangeRecordId) {
    await ExchangeRecord.updateOne(
      { _id: complaint.exchangeRecordId },
      {
        $set: {
          disputeStatus: 'RESOLVED',
          adminResolutionNotes:
            params.adminNotes || `Resolved by admin: ${params.decision}`,
        },
      }
    );
  }

  complaint.status = 'RESOLVED';
  complaint.resolutionDecision = params.decision;
  complaint.adminNotes = params.adminNotes;
  complaint.resolvedBy = params.adminId;
  complaint.resolvedAt = new Date();
  await complaint.save();

  await recordAuditLog({
    actorId: params.adminId,
    action: `ADMIN_COMPLAINT_${params.decision}`,
    targetType: 'FraudComplaint',
    targetId: complaint._id.toString(),
    metadata: {
      complaintCode: complaint.complaintCode,
      accusedSuspended,
      falseReporterFlagged,
    },
  });

  return { complaint, accusedSuspended, falseReporterFlagged };
}
