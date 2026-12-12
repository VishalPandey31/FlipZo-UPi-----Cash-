import { Types } from 'mongoose';
import { AuditLog } from '../models/AuditLog.js';
import { logger } from '../utils/logger.js';

export async function recordAuditLog(params: {
  actorId?: string | Types.ObjectId;
  action: string;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
}): Promise<void> {
  try {
    await AuditLog.create({
      actorId: params.actorId ? new Types.ObjectId(params.actorId) : undefined,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      metadata: params.metadata,
      ipAddress: params.ipAddress,
    });
  } catch (err) {
    logger.error('Failed to write audit log', {
      action: params.action,
      error: (err as Error).message,
    });
  }
}
