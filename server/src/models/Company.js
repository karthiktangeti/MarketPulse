import mongoose from 'mongoose';

const { Schema } = mongoose;
const locationSchema = new Schema({
  city: { type: String, trim: true },
  state: { type: String, trim: true },
  country: { type: String, trim: true },
}, { _id: false });

const companySchema = new Schema({
  name: { type: String, required: true, trim: true },
  website: { type: String, trim: true },
  industry: { type: String, trim: true },
  location: { type: locationSchema, default: undefined },
  employeeCount: { type: Number, min: 0, validate: Number.isInteger },
  annualRevenue: { type: Number, min: 0 },
  companySize: { type: String, enum: ['Small', 'Medium', 'Large', 'Enterprise'] },
  status: { type: String, enum: ['Prospect', 'Customer', 'Inactive'], default: 'Prospect' },
  intentScore: { type: Number, min: 0, max: 100, default: 0 },
  intentClassification: { type: String, required: true, enum: ['Low', 'Medium', 'High'], default: 'Low' },
  assignedTo: { type: Schema.Types.ObjectId, ref: 'User' },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  isArchived: { type: Boolean, default: false },
}, { timestamps: true, collection: 'companies' });

companySchema.pre('validate', function validateIntentBand() {
  const expected = this.intentScore <= 39 ? 'Low' : this.intentScore <= 69 ? 'Medium' : 'High';
  if (this.intentClassification !== expected) {
    this.invalidate('intentClassification', `must be ${expected} for intentScore ${this.intentScore}`);
  }
});
companySchema.index({ assignedTo: 1, isArchived: 1 });
companySchema.index({ industry: 1, status: 1 });
companySchema.index({ intentScore: -1 });

export default mongoose.models.Company || mongoose.model('Company', companySchema, 'companies');
