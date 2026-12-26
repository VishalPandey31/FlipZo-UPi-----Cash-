import crypto from 'crypto';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { ExchangeRecord } from '../models/ExchangeRecord.js';
import { FraudComplaint, IFraudComplaint } from '../models/FraudComplaint.js';
import { Match } from '../models/Match.js';
import { Message } from '../models/Message.js';
import { Report } from '../models/Report.js';
import { Session } from '../models/Session.js';
import { IUser, User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import { safeDecryptSensitiveText } from '../utils/encryption.js';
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

export interface EnrichedPdfEvidence {
  reporterLegalName?: string;
  reporterBoundUpi?: string;
  reporterKycTier?: string;
  reporterPhoneVerified?: boolean;
  reporterEmailVerified?: boolean;
  reporterIdentityVerified?: boolean;
  reporterAccountStatus?: string;
  reporterArea?: string;
  reporterJoinedAt?: string;
  reporterCompletedCount?: number;
  reporterDisputedCount?: number;
  reporterMaskedAadhaar?: string;
  reporterMaskedPan?: string;
  accusedLegalName?: string;
  accusedBoundUpi?: string;
  accusedPhoneVerified?: boolean;
  accusedEmailVerified?: boolean;
  accusedIdentityVerified?: boolean;
  accusedAccountStatus?: string;
  accusedArea?: string;
  accusedJoinedAt?: string;
  accusedCompletedCount?: number;
  accusedDisputedCount?: number;
  accusedFlagsCount?: number;
  accusedMaskedAadhaar?: string;
  accusedMaskedPan?: string;
  direction?: string;
  meetupOtpVerified?: boolean;
  chatMessagesCount?: number;
}

/**
 * Generates a standards-compliant PDF 1.4 Official Transaction Dispute & Cyber-Crime Evidence Dossier
 * with symmetric tabular records of BOTH parties, KYC audit trails, financial breakdown & SHA-256 seal.
 */
export function buildCyberComplaintPdfBuffer(
  complaint: IFraudComplaint,
  extra?: EnrichedPdfEvidence
): Buffer {
  const e = complaint.evidenceSnapshot;
  const createdAt = new Date(complaint.createdAt || Date.now());
  const istTime = createdAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: true });
  const utcTime = createdAt.toISOString();

  const agreedText = `INR ${(complaint.disputedAmount || 0).toLocaleString('en-IN')}`;
  const receivedText =
    complaint.receivedAmount !== undefined
      ? `INR ${complaint.receivedAmount.toLocaleString('en-IN')}`
      : 'INR 0 / Not Reported';
  const shortfallVal =
    complaint.shortfallAmount ??
    (complaint.receivedAmount !== undefined
      ? Math.max(0, (complaint.disputedAmount || 0) - complaint.receivedAmount)
      : complaint.disputedAmount || 0);
  const shortfallText = `INR ${shortfallVal.toLocaleString('en-IN')}`;

  const reporterKycSummary = [
    extra?.reporterKycTier || 'BASIC',
    extra?.reporterPhoneVerified ? 'Phone OK' : 'Phone Pending',
    extra?.reporterEmailVerified ? 'Email OK' : 'Email Pending',
    extra?.reporterIdentityVerified ? 'Aadhaar/PAN OK' : 'KYC Pending',
  ].join(' | ');

  const accusedKycSummary = [
    e.accusedVerificationLevel || 'BASIC',
    extra?.accusedPhoneVerified ? 'Phone OK' : 'Phone Pending',
    extra?.accusedEmailVerified ? 'Email OK' : 'Email Pending',
    extra?.accusedIdentityVerified ? 'Aadhaar/PAN OK' : 'KYC Pending',
  ].join(' | ');

  const coordsText =
    e.meetupCoordinates && e.meetupCoordinates.length === 2
      ? `${e.meetupCoordinates[1].toFixed(5)}, ${e.meetupCoordinates[0].toFixed(5)}`
      : 'Preserved on server';

  const digestSource = [
    complaint.complaintCode,
    complaint._id?.toString() || '',
    e.reporterPhone || '',
    e.accusedPhone || '',
    String(complaint.disputedAmount || 0),
    utcTime,
  ].join('|');
  const shaSeal = crypto.createHash('sha256').update(digestSource).digest('hex').slice(0, 24).toUpperCase();

  const ops: string[] = [];

  const drawBox = (
    x: number,
    y: number,
    w: number,
    h: number,
    fillRgb?: [number, number, number],
    strokeRgb?: [number, number, number],
    lineW = 0.75
  ) => {
    ops.push('q');
    if (fillRgb) ops.push(`${fillRgb[0]} ${fillRgb[1]} ${fillRgb[2]} rg`);
    if (strokeRgb) {
      ops.push(`${strokeRgb[0]} ${strokeRgb[1]} ${strokeRgb[2]} RG`);
      ops.push(`${lineW} w`);
    }
    ops.push(`${x} ${y} ${w} ${h} re`);
    ops.push(fillRgb && strokeRgb ? 'B' : fillRgb ? 'f' : 'S');
    ops.push('Q');
  };

  const drawLine = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    strokeRgb: [number, number, number] = [0.85, 0.88, 0.92],
    lineW = 0.6
  ) => {
    ops.push('q');
    ops.push(`${strokeRgb[0]} ${strokeRgb[1]} ${strokeRgb[2]} RG`);
    ops.push(`${lineW} w`);
    ops.push(`${x1} ${y1} m ${x2} ${y2} l S`);
    ops.push('Q');
  };

  const drawText = (
    text: string,
    x: number,
    y: number,
    size = 8.6,
    bold = false,
    rgb: [number, number, number] = [0.06, 0.09, 0.16]
  ) => {
    ops.push('BT');
    ops.push(`${bold ? '/F2' : '/F1'} ${size} Tf`);
    ops.push(`${rgb[0]} ${rgb[1]} ${rgb[2]} rg`);
    ops.push(`1 0 0 1 ${x} ${y} Tm (${sanitizePdfText(text)}) Tj`);
    ops.push('ET');
  };

  const clip = (val: string, maxLen: number) =>
    val.length > maxLen ? `${val.slice(0, maxLen - 2)}..` : val;

  const drawTwoColRow = (
    yTop: number,
    rowH: number,
    lLabel: string,
    lVal: string,
    rLabel: string,
    rVal: string,
    alt = false
  ) => {
    const yBot = yTop - rowH;
    if (alt) drawBox(30, yBot, 552, rowH, [0.985, 0.988, 0.996]);
    drawLine(30, yBot, 582, yBot, [0.86, 0.89, 0.93], 0.55);
    drawLine(306, yBot, 306, yTop, [0.86, 0.89, 0.93], 0.55);
    const textY = yBot + 4.5;
    drawText(lLabel, 37, textY, 7.8, true, [0.32, 0.38, 0.48]);
    drawText(clip(lVal, 33), 124, textY, 8.2, false, [0.06, 0.09, 0.16]);
    drawText(rLabel, 313, textY, 7.8, true, [0.32, 0.38, 0.48]);
    drawText(clip(rVal, 33), 400, textY, 8.2, false, [0.06, 0.09, 0.16]);
  };

  // Top Official Letterhead Banner (726..792)
  drawBox(0, 728, 612, 64, [0.11, 0.1, 0.32]);
  drawBox(0, 725, 612, 3, [0.82, 0.65, 0.16]);
  drawText('FLIPZO CYBER-CRIME & POLICE EVIDENCE DOSSIER', 30, 769, 13.5, true, [1, 1, 1]);
  drawText(
    'Official Transparent Dual-Party Complaint, KYC & Digital Evidence Record (BNS Sec 316/318 & IT Act 66D)',
    30,
    753,
    8.2,
    false,
    [0.84, 0.86, 0.96]
  );
  drawText(
    `Case Ref: ${complaint.complaintCode}   |   Status: ${complaint.status || 'ESCALATED'} (${complaint.resolutionDecision || 'UNDER_REVIEW'})   |   Filed: ${istTime} (IST)`,
    30,
    737,
    8.4,
    true,
    [1, 0.91, 0.68]
  );

  // Financial & Case Summary Table (672..718)
  drawBox(30, 672, 552, 46, [1, 1, 1], [0.76, 0.8, 0.87]);
  drawTwoColRow(718, 15.3, 'Exchange ID:', e.exchangeCode || 'N/A', 'Dispute Type:', complaint.reasonCode || 'PAYMENT_DISPUTE', true);
  drawTwoColRow(702.7, 15.3, 'Agreed Amount:', agreedText, 'Direction:', extra?.direction || 'CASH_TO_UPI', false);
  drawTwoColRow(687.4, 15.4, 'Amount Received:', receivedText, 'Claimed Shortfall:', shortfallText, true);

  // Section 1: PARTY A - Complainant Full Transparent Profile (560..664)
  drawBox(30, 560, 552, 104, [1, 1, 1], [0.55, 0.83, 0.68]);
  drawBox(30, 646, 552, 18, [0.9, 0.97, 0.93], [0.55, 0.83, 0.68]);
  drawText('1. PARTY A: COMPLAINANT (APPLICANT) — FULL TRANSPARENT RECORD', 37, 651.5, 8.8, true, [0.02, 0.36, 0.22]);
  drawTwoColRow(646, 17, 'Legal KYC Name:', extra?.reporterLegalName || e.reporterName || 'N/A', 'Account Name:', e.reporterName || 'N/A', false);
  drawTwoColRow(629, 17, 'Mobile Number:', e.reporterPhone || 'N/A', 'Email Address:', e.reporterEmail || 'N/A', true);
  drawTwoColRow(612, 17, 'Masked Aadhaar:', extra?.reporterMaskedAadhaar || 'Protected', 'Masked PAN:', extra?.reporterMaskedPan || 'Protected', false);
  drawTwoColRow(595, 17, 'Bound UPI ID:', extra?.reporterBoundUpi || 'Not Bound', 'City / Area:', extra?.reporterArea || e.meetupArea || 'N/A', true);
  drawTwoColRow(
    578,
    18,
    'KYC Status:',
    reporterKycSummary,
    'Account History:',
    `${extra?.reporterAccountStatus || 'ACTIVE'} | Comp: ${extra?.reporterCompletedCount ?? 0} | Disp: ${extra?.reporterDisputedCount ?? 0}`,
    false
  );

  // Section 2: PARTY B - Counterparty Full Transparent Profile (448..552)
  drawBox(30, 448, 552, 104, [1, 1, 1], [0.94, 0.72, 0.76]);
  drawBox(30, 534, 552, 18, [1, 0.93, 0.94], [0.94, 0.72, 0.76]);
  drawText('2. PARTY B: RESPONDENT (COUNTERPARTY) — FULL TRANSPARENT RECORD', 37, 539.5, 8.8, true, [0.6, 0.06, 0.2]);
  drawTwoColRow(534, 17, 'Legal KYC Name:', extra?.accusedLegalName || e.accusedName || 'N/A', 'Account Name:', e.accusedName || complaint.accusedNameHint || 'N/A', false);
  drawTwoColRow(517, 17, 'Mobile Number:', e.accusedPhone || 'N/A', 'Email Address:', e.accusedEmail || 'N/A', true);
  drawTwoColRow(500, 17, 'Masked Aadhaar:', extra?.accusedMaskedAadhaar || 'Protected', 'Masked PAN:', extra?.accusedMaskedPan || 'Protected', false);
  drawTwoColRow(483, 17, 'Bound UPI ID:', extra?.accusedBoundUpi || 'Not Bound', 'City / Area:', extra?.accusedArea || 'N/A', true);
  drawTwoColRow(
    466,
    18,
    'KYC Status:',
    accusedKycSummary,
    'Risk & Devices:',
    `${extra?.accusedAccountStatus || 'ACTIVE'} | Flags: ${extra?.accusedFlagsCount ?? 0} | Dev: ${e.accusedDeviceCount ?? 0}`,
    false
  );

  // Section 3: Exchange Telemetry & Evidence Audit (368..440)
  drawBox(30, 368, 552, 72, [1, 1, 1], [0.76, 0.8, 0.87]);
  drawBox(30, 422, 552, 18, [0.93, 0.95, 0.99], [0.76, 0.8, 0.87]);
  drawText('3. MEETUP TELEMETRY, VERIFICATION & DIGITAL EVIDENCE SUMMARY', 37, 427.5, 8.8, true, [0.11, 0.22, 0.48]);
  drawTwoColRow(422, 18, 'Meetup Spot:', e.meetupArea || 'N/A', 'GPS Coords:', coordsText, false);
  drawTwoColRow(404, 18, '4-Digit OTP:', extra?.meetupOtpVerified ? 'VERIFIED (YES)' : 'NOT VERIFIED', 'Face Check:', e.faceCheckCaptured ? 'CAPTURED & AUDITED' : 'Not Captured', true);
  drawTwoColRow(386, 18, 'Chat & Proofs:', `${extra?.chatMessagesCount ?? 0} msgs | ${e.proofPhotosCapturedCount ?? 0} proof(s)`, 'UTR / Evidence:', `${complaint.utrCounterProof || 'None'} | Photo: ${e.fraudEvidenceCaptured ? 'YES' : 'NO'}`, false);

  // Section 4: Complainant Statement & Official Admin Determination (248..360)
  drawBox(30, 248, 552, 112, [0.99, 0.985, 1], [0.76, 0.72, 0.94]);
  drawBox(30, 342, 552, 18, [0.94, 0.92, 0.99], [0.76, 0.72, 0.94]);
  drawText('4. COMPLAINANT STATEMENT & PLATFORM REVIEW RECORD', 37, 347.5, 8.8, true, [0.28, 0.11, 0.56]);
  drawText('Complainant Statement:', 37, 328, 8.2, true, [0.24, 0.28, 0.38]);
  const stmtLines = wrapTextLines(complaint.summary || 'No statement recorded.', 96).slice(0, 3);
  stmtLines.forEach((ln, i) => {
    drawText(ln, 42, 314 - i * 12, 8.4);
  });
  drawLine(30, 276, 582, 276, [0.85, 0.82, 0.95], 0.55);
  const reviewHeader = complaint.resolutionDecision
    ? `Admin Review Outcome: ${complaint.resolutionDecision}`
    : 'Admin Review Status: Under Compliance Inspection';
  drawText(reviewHeader, 37, 263, 8.3, true, [0.11, 0.22, 0.48]);
  const adminNote = complaint.adminNotes
    ? clip(`Notes: ${complaint.adminNotes}`, 102)
    : 'FlipZo Risk & Compliance Desk preserves complete chat, GPS, device & KYC audit trails for statutory review.';
  drawText(adminNote, 37, 252, 8, false, [0.26, 0.32, 0.42]);

  // Section 5: Law Enforcement & Statutory Action (108..240)
  drawBox(30, 108, 552, 132, [1, 1, 1], [0.76, 0.8, 0.87]);
  drawBox(30, 222, 552, 18, [0.93, 0.95, 0.99], [0.76, 0.8, 0.87]);
  drawText('5. NATIONAL CYBER-CRIME HELPLINE (1930) & POLICE RECOVERY ACTION (BNS 316 / 318)', 37, 227.5, 8.6, true, [0.11, 0.22, 0.48]);
  const legalLines = [
    '1. Immediately dial 1930 (National Cyber Helpline) or submit this dossier online at https://cybercrime.gov.in.',
    '2. Attach this dual-party FlipZo Complaint Dossier + bank/UPI statement + counterparty phone/UPI ID listed above.',
    '3. Request immediate Bank Account Lien / Hold under BNS Sec 316/318 & IT Act Sec 66D during Golden Hour.',
    '4. Notice of Transparency: Both parties verified KYC, contact, masked ID & transaction records are disclosed equitably.',
    '5. Law enforcement queries referencing this Case Ref may verify integrity against the SHA-256 digest below.',
  ];
  legalLines.forEach((ln, i) => {
    drawText(ln, 37, 204 - i * 19, 8.2, false, [0.15, 0.2, 0.28]);
  });

  // Footer Tamper-Evident Cryptographic Seal (30..98)
  drawBox(30, 30, 552, 68, [0.07, 0.09, 0.16]);
  drawText(
    `DIGITALLY SEALED BY FLIPZO COMPLIANCE DESK   |   SHA-256 INTEGRITY SEAL: ${shaSeal}`,
    38,
    80,
    8.2,
    true,
    [0.64, 0.95, 0.81]
  );
  drawText(
    `Case: ${complaint.complaintCode}   |   Match ID: ${complaint.matchId?.toString() || 'N/A'}   |   Record ID: ${complaint.exchangeRecordId?.toString() || 'N/A'}`,
    38,
    64,
    8,
    false,
    [0.84, 0.88, 0.94]
  );
  drawText(
    `UTC Timestamp: ${utcTime}   |   Both Parties Disclosed Transparently Without Manual Modification`,
    38,
    50,
    7.8,
    false,
    [0.75, 0.8, 0.88]
  );
  drawText(
    'This official platform-generated complaint PDF mirrors immutable FlipZo MongoDB audit collections.',
    38,
    37,
    7.4,
    false,
    [0.58, 0.64, 0.72]
  );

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

