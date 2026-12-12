import { apiClient } from '../../services/apiClient.js';

export const analyticsService = {
  async dashboard(days = 30) {
    const response = await apiClient.get('/analytics/dashboard', { params: { days } });
    const data = response?.data?.data;
    if (response?.data?.success !== true || !data || typeof data !== 'object') {
      throw { status: null, code: 'INVALID_API_RESPONSE', message: 'The server returned an unexpected response.' };
    }
    return data;
  },
};
