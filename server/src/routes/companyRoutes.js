import { Router } from 'express';
import Company from '../models/Company.js';
import User from '../models/User.js';
import { authorizeRoles } from '../middleware/authorizeRoles.js';
import {
  archiveCompanySchema,
  assignCompanySchema,
  companyIdParamsSchema,
  createCompanySchema,
  listCompaniesQuerySchema,
  updateCompanySchema,
  validateCompanyInput,
} from '../validation/companySchemas.js';
import { createCompanyController } from '../controllers/companyController.js';
import { createCompanyService } from '../services/companyService.js';
import { ROLES } from '../utils/roles.js';

const ALL_ROLES = [ROLES.ADMIN, ROLES.SALES_MANAGER, ROLES.SALES_REPRESENTATIVE, ROLES.MARKETING_MANAGER];
const EDIT_ROLES = [ROLES.ADMIN, ROLES.SALES_MANAGER, ROLES.SALES_REPRESENTATIVE];
const MANAGER_ROLES = [ROLES.ADMIN, ROLES.SALES_MANAGER];

export function createCompanyRouter({ authenticate, CompanyModel = Company, UserModel = User } = {}) {
  if (typeof authenticate !== 'function') throw new Error('Company routes require authentication middleware');
  const router = Router();
  const injectedController = createCompanyController({
    companyService: createCompanyService({ CompanyModel, UserModel }),
  });

  router.get('/', authenticate, authorizeRoles(...ALL_ROLES), validateCompanyInput(listCompaniesQuerySchema, 'query'), injectedController.list);
  router.post('/', authenticate, authorizeRoles(...EDIT_ROLES), validateCompanyInput(createCompanySchema, 'body'), injectedController.create);
  router.get('/:companyId', authenticate, authorizeRoles(...ALL_ROLES), validateCompanyInput(companyIdParamsSchema, 'params'), injectedController.getById);
  router.patch('/:companyId/assignment', authenticate, authorizeRoles(...MANAGER_ROLES), validateCompanyInput(companyIdParamsSchema, 'params'), validateCompanyInput(assignCompanySchema, 'body'), injectedController.assign);
  router.patch('/:companyId', authenticate, authorizeRoles(...EDIT_ROLES), validateCompanyInput(companyIdParamsSchema, 'params'), validateCompanyInput(updateCompanySchema, 'body'), injectedController.update);
  router.post('/:companyId/archive', authenticate, authorizeRoles(...MANAGER_ROLES), validateCompanyInput(companyIdParamsSchema, 'params'), validateCompanyInput(archiveCompanySchema, 'body'), injectedController.archive);
  return router;
}
