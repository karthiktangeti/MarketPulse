import mongoose from 'mongoose';

const { Schema } = mongoose;
const MAX_EMBEDDED_NOTES = 100;
const noteSchema = new Schema({
  text: { type: String, required: true, trim: true },
  author: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  createdAt: { type: Date, default: Date.now, required: true },
}, { _id: false });

const leadSchema = new Schema({
  title: { type: String, required: true, trim: true },
  companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
  contactId: { type: Schema.Types.ObjectId, ref: 'Contact' },
  assignedTo: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  status: {
    type: String,
    required: true,
    enum: ['New', 'Contacted', 'Qualified', 'Proposal', 'Negotiation', 'Converted', 'Lost'],
  },
  estimatedValue: { type: Number, min: 0 },
  notes: {
    type: [noteSchema],
    default: [],
    validate: {
      validator: (notes) => notes.length <= MAX_EMBEDDED_NOTES,
      message: 'notes cannot exceed 100 embedded entries',
    },
  },
  nextFollowUpAt: { type: Date },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true, collection: 'leads' });
leadSchema.index({ assignedTo: 1, status: 1 });
leadSchema.index({ companyId: 1, status: 1 });
leadSchema.index({ contactId: 1 });
leadSchema.index({ nextFollowUpAt: 1 });

export default mongoose.models.Lead || mongoose.model('Lead', leadSchema, 'leads');
