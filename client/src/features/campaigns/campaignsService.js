import { apiClient } from '../../services/apiClient.js';

function dataOf(response) {
  const envelope = response?.data;
  if (envelope?.success !== true || !envelope.data || typeof envelope.data !== 'object') {
    throw { status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' };
  }
  return envelope.data;
}

export const campaignsService = {
  async list(params) {
    const data = dataOf(await apiClient.get('/campaigns', { params }));
    if (!Array.isArray(data.items) || !data.pagination) throw { status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' };
    return data;
  },
  async get(id) { return dataOf(await apiClient.get(`/campaigns/${encodeURIComponent(id)}`)).campaign; },
  async create(payload) { return dataOf(await apiClient.post('/campaigns', payload)).campaign; },
  async update(id, payload) { return dataOf(await apiClient.patch(`/campaigns/${encodeURIComponent(id)}`, payload)).campaign; },
  async archive(id) { return dataOf(await apiClient.post(`/campaigns/${encodeURIComponent(id)}/archive`)).campaign; },
  async listCompanies(id, params) {
    const data = dataOf(await apiClient.get(`/campaigns/${encodeURIComponent(id)}/companies`, { params }));
    if (!Array.isArray(data.items) || !data.pagination) throw { status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' };
    return data;
  },
  async addCompany(id, companyId) { return dataOf(await apiClient.post(`/campaigns/${encodeURIComponent(id)}/companies`, { companyId })).company; },
  async removeCompany(id, companyId) { return dataOf(await apiClient.delete(`/campaigns/${encodeURIComponent(id)}/companies/${encodeURIComponent(companyId)}`)); },
};
