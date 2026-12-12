import mongoose, { Document, Schema, Types } from 'mongoose';

export interface ISystemSetting extends Document {
  key: string;
  value: unknown;
  description?: string;
  updatedBy?: Types.ObjectId;
  updatedAt: Date;
}

const systemSettingSchema = new Schema<ISystemSetting>(
  {
    key: { type: String, required: true, unique: true },
    value: { type: Schema.Types.Mixed, required: true },
    description: { type: String, maxlength: 300 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: { createdAt: false, updatedAt: true } }
);

export const SystemSetting = mongoose.model<ISystemSetting>(
  'SystemSetting',
  systemSettingSchema
);
