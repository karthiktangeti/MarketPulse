import mongoose from 'mongoose';

const { Schema } = mongoose;
const activitySchema = new Schema({
  eventId: { type: String, required: true, trim: true },
  companyId: { type: Schema.Types.ObjectId, ref: 'Company' },
  visitorId: { type: String, trim: true },
  sessionId: { type: String, trim: true },
  eventType: {
    type: String,
    required: true,
    enum: [
      'homepage_visit',
      'product_page_visit',
      'pricing_page_visit',
      'brochure_download',
      'contact_form_submission',
      'repeated_visit',
    ],
  },
  page: { type: String, trim: true },
  metadata: { type: Schema.Types.Mixed },
  occurredAt: { type: Date, required: true },
}, { timestamps: true, collection: 'activities' });
activitySchema.pre('validate', function requireActivityIdentity() {
  if (!this.companyId && !this.visitorId) {
    this.invalidate('companyId', 'an activity requires companyId or visitorId');
  }
});
activitySchema.index({ eventId: 1 }, { unique: true, name: 'activity_event_id_unique' });
activitySchema.index({ companyId: 1, occurredAt: -1 });
activitySchema.index({ visitorId: 1, occurredAt: -1 });
activitySchema.index({ sessionId: 1, occurredAt: -1 });

export default mongoose.models.Activity || mongoose.model('Activity', activitySchema, 'activities');
