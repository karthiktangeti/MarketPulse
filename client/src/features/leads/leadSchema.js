import { z } from 'zod';

export const LEAD_STATUSES = ['New', 'Contacted', 'Qualified', 'Proposal', 'Negotiation', 'Converted', 'Lost'];
const optionalNumber = z.string().refine((v) => !v || (Number.isFinite(Number(v)) && Number(v) >= 0), 'Enter a nonnegative estimated value.');
export const leadFormSchema = z.object({
  title: z.string().trim().min(1, 'Lead title is required.').max(200, 'Use 200 characters or fewer.'),
  status: z.enum(LEAD_STATUSES), estimatedValue: optionalNumber,
  nextFollowUpAt: z.string(),
});
export const blankLead = Object.freeze({ title: '', status: 'New', estimatedValue: '', nextFollowUpAt: '' });
export function leadPayload(values, { mode = 'create', dirtyFields = {}, companyId, contactId, assignedTo } = {}) {
  const result = {};
  const fields = mode === 'create' ? ['title', 'status', 'estimatedValue', 'nextFollowUpAt'] : ['title', 'status', 'estimatedValue', 'nextFollowUpAt'];
  for (const key of fields) {
    if (mode === 'edit' && !dirtyFields[key]) continue;
    if (key === 'title' || key === 'status') result[key] = values[key].trim?.() ?? values[key];
    else if (key === 'estimatedValue') result[key] = values[key] === '' ? (mode === 'edit' ? null : undefined) : Number(values[key]);
    else result[key] = values[key] ? new Date(values[key]).toISOString() : (mode === 'edit' ? null : undefined);
  }
  if (mode === 'create') { result.companyId = companyId; if (contactId) result.contactId = contactId; if (assignedTo) result.assignedTo = assignedTo; }
  else if (dirtyFields.contactId) result.contactId = contactId || null;
  return Object.fromEntries(Object.entries(result).filter(([, value]) => value !== undefined));
}
