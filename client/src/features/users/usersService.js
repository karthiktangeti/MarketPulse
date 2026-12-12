import { apiClient } from '../../services/apiClient.js';

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export class UsersResponseError extends Error {
  constructor() {
    super('The server returned an unexpected user response.');
    this.name = 'UsersResponseError';
    this.code = 'INVALID_API_RESPONSE';
    this.status = null;
  }
}

function responseData(response) {
  const envelope = response?.data;
  if (!isRecord(envelope) || envelope.success !== true || !isRecord(envelope.data)) throw new UsersResponseError();
  return envelope.data;
}

function userDto(value) {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.firstName !== 'string'
    || typeof value.lastName !== 'string' || typeof value.email !== 'string'
    || typeof value.role !== 'string' || typeof value.isActive !== 'boolean') throw new UsersResponseError();
  return {
    id: value.id,
    firstName: value.firstName,
    lastName: value.lastName,
    email: value.email,
    role: value.role,
    isActive: value.isActive,
    ...(value.lastLogin ? { lastLogin: value.lastLogin } : {}),
    ...(value.createdAt ? { createdAt: value.createdAt } : {}),
    ...(value.updatedAt ? { updatedAt: value.updatedAt } : {}),
  };
}

export const usersService = {
  async list(params) {
    const query = Object.fromEntries(Object.entries(params || {}).filter(([, value]) => value !== '' && value !== null && value !== undefined));
    const data = responseData(await apiClient.get('/users', { params: query }));
    if (!Array.isArray(data.items) || !isRecord(data.pagination)) throw new UsersResponseError();
    return { items: data.items.map(userDto), pagination: data.pagination };
  },
  async get(id) {
    const data = responseData(await apiClient.get(`/users/${encodeURIComponent(id)}`));
    return userDto(data.user);
  },
  async create(payload) {
    const data = responseData(await apiClient.post('/users', payload));
    return userDto(data.user);
  },
  async update(id, payload) {
    const data = responseData(await apiClient.patch(`/users/${encodeURIComponent(id)}`, payload));
    return userDto(data.user);
  },
  async changeRole(id, role) {
    const data = responseData(await apiClient.patch(`/users/${encodeURIComponent(id)}/role`, { role }));
    return userDto(data.user);
  },
  async deactivate(id) {
    const data = responseData(await apiClient.post(`/users/${encodeURIComponent(id)}/deactivate`));
    return userDto(data.user);
  },
  async reactivate(id) {
    const data = responseData(await apiClient.post(`/users/${encodeURIComponent(id)}/reactivate`));
    return userDto(data.user);
  },
  async resetPassword(id, temporaryPassword) {
    const data = responseData(await apiClient.post(`/users/${encodeURIComponent(id)}/password-reset`, { temporaryPassword }));
    if (data.passwordReset !== true) throw new UsersResponseError();
    return { user: userDto(data.user), passwordReset: true };
  },
};
