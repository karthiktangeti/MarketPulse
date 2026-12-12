import { createActivityService } from '../services/activityService.js';

export function createActivityController({ activityService = createActivityService() } = {}) {
  return {
    async list(req, res) {
      const result = await activityService.list(req.auth, req.validated.query);
      return res.status(200).json({ success: true, data: result });
    },
    async getById(req, res) {
      const activity = await activityService.getById(req.auth, req.validated.params.activityId);
      return res.status(200).json({ success: true, data: { activity } });
    },
  };
}
