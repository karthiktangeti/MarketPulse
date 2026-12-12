import { apiClient } from '../../services/apiClient.js';
function dataOf(response) {
  const data = response?.data?.data;
  if (response?.data?.success !== true || !data || typeof data !== 'object') throw { status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' };
  return data;
}
export const notificationsService = {
  async list(params = {}) { const data = dataOf(await apiClient.get('/notifications', { params })); if (!Array.isArray(data.items) || !data.pagination) throw { status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' }; return data; },
  async unreadCount() { const data = dataOf(await apiClient.get('/notifications/unread-count')); return data.unreadCount; },
  async markRead(id) { const result = dataOf(await apiClient.patch(`/notifications/${encodeURIComponent(id)}/read`)).notification; if (typeof window !== 'undefined') window.dispatchEvent(new Event('marketpulse:notifications-updated')); return result; },
  async markAllRead() { const result = dataOf(await apiClient.post('/notifications/read-all')); if (typeof window !== 'undefined') window.dispatchEvent(new Event('marketpulse:notifications-updated')); return result; },
};
