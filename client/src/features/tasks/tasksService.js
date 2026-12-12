import { apiClient } from '../../services/apiClient.js';
function dataOf(response) {
  const data = response?.data?.data;
  if (response?.data?.success !== true || !data || typeof data !== 'object') throw { status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' };
  return data;
}
export const tasksService = {
  async list(params = {}) { const data = dataOf(await apiClient.get('/tasks', { params })); if (!Array.isArray(data.items) || !data.pagination) throw { status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' }; return data; },
  async get(id) { const data = dataOf(await apiClient.get(`/tasks/${encodeURIComponent(id)}`)); return data.task; },
  async create(payload) { const data = dataOf(await apiClient.post('/tasks', payload)); return data.task; },
  async update(id, payload) { const data = dataOf(await apiClient.patch(`/tasks/${encodeURIComponent(id)}`, payload)); return data.task; },
  async complete(id) { const data = dataOf(await apiClient.post(`/tasks/${encodeURIComponent(id)}/complete`)); return data.task; },
};
