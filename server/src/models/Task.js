import mongoose from 'mongoose';
import { getEffectiveTaskStatus } from '../utils/taskStatus.js';

const { Schema } = mongoose;
const taskSchema = new Schema({
  title: { type: String, required: true, trim: true },
  description: { type: String, trim: true },
  assignedTo: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  companyId: { type: Schema.Types.ObjectId, ref: 'Company' },
  leadId: { type: Schema.Types.ObjectId, ref: 'Lead' },
  dueDate: { type: Date, required: true },
  status: { type: String, required: true, enum: ['Pending', 'In Progress', 'Completed'] },
  priority: { type: String, required: true, enum: ['Low', 'Medium', 'High'] },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  completedAt: { type: Date },
}, { timestamps: true, collection: 'tasks' });
taskSchema.pre('validate', function requireTaskAssociation() {
  if (!this.companyId && !this.leadId) {
    this.invalidate('companyId', 'a task must reference a company, a lead, or both');
  }
});
taskSchema.virtual('effectiveStatus').get(function effectiveStatus() {
  return getEffectiveTaskStatus(this);
});
taskSchema.index({ assignedTo: 1, status: 1, dueDate: 1 });
taskSchema.index({ companyId: 1, status: 1, dueDate: 1 });
taskSchema.index({ leadId: 1 });

export default mongoose.models.Task || mongoose.model('Task', taskSchema, 'tasks');
