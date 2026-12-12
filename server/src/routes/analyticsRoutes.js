import { Router } from 'express';
import Activity from '../models/Activity.js';
import Campaign from '../models/Campaign.js';
import CampaignAccount from '../models/CampaignAccount.js';
import Company from '../models/Company.js';
import Contact from '../models/Contact.js';
import Lead from '../models/Lead.js';
import Task from '../models/Task.js';
import { authorizeRoles } from '../middleware/authorizeRoles.js';
import { createAnalyticsController } from '../controllers/analyticsController.js';
import { createAnalyticsService } from '../services/analyticsService.js';
import { validateDashboardQuery } from '../validation/analyticsSchemas.js';
import { ROLES } from '../utils/roles.js';

export function createAnalyticsRouter({ authenticate, CompanyModel = Company, ContactModel = Contact, LeadModel = Lead, ActivityModel = Activity, CampaignModel = Campaign, CampaignAccountModel = CampaignAccount, TaskModel = Task, clock } = {}) {
  if (typeof authenticate !== 'function') throw new Error('Analytics routes require authentication middleware');
  const router = Router();
  const controller = createAnalyticsController({ analyticsService: createAnalyticsService({ CompanyModel, ContactModel, LeadModel, ActivityModel, CampaignModel, CampaignAccountModel, TaskModel, clock }) });
  router.get('/dashboard', authenticate, authorizeRoles(...Object.values(ROLES)), validateDashboardQuery, controller.dashboard);
  return router;
}