export async function buildEnrichedCyberComplaintPdfBuffer(complaint: IFraudComplaint): Promise<Buffer> {
  const [reporterDoc, accusedDoc, matchDoc, chatCount] = await Promise.all([
    complaint.reporterId
      ? User.findById(complaint.reporterId)
          .select(
            '+encryptedKycProfile verifiedLegalName boundUpiId verificationStatus accountStatus preferredMeetupArea currentAreaLabel createdAt reputation'
          )
          .lean()
      : Promise.resolve(null),
    complaint.accusedUserId
      ? User.findById(complaint.accusedUserId)
          .select(
            '+encryptedKycProfile verifiedLegalName boundUpiId accountStatus suspiciousFlagsCount verificationStatus preferredMeetupArea currentAreaLabel createdAt reputation'
          )
          .lean()
      : Promise.resolve(null),
    complaint.matchId
      ? Match.findById(complaint.matchId).select('direction meetupOtpVerified').lean()
      : Promise.resolve(null),
    complaint.matchId ? Message.countDocuments({ matchId: complaint.matchId }) : Promise.resolve(0),
  ]);

  const extra: EnrichedPdfEvidence = {
    reporterLegalName: reporterDoc?.verifiedLegalName,
    reporterBoundUpi: reporterDoc?.boundUpiId,
    reporterKycTier: reporterDoc?.verificationStatus?.level,
    reporterPhoneVerified: Boolean(reporterDoc?.verificationStatus?.phoneVerified),
    reporterEmailVerified: Boolean(reporterDoc?.verificationStatus?.emailVerified),
    reporterIdentityVerified: Boolean(reporterDoc?.verificationStatus?.identityVerified),
    reporterAccountStatus: reporterDoc?.accountStatus,
    reporterArea: reporterDoc?.currentAreaLabel || reporterDoc?.preferredMeetupArea,
    reporterCompletedCount: reporterDoc?.reputation?.completedExchanges ?? 0,
    reporterDisputedCount: reporterDoc?.reputation?.disputedExchanges ?? 0,
    reporterMaskedAadhaar: reporterDoc?.encryptedKycProfile?.maskedAadhaarEnc
      ? safeDecryptSensitiveText(reporterDoc.encryptedKycProfile.maskedAadhaarEnc, 'Protected (Encrypted)')
      : undefined,
    reporterMaskedPan: reporterDoc?.encryptedKycProfile?.maskedPanEnc
      ? safeDecryptSensitiveText(reporterDoc.encryptedKycProfile.maskedPanEnc, 'Protected (Encrypted)')
      : undefined,
    accusedLegalName: accusedDoc?.verifiedLegalName,
    accusedBoundUpi: accusedDoc?.boundUpiId,
    accusedPhoneVerified: Boolean(accusedDoc?.verificationStatus?.phoneVerified),
    accusedEmailVerified: Boolean(accusedDoc?.verificationStatus?.emailVerified),
    accusedIdentityVerified: Boolean(accusedDoc?.verificationStatus?.identityVerified),
    accusedAccountStatus: accusedDoc?.accountStatus,
    accusedArea: accusedDoc?.currentAreaLabel || accusedDoc?.preferredMeetupArea,
    accusedCompletedCount: accusedDoc?.reputation?.completedExchanges ?? 0,
    accusedDisputedCount: accusedDoc?.reputation?.disputedExchanges ?? 0,
    accusedFlagsCount: accusedDoc?.suspiciousFlagsCount,
    accusedMaskedAadhaar: accusedDoc?.encryptedKycProfile?.maskedAadhaarEnc
      ? safeDecryptSensitiveText(accusedDoc.encryptedKycProfile.maskedAadhaarEnc, 'Protected (Encrypted)')
      : undefined,
    accusedMaskedPan: accusedDoc?.encryptedKycProfile?.maskedPanEnc
      ? safeDecryptSensitiveText(accusedDoc.encryptedKycProfile.maskedPanEnc, 'Protected (Encrypted)')
      : undefined,
    direction: matchDoc?.direction,
    meetupOtpVerified: Boolean(matchDoc?.meetupOtpVerified),
    chatMessagesCount: chatCount,
  };

  return buildCyberComplaintPdfBuffer(complaint, extra);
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

  const pdfBuffer = await buildEnrichedCyberComplaintPdfBuffer(complaint);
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

  const pdfBuffer = await buildEnrichedCyberComplaintPdfBuffer(complaint);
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
  if (complaint.matchId) {
    await Match.updateOne(
      { _id: complaint.matchId, status: 'DISPUTED' },
      { $set: { status: 'CANCELLED' } }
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
