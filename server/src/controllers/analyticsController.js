import { createAnalyticsService } from '../services/analyticsService.js';

export function createAnalyticsController({ analyticsService = createAnalyticsService() } = {}) {
  return {
    async dashboard(req, res) {
      const result = await analyticsService.dashboard(req.auth, req.validated.query);
      return res.status(200).json({ success: true, data: result });
    },
  };
}
