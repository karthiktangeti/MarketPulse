import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../../services/apiClient.js';
import { leadService } from './leadService.js';

afterEach(() => vi.restoreAllMocks());
const lead = { id: 'l1', title: 'L', companyId: 'co1', contactId: 'ct1', assignedTo: { id: 'u1', firstName: 'Ada', lastName: 'Lee', email: 'private' }, status: 'New', notes: [{ text: 'note', author: { id: 'u1', firstName: 'Ada', lastName: 'Lee', email: 'private' }, createdAt: 'date' }], createdBy: 'private', secret: true };
describe('Lead API contract mapping', () => {
  it('uses server list parameters and allowlists Lead and nested person fields', async () => {
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { success: true, data: { items: [lead], pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1 } } } });
    const result = await leadService.list({ page: 1, status: 'New', search: 'L' });
    expect(get).toHaveBeenCalledWith('/leads', { params: { page: 1, status: 'New', search: 'L' } });
    expect(result.items[0].assignedTo).toEqual({ id: 'u1', firstName: 'Ada', lastName: 'Lee' }); expect(result.items[0]).not.toHaveProperty('createdBy'); expect(result.items[0].notes[0].author).not.toHaveProperty('email');
  });
  it('calls the approved assignment and append-only note endpoints', async () => {
    const patch = vi.spyOn(apiClient, 'patch').mockResolvedValue({ data: { success: true, data: { lead } } });
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: { success: true, data: { note: lead.notes[0] } } });
    await leadService.assign('l1', 'u2'); await leadService.appendNote('l1', 'append');
    expect(patch).toHaveBeenCalledWith('/leads/l1/assignment', { assignedTo: 'u2' }); expect(post).toHaveBeenCalledWith('/leads/l1/notes', { text: 'append' });
  });
});
