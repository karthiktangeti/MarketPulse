import mongoose from 'mongoose';

const { Schema } = mongoose;
const userSchema = new Schema({
  firstName: { type: String, required: true, trim: true },
  lastName: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  role: {
    type: String,
    required: true,
    enum: ['Admin', 'Sales Manager', 'Sales Representative', 'Marketing Manager'],
  },
  isActive: { type: Boolean, default: true },
  authTokenVersion: { type: Number, default: 0, min: 0, select: false },
  mustChangePassword: { type: Boolean, default: false, select: false },
  // Shared write-conflict field used to serialize changes to the active Admin set.
  adminManagementVersion: { type: Number, default: 0, min: 0, select: false },
  lastLogin: { type: Date },
}, {
  timestamps: true,
  collection: 'users',
  toJSON: { transform: (_doc, ret) => { delete ret.passwordHash; delete ret.authTokenVersion; delete ret.mustChangePassword; delete ret.adminManagementVersion; return ret; } },
  toObject: { transform: (_doc, ret) => { delete ret.passwordHash; delete ret.authTokenVersion; delete ret.mustChangePassword; delete ret.adminManagementVersion; return ret; } },
});
userSchema.index({ role: 1, isActive: 1 });

export default mongoose.models.User || mongoose.model('User', userSchema, 'users');
