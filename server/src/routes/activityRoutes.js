import { Router } from 'express';
import Activity from '../models/Activity.js';
import Company from '../models/Company.js';
import { authorizeRoles } from '../middleware/authorizeRoles.js';
import { createActivityController } from '../controllers/activityController.js';
import { createActivityService } from '../services/activityService.js';
import { activityIdParamsSchema, listActivitiesQuerySchema, validateActivityInput } from '../validation/activitySchemas.js';
import { ROLES } from '../utils/roles.js';

const READ_ROLES = Object.values(ROLES);

export function createActivityRouter({ authenticate, ActivityModel = Activity, CompanyModel = Company } = {}) {
  if (typeof authenticate !== 'function') throw new Error('Activity routes require authentication middleware');
  const router = Router();
  const controller = createActivityController({
    activityService: createActivityService({ ActivityModel, CompanyModel }),
  });

  router.get('/', authenticate, authorizeRoles(...READ_ROLES), validateActivityInput(listActivitiesQuerySchema, 'query'), controller.list);
  router.get('/:activityId', authenticate, authorizeRoles(...READ_ROLES), validateActivityInput(activityIdParamsSchema, 'params'), controller.getById);
  return router;
}
