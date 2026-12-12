import { describe, expect, it } from 'vitest';
import { blankLead, leadFormSchema, leadPayload, LEAD_STATUSES } from './leadSchema.js';

describe('Lead form contract', () => {
  it('validates required title, bounded title, status, and nonnegative value', () => {
    expect(leadFormSchema.safeParse({ ...blankLead, title: 'Opportunity' }).success).toBe(true);
    expect(leadFormSchema.safeParse({ ...blankLead, title: '' }).success).toBe(false);
    expect(leadFormSchema.safeParse({ ...blankLead, title: 'x'.repeat(201) }).success).toBe(false);
    expect(leadFormSchema.safeParse({ ...blankLead, title: 'X', estimatedValue: '-1' }).success).toBe(false);
    expect(LEAD_STATUSES).toEqual(['New', 'Contacted', 'Qualified', 'Proposal', 'Negotiation', 'Converted', 'Lost']);
  });
  it('keeps Company and assignment fields out of edit payloads and uses null to clear optional values', () => {
    const values = { title: 'New title', status: 'Qualified', estimatedValue: '', nextFollowUpAt: '' };
    expect(leadPayload(values, { mode: 'edit', dirtyFields: { estimatedValue: true, nextFollowUpAt: true } })).toEqual({ estimatedValue: null, nextFollowUpAt: null });
    expect(leadPayload({ ...values, title: 'Test' }, { companyId: 'co', contactId: 'ct', assignedTo: 'user' })).toMatchObject({ companyId: 'co', contactId: 'ct', assignedTo: 'user' });
    const patch = leadPayload(values, { mode: 'edit', dirtyFields: { title: true } });
    expect(patch).toEqual({ title: 'New title' }); expect(patch).not.toHaveProperty('companyId'); expect(patch).not.toHaveProperty('assignedTo');
  });
});
