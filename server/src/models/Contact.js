import mongoose from 'mongoose';

const { Schema } = mongoose;
const contactSchema = new Schema({
  firstName: { type: String, required: true, trim: true },
  lastName: { type: String, required: true, trim: true },
  email: { type: String, trim: true, lowercase: true },
  phone: { type: String, trim: true },
  designation: { type: String, trim: true },
  companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true, collection: 'contacts' });
contactSchema.index({ companyId: 1 });
contactSchema.index({ email: 1 });

export default mongoose.models.Contact || mongoose.model('Contact', contactSchema, 'contacts');
