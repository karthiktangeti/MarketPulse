import mongoose from 'mongoose';

const { Schema } = mongoose;
const campaignAccountSchema = new Schema({
  campaignId: { type: Schema.Types.ObjectId, ref: 'Campaign', required: true },
  companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
  addedAt: { type: Date, default: Date.now, required: true },
  status: { type: String, enum: ['Pending', 'Engaged', 'Converted', 'Excluded'] },
}, { timestamps: true, collection: 'campaignaccounts' });
campaignAccountSchema.index(
  { campaignId: 1, companyId: 1 },
  { unique: true, name: 'campaign_account_pair_unique' },
);
campaignAccountSchema.index({ companyId: 1 });

export default mongoose.models.CampaignAccount || mongoose.model('CampaignAccount', campaignAccountSchema, 'campaignaccounts');
