import { Router } from 'express';
import Company from '../models/Company.js';
import Contact from '../models/Contact.js';
import Lead from '../models/Lead.js';
import User from '../models/User.js';
import { createLeadController } from '../controllers/leadController.js';
import { authorizeRoles } from '../middleware/authorizeRoles.js';
import { createLeadService } from '../services/leadService.js';
import {
  appendLeadNoteSchema,
  assignLeadSchema,
  createLeadSchema,
  leadIdParamsSchema,
  listLeadsQuerySchema,
  updateLeadSchema,
  validateLeadInput,
} from '../validation/leadSchemas.js';
import { ROLES } from '../utils/roles.js';

const READ_WRITE_ROLES = [ROLES.ADMIN, ROLES.SALES_MANAGER, ROLES.SALES_REPRESENTATIVE];
const MANAGER_ROLES = [ROLES.ADMIN, ROLES.SALES_MANAGER];

export function createLeadRouter({
  authenticate,
  LeadModel = Lead,
  CompanyModel = Company,
  ContactModel = Contact,
  UserModel = User,
  startSession,
} = {}) {
  if (typeof authenticate !== 'function') throw new Error('Lead routes require authentication middleware');
  const router = Router();
  const controller = createLeadController({
    leadService: createLeadService({ LeadModel, CompanyModel, ContactModel, UserModel, startSession }),
  });

  router.get('/', authenticate, authorizeRoles(...READ_WRITE_ROLES), validateLeadInput(listLeadsQuerySchema, 'query'), controller.list);
  router.post('/', authenticate, authorizeRoles(...READ_WRITE_ROLES), validateLeadInput(createLeadSchema, 'body'), controller.create);
  router.get('/:leadId', authenticate, authorizeRoles(...READ_WRITE_ROLES), validateLeadInput(leadIdParamsSchema, 'params'), controller.getById);
  router.patch('/:leadId/assignment', authenticate, authorizeRoles(...MANAGER_ROLES), validateLeadInput(leadIdParamsSchema, 'params'), validateLeadInput(assignLeadSchema, 'body'), controller.assign);
  router.post('/:leadId/notes', authenticate, authorizeRoles(...READ_WRITE_ROLES), validateLeadInput(leadIdParamsSchema, 'params'), validateLeadInput(appendLeadNoteSchema, 'body'), controller.appendNote);
  router.patch('/:leadId', authenticate, authorizeRoles(...READ_WRITE_ROLES), validateLeadInput(leadIdParamsSchema, 'params'), validateLeadInput(updateLeadSchema, 'body'), controller.update);
  return router;
}
