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
  const rows: Array<{ text: string; bold?: boolean; size?: number }> = [
    { text: 'FLIPZO CYBER-CRIME & POLICE EVIDENCE DOSSIER', bold: true, size: 15 },
    { text: `Case Reference ID: ${complaint.complaintCode}`, bold: true, size: 11 },
    { text: `Generated At (UTC): ${new Date(complaint.createdAt || Date.now()).toISOString()}`, size: 10 },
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
  const adminUsers = await User.find({ role: 'ADMIN' }).select('email phone _id').limit(5);
  const ownerAlertEmail =
    env.OWNER_ALERT_EMAIL?.trim() || adminUsers.find((a) => a.email)?.email || '';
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
    disputedAmount,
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

  let ownerEmailDelivered = false;
  let ownerSmsDelivered = false;

  if (ownerAlertEmail) {
    try {
      const emailRes = await sendEmail({
        to: ownerAlertEmail,
        subject: `[URGENT FLIPZO FRAUD] ${complaintCode} — INR ${disputedAmount ?? 'N/A'}`,
        text: `Urgent fraud report filed by ${complaint.evidenceSnapshot.reporterName} (${
          complaint.evidenceSnapshot.reporterPhone || 'N/A'
        }). Accused: ${accusedUser?.name || 'Unknown'} (${
          accusedUser?.phone || 'N/A'
        }). Case ID: ${complaintCode}. Evidence PDF attached.`,
        html: `<p><strong>Urgent FlipZo Fraud Alert (${complaintCode})</strong></p>
          <p><strong>Victim:</strong> ${complaint.evidenceSnapshot.reporterName} (${complaint.evidenceSnapshot.reporterPhone || 'N/A'})</p>
          <p><strong>Accused:</strong> ${accusedUser?.name || 'Pending lookup'} (${accusedUser?.phone || 'N/A'})</p>
          <p><strong>Disputed Amount:</strong> INR ${disputedAmount ?? 'N/A'}</p>
          <p><strong>Statement:</strong> ${params.message}</p>`,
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
    env.OWNER_ALERT_EMAIL?.trim() || adminUsers.find((a) => a.email)?.email || '';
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
  let ownerEmailDelivered = false;
  let ownerSmsDelivered = false;

  if (ownerAlertEmail) {
    try {
      const emailRes = await sendEmail({
        to: ownerAlertEmail,
        subject: `[FLIPZO MATCH FREEZE - ${params.reasonCode}] ${complaintCode} (INR ${params.agreedAmount})`,
        text: `In-Room Fraud Freeze by ${params.reporter.name} (${params.reporter.phone}). Reason: ${params.reasonCode}. Accused: ${
          params.accusedUser?.name || 'Peer'
        } (${params.accusedUser?.phone || 'N/A'}). Agreed: INR ${params.agreedAmount}, Received: INR ${
          params.receivedAmount ?? 'N/A'
        }. Statement: ${params.description}`,
        html: `<p><strong>FlipZo In-Room Fraud Freeze (${complaintCode})</strong></p>
          <p><strong>Reason:</strong> ${params.reasonCode}</p>
          <p><strong>Victim:</strong> ${params.reporter.name} (${params.reporter.phone})</p>
          <p><strong>Accused:</strong> ${params.accusedUser?.name || 'Peer'} (${params.accusedUser?.phone || 'N/A'})</p>
          <p><strong>Agreed:</strong> INR ${params.agreedAmount} | <strong>Received:</strong> INR ${
            params.receivedAmount ?? 'N/A'
          }</p>
          <p><strong>Statement:</strong> ${params.description}</p>`,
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
