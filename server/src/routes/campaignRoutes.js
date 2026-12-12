import { Router } from 'express';
import Campaign from '../models/Campaign.js';
import CampaignAccount from '../models/CampaignAccount.js';
import Company from '../models/Company.js';
import { authorizeRoles } from '../middleware/authorizeRoles.js';
import { createCampaignController } from '../controllers/campaignController.js';
import { createCampaignService } from '../services/campaignService.js';
import {
  archiveCampaignSchema,
  campaignCompanyBodySchema,
  campaignCompanyParamsSchema,
  campaignCompaniesQuerySchema,
  campaignIdParamsSchema,
  createCampaignSchema,
  listCampaignsQuerySchema,
  updateCampaignSchema,
  validateCampaignInput,
} from '../validation/campaignSchemas.js';
import { ROLES } from '../utils/roles.js';

const READ_ROLES = Object.values(ROLES);
const WRITE_ROLES = [ROLES.ADMIN, ROLES.MARKETING_MANAGER];

export function createCampaignRouter({ authenticate, CampaignModel = Campaign, CampaignAccountModel = CampaignAccount, CompanyModel = Company, startSession } = {}) {
  if (typeof authenticate !== 'function') throw new Error('Campaign routes require authentication middleware');
  const router = Router();
  const controller = createCampaignController({ campaignService: createCampaignService({ CampaignModel, CampaignAccountModel, CompanyModel, startSession }) });

  router.get('/', authenticate, authorizeRoles(...READ_ROLES), validateCampaignInput(listCampaignsQuerySchema, 'query'), controller.list);
  router.post('/', authenticate, authorizeRoles(...WRITE_ROLES), validateCampaignInput(createCampaignSchema, 'body'), controller.create);
  router.get('/:campaignId/companies', authenticate, authorizeRoles(...READ_ROLES), validateCampaignInput(campaignIdParamsSchema, 'params'), validateCampaignInput(campaignCompaniesQuerySchema, 'query'), controller.listCompanies);
  router.post('/:campaignId/companies', authenticate, authorizeRoles(...WRITE_ROLES), validateCampaignInput(campaignIdParamsSchema, 'params'), validateCampaignInput(campaignCompanyBodySchema, 'body'), controller.addCompany);
  router.delete('/:campaignId/companies/:companyId', authenticate, authorizeRoles(...WRITE_ROLES), validateCampaignInput(campaignCompanyParamsSchema, 'params'), controller.removeCompany);
  router.post('/:campaignId/archive', authenticate, authorizeRoles(...WRITE_ROLES), validateCampaignInput(campaignIdParamsSchema, 'params'), validateCampaignInput(archiveCampaignSchema, 'body'), controller.archive);
  router.get('/:campaignId', authenticate, authorizeRoles(...READ_ROLES), validateCampaignInput(campaignIdParamsSchema, 'params'), controller.getById);
  router.patch('/:campaignId', authenticate, authorizeRoles(...WRITE_ROLES), validateCampaignInput(campaignIdParamsSchema, 'params'), validateCampaignInput(updateCampaignSchema, 'body'), controller.update);
  return router;
}
