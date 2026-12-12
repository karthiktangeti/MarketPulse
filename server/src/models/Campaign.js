import mongoose from 'mongoose';

const { Schema } = mongoose;
const locationCriteriaSchema = new Schema({
  city: { type: String, trim: true },
  state: { type: String, trim: true },
  country: { type: String, trim: true },
}, { _id: false });
const targetCriteriaSchema = new Schema({
  industry: { type: String, trim: true },
  location: { type: locationCriteriaSchema, default: undefined },
  minimumIntentScore: { type: Number, min: 0, max: 100 },
  companySize: { type: String, enum: ['Small', 'Medium', 'Large', 'Enterprise'] },
}, { _id: false });

const campaignSchema = new Schema({
  name: { type: String, required: true, trim: true },
  description: { type: String, trim: true },
  targetCriteria: { type: targetCriteriaSchema, default: undefined },
  startDate: { type: Date },
  endDate: { type: Date },
  status: { type: String, required: true, enum: ['Draft', 'Active', 'Completed'] },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  isArchived: { type: Boolean, default: false },
}, { timestamps: true, collection: 'campaigns' });
campaignSchema.pre('validate', function validateDateRange() {
  if (this.startDate && this.endDate && this.endDate < this.startDate) {
    this.invalidate('endDate', 'endDate must be on or after startDate');
  }
});
campaignSchema.index({ status: 1, startDate: 1, endDate: 1 });
campaignSchema.index({ isArchived: 1, status: 1 });

export default mongoose.models.Campaign || mongoose.model('Campaign', campaignSchema, 'campaigns');
