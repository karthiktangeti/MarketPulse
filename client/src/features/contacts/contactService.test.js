import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../../services/apiClient.js';
import { contactService } from './contactService.js';

afterEach(() => vi.restoreAllMocks());
const contact = { id: 'c1', firstName: 'A', lastName: 'B', email: 'a@example.com', phone: '555', designation: 'VP', companyId: 'co1', createdBy: 'secret', createdAt: 'date', passwordHash: 'nope' };
describe('Contact API mapping', () => {
  it('keeps the Marketing Manager DTO restricted even if extra response fields arrive', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { success: true, data: { items: [contact], pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1 } } } });
    const result = await contactService.list({ page: 1, limit: 25 }, 'Marketing Manager');
    expect(result.items[0]).toEqual({ id: 'c1', firstName: 'A', lastName: 'B', email: 'a@example.com', designation: 'VP', companyId: 'co1' });
    expect(result.items[0]).not.toHaveProperty('phone');
    expect(result.items[0]).not.toHaveProperty('createdBy');
    expect(result.items[0]).not.toHaveProperty('passwordHash');
  });
  it('uses server pagination/search/sort parameters and maps only approved fields', async () => {
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { success: true, data: { items: [contact], pagination: { page: 2, limit: 25, totalItems: 30, totalPages: 2 } } } });
    const result = await contactService.list({ page: 2, limit: 25, search: 'Ana', sortBy: 'lastName', sortOrder: 'asc' }, 'Sales Representative');
    expect(get).toHaveBeenCalledWith('/contacts', { params: { page: 2, limit: 25, search: 'Ana', sortBy: 'lastName', sortOrder: 'asc' } });
    expect(result.items[0]).toMatchObject({ id: 'c1', phone: '555', companyId: 'co1' });
    expect(result.items[0]).not.toHaveProperty('createdBy');
  });
});
