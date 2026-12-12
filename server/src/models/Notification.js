import mongoose from 'mongoose';

const { Schema } = mongoose;
const notificationSchema = new Schema({
  recipientId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, required: true, trim: true },
  title: { type: String, required: true, trim: true },
  message: { type: String, required: true, trim: true },
  relatedEntityType: { type: String, trim: true },
  relatedEntityId: { type: Schema.Types.ObjectId },
  isRead: { type: Boolean, default: false },
  readAt: { type: Date },
}, { timestamps: true, collection: 'notifications' });
notificationSchema.index({ recipientId: 1, isRead: 1, createdAt: -1 });

export default mongoose.models.Notification || mongoose.model('Notification', notificationSchema, 'notifications');
