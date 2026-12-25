import mongoose, { Document, Schema, Types } from 'mongoose';

export type ExchangeDirection = 'CASH_TO_UPI' | 'UPI_TO_CASH';
export type RequestStatus = 'SEARCHING' | 'MATCHED' | 'EXPIRED' | 'CANCELLED' | 'COMPLETED';

export interface IExchangeRequest extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  direction: ExchangeDirection;
  amount: number;
  minimumMatchAmount: number;
  maximumMatchAmount: number;
  allowPartialMatch: boolean;
  location: {
    type: 'Point';
    coordinates: [number, number]; // [lng, lat] - NEVER expose exact coords publicly
  };
  approximateLocation: {
    type: 'Point';
    coordinates: [number, number]; // Rounded/offset for privacy-safe map preview
  };
  areaLabel: string;
  searchRadiusKm: number;
  status: RequestStatus;
  note?: string;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const exchangeRequestSchema = new Schema<IExchangeRequest>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    direction: {
      type: String,
      enum: ['CASH_TO_UPI', 'UPI_TO_CASH'],
      required: true,
    },
    amount: { type: Number, required: true, min: 1 },
    minimumMatchAmount: { type: Number, required: true, min: 1 },
    maximumMatchAmount: { type: Number, required: true, min: 1 },
    allowPartialMatch: { type: Boolean, default: false },
    location: {
      type: {
        type: String,
        enum: ['Point'],
        default: 'Point',
        required: true,
      },
      coordinates: {
        type: [Number],
        required: true,
      },
    },
    approximateLocation: {
      type: {
        type: String,
        enum: ['Point'],
        default: 'Point',
        required: true,
      },
      coordinates: {
        type: [Number],
        required: true,
      },
    },
    areaLabel: { type: String, default: 'Nearby area', maxlength: 120 },
    searchRadiusKm: { type: Number, required: true, min: 0.5, max: 250 },
    status: {
      type: String,
      enum: ['SEARCHING', 'MATCHED', 'EXPIRED', 'CANCELLED', 'COMPLETED'],
      default: 'SEARCHING',
    },
    note: { type: String, maxlength: 240, default: '' },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

exchangeRequestSchema.index({ location: '2dsphere' });
exchangeRequestSchema.index({ status: 1, direction: 1, expiresAt: 1 });
exchangeRequestSchema.index({ userId: 1, status: 1, createdAt: -1 });
exchangeRequestSchema.index(
  { userId: 1 },
  { unique: true, partialFilterExpression: { status: 'SEARCHING' } }
);
exchangeRequestSchema.index({ expiresAt: 1 });

export const ExchangeRequest = mongoose.model<IExchangeRequest>(
  'ExchangeRequest',
  exchangeRequestSchema
);
