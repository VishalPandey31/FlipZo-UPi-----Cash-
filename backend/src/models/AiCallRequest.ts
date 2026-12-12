import mongoose, { Document, Schema, Types } from 'mongoose';

export type CallPurpose =
  | 'NO_MATCH_FOUND'
  | 'ACTIVE_MATCH_OTP'
  | 'EXCHANGE_DISPUTE'
  | 'VERIFICATION_HELP'
  | 'GENERAL_SUPPORT';

export type CallStatus = 'QUEUED' | 'RINGING' | 'CONNECTED' | 'COMPLETED' | 'FAILED';

export interface IAiCallRequest extends Document {
  _id: Types.ObjectId;
  userId?: Types.ObjectId;
  phone: string;
  purpose: CallPurpose;
  language: 'HINGLISH' | 'ENGLISH' | 'MARATHI';
  notes?: string;
  provider: 'bolna-pstn' | 'twilio-pstn' | 'vapi-pstn' | 'in-app-ai-call';
  externalCallSid?: string;
  status: CallStatus;
  aiResolutionSummary?: string;
  failureReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const aiCallRequestSchema = new Schema<IAiCallRequest>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    phone: { type: String, required: true, trim: true },
    purpose: {
      type: String,
      enum: [
        'NO_MATCH_FOUND',
        'ACTIVE_MATCH_OTP',
        'EXCHANGE_DISPUTE',
        'VERIFICATION_HELP',
        'GENERAL_SUPPORT',
      ],
      required: true,
    },
    language: { type: String, enum: ['HINGLISH', 'ENGLISH', 'MARATHI'], default: 'HINGLISH' },
    notes: { type: String, maxlength: 400 },
    provider: {
      type: String,
      enum: ['bolna-pstn', 'twilio-pstn', 'vapi-pstn', 'in-app-ai-call'],
      required: true,
    },
    externalCallSid: { type: String },
    status: {
      type: String,
      enum: ['QUEUED', 'RINGING', 'CONNECTED', 'COMPLETED', 'FAILED'],
      default: 'QUEUED',
    },
    aiResolutionSummary: { type: String, maxlength: 1000 },
    failureReason: { type: String, maxlength: 500 },
  },
  { timestamps: true }
);

aiCallRequestSchema.index({ userId: 1, createdAt: -1 });
aiCallRequestSchema.index({ phone: 1, createdAt: -1 });

export const AiCallRequest = mongoose.model<IAiCallRequest>(
  'AiCallRequest',
  aiCallRequestSchema
);
