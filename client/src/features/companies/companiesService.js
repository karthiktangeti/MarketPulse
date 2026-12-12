import { apiClient } from '../../services/apiClient.js';

function responseData(response) {
  const envelope = response?.data;
  if (!envelope || envelope.success !== true || !envelope.data || typeof envelope.data !== 'object') {
    throw { status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' };
  }
  return envelope.data;
}

export const companiesService = {
  async list(params) {
    const data = responseData(await apiClient.get('/companies', { params }));
    if (!Array.isArray(data.items) || !data.pagination) {
      throw { status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' };
    }
    return data;
  },
  async get(id) {
    const data = responseData(await apiClient.get(`/companies/${encodeURIComponent(id)}`));
    if (!data.company || typeof data.company !== 'object') throw { status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' };
    return data.company;
  },
  async create(payload) {
    const data = responseData(await apiClient.post('/companies', payload));
    if (!data.company || typeof data.company !== 'object') throw { status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' };
    return data.company;
  },
  async update(id, payload) {
    const data = responseData(await apiClient.patch(`/companies/${encodeURIComponent(id)}`, payload));
    if (!data.company || typeof data.company !== 'object') throw { status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' };
    return data.company;
  },
  async assign(id, assignedTo) {
    const data = responseData(await apiClient.patch(`/companies/${encodeURIComponent(id)}/assignment`, { assignedTo }));
    if (!data.company || typeof data.company !== 'object') throw { status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' };
    return data.company;
  },
  async archive(id) {
    const data = responseData(await apiClient.post(`/companies/${encodeURIComponent(id)}/archive`));
    if (!data.company || typeof data.company !== 'object') throw { status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' };
    return data.company;
  },
  async eligibleSalesRepresentatives(params) {
    const data = responseData(await apiClient.get('/users/eligible-sales-representatives', { params }));
    if (!Array.isArray(data.items) || !data.pagination) {
      throw { status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' };
    }
    return data;
  },
};
