import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../services/apiClient.js', () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
}));

import { apiClient } from '../../services/apiClient.js';
import { companiesService } from './companiesService.js';

const success = (data) => ({ data: { success: true, data } });

describe('companiesService', () => {
  beforeEach(() => vi.clearAllMocks());

  it('uses the configured API client for list filters and maps pagination', async () => {
    const result = { items: [{ id: 'one', name: 'Northstar' }], pagination: { page: 2, limit: 25, totalItems: 26, totalPages: 2 } };
    apiClient.get.mockResolvedValue(success(result));
    await expect(companiesService.list({ page: 2, search: 'north' })).resolves.toEqual(result);
    expect(apiClient.get).toHaveBeenCalledWith('/companies', { params: { page: 2, search: 'north' } });
  });

  it('uses detail, create, update, assignment, archive, and selector contracts', async () => {
    const company = { id: 'company-1', name: 'Northstar' };
    apiClient.get.mockResolvedValueOnce(success({ company })).mockResolvedValueOnce(success({ items: [], pagination: { page: 1, limit: 100, totalItems: 0, totalPages: 0 } }));
    apiClient.post.mockResolvedValueOnce(success({ company })).mockResolvedValueOnce(success({ company }));
    apiClient.patch.mockResolvedValueOnce(success({ company })).mockResolvedValueOnce(success({ company }));

    await expect(companiesService.get('company-1')).resolves.toEqual(company);
    await expect(companiesService.create({ name: 'Northstar' })).resolves.toEqual(company);
    await expect(companiesService.update('company-1', { name: 'Changed' })).resolves.toEqual(company);
    await expect(companiesService.assign('company-1', null)).resolves.toEqual(company);
    await expect(companiesService.archive('company-1')).resolves.toEqual(company);
    await expect(companiesService.eligibleSalesRepresentatives({ page: 1, limit: 100 })).resolves.toMatchObject({ items: [], pagination: { totalItems: 0 } });

    expect(apiClient.get).toHaveBeenNthCalledWith(1, '/companies/company-1');
    expect(apiClient.post).toHaveBeenNthCalledWith(1, '/companies', { name: 'Northstar' });
    expect(apiClient.patch).toHaveBeenNthCalledWith(1, '/companies/company-1', { name: 'Changed' });
    expect(apiClient.patch).toHaveBeenNthCalledWith(2, '/companies/company-1/assignment', { assignedTo: null });
    expect(apiClient.post).toHaveBeenNthCalledWith(2, '/companies/company-1/archive');
    expect(apiClient.get).toHaveBeenNthCalledWith(2, '/users/eligible-sales-representatives', { params: { page: 1, limit: 100 } });
  });

  it('rejects malformed envelopes with a safe message', async () => {
    apiClient.get.mockResolvedValue({ data: { success: false } });
    await expect(companiesService.list({})).rejects.toMatchObject({
      code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.',
    });
  });
});
