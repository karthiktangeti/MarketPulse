import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../../services/apiClient.js', () => ({ apiClient: api }));

import { usersService } from './usersService.js';

const safeUser = { id: 'u1', firstName: 'Taylor', lastName: 'Example', email: 't@example.test', role: 'Admin', isActive: true, passwordHash: 'must-not-copy', authTokenVersion: 88, mustChangePassword: true };

describe('users API service contracts', () => {
  beforeEach(() => vi.clearAllMocks());

  it('omits blank optional listing filters and retains pagination/search filters', async () => {
    api.get.mockResolvedValueOnce({ data: { success: true, data: { items: [safeUser], pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1 } } } });
    const result = await usersService.list({ page: 1, limit: 25, search: '', role: '', status: '' });
    expect(api.get).toHaveBeenCalledWith('/users', { params: { page: 1, limit: 25 } });
    expect(result.items[0]).toEqual({ id: 'u1', firstName: 'Taylor', lastName: 'Example', email: 't@example.test', role: 'Admin', isActive: true });
  });

  it('keeps role, profile, status, and password-reset operations on their separate endpoints', async () => {
    const response = { data: { success: true, data: { user: safeUser } } };
    api.post.mockResolvedValue(response);
    api.patch.mockResolvedValue(response);
    await usersService.create({ firstName: 'Taylor', temporaryPassword: 'local-only-password' });
    await usersService.update('u1', { firstName: 'Taylor' });
    await usersService.changeRole('u1', 'Sales Manager');
    await usersService.deactivate('u1');
    await usersService.reactivate('u1');
    api.post.mockResolvedValueOnce({ data: { success: true, data: { user: safeUser, passwordReset: true } } });
    await usersService.resetPassword('u1', 'temporary-password');

    expect(api.post).toHaveBeenCalledWith('/users', { firstName: 'Taylor', temporaryPassword: 'local-only-password' });
    expect(api.patch).toHaveBeenCalledWith('/users/u1', { firstName: 'Taylor' });
    expect(api.patch).toHaveBeenCalledWith('/users/u1/role', { role: 'Sales Manager' });
    expect(api.post).toHaveBeenCalledWith('/users/u1/deactivate');
    expect(api.post).toHaveBeenCalledWith('/users/u1/reactivate');
    expect(api.post).toHaveBeenCalledWith('/users/u1/password-reset', { temporaryPassword: 'temporary-password' });
  });
});
