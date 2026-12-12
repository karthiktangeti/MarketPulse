import { Router } from 'express';
import Company from '../models/Company.js';
import Contact from '../models/Contact.js';
import { authorizeRoles } from '../middleware/authorizeRoles.js';
import { createContactController } from '../controllers/contactController.js';
import { createContactService } from '../services/contactService.js';
import {
  contactIdParamsSchema,
  createContactSchema,
  listContactsQuerySchema,
  updateContactSchema,
  validateContactInput,
} from '../validation/contactSchemas.js';
import { ROLES } from '../utils/roles.js';

const ALL_ROLES = [ROLES.ADMIN, ROLES.SALES_MANAGER, ROLES.SALES_REPRESENTATIVE, ROLES.MARKETING_MANAGER];
const EDIT_ROLES = [ROLES.ADMIN, ROLES.SALES_MANAGER, ROLES.SALES_REPRESENTATIVE];

export function createContactRouter({
  authenticate,
  ContactModel = Contact,
  CompanyModel = Company,
  startSession,
} = {}) {
  if (typeof authenticate !== 'function') throw new Error('Contact routes require authentication middleware');
  const router = Router();
  const controller = createContactController({
    contactService: createContactService({ ContactModel, CompanyModel, startSession }),
  });

  router.get(
    '/',
    authenticate,
    authorizeRoles(...ALL_ROLES),
    validateContactInput(listContactsQuerySchema, 'query'),
    controller.list,
  );
  router.post(
    '/',
    authenticate,
    authorizeRoles(...EDIT_ROLES),
    validateContactInput(createContactSchema, 'body'),
    controller.create,
  );
  router.get(
    '/:contactId',
    authenticate,
    authorizeRoles(...ALL_ROLES),
    validateContactInput(contactIdParamsSchema, 'params'),
    controller.getById,
  );
  router.patch(
    '/:contactId',
    authenticate,
    authorizeRoles(...EDIT_ROLES),
    validateContactInput(contactIdParamsSchema, 'params'),
    validateContactInput(updateContactSchema, 'body'),
    controller.update,
  );

  return router;
}
