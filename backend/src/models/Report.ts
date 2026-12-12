import mongoose, { Document, Schema, Types } from 'mongoose';

export type ReportStatus = 'OPEN' | 'INVESTIGATING' | 'RESOLVED' | 'DISMISSED';

export interface IReport extends Document {
  _id: Types.ObjectId;
  reporterId: Types.ObjectId;
  reportedUserId: Types.ObjectId;
  matchId?: Types.ObjectId;
  reason: string;
  description: string;
  status: ReportStatus;
  adminNotes?: string;
  resolvedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const reportSchema = new Schema<IReport>(
  {
    reporterId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reportedUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    matchId: { type: Schema.Types.ObjectId, ref: 'Match' },
    reason: {
      type: String,
      enum: [
        'NO_SHOW',
        'AMOUNT_MISMATCH',
        'SUSPICIOUS_BEHAVIOR',
        'HARASSMENT',
        'REQUESTED_SENSITIVE_INFO',
        'COUNTERFEIT_CONCERN',
        'PAYMENT_DISPUTE',
        'OTHER',
      ],
      required: true,
    },
    description: { type: String, required: true, maxlength: 1000 },
    status: {
      type: String,
      enum: ['OPEN', 'INVESTIGATING', 'RESOLVED', 'DISMISSED'],
      default: 'OPEN',
    },
    adminNotes: { type: String, maxlength: 1000 },
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

reportSchema.index({ status: 1, createdAt: -1 });
reportSchema.index({ reportedUserId: 1, createdAt: -1 });
reportSchema.index({ reporterId: 1 });

export const Report = mongoose.model<IReport>('Report', reportSchema);
