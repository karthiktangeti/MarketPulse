import { Router } from 'express';
import User from '../models/User.js';
import { authorizeRoles } from '../middleware/authorizeRoles.js';
import { createUserController } from '../controllers/userController.js';
import { createUserService } from '../services/userService.js';
import {
  createManagedUserSchema,
  eligibleSalesRepresentativesQuerySchema,
  managedUserPasswordResetSchema,
  managedUsersQuerySchema,
  updateManagedUserRoleSchema,
  updateManagedUserSchema,
  userIdParamsSchema,
  validateUserInput,
} from '../validation/userSchemas.js';
import { ROLES } from '../utils/roles.js';
import { hashPassword } from '../utils/password.js';

const MANAGER_ROLES = [ROLES.ADMIN, ROLES.SALES_MANAGER];

export function createUserRouter({ authenticate, config, UserModel = User, startSession, passwordHasher, passwordVerifier, logoutSession = async () => {} } = {}) {
  if (typeof authenticate !== 'function') throw new Error('User routes require authentication middleware');
  const router = Router();
  const controller = createUserController({ logoutSession, userService: createUserService({
    UserModel,
    startSession,
    passwordHasher: passwordHasher || ((password) => hashPassword(password, config?.bcryptSaltRounds ?? 12)),
    passwordVerifier,
  }) });

  const adminOnly = [authenticate, authorizeRoles(ROLES.ADMIN)];

  router.get('/', ...adminOnly, validateUserInput(managedUsersQuerySchema, 'query'), controller.listUsers);
  router.post('/', ...adminOnly, validateUserInput(createManagedUserSchema, 'body'), controller.createUser);

  router.get(
    '/eligible-sales-representatives',
    authenticate,
    authorizeRoles(...MANAGER_ROLES),
    validateUserInput(eligibleSalesRepresentativesQuerySchema, 'query'),
    controller.listEligibleSalesRepresentatives,
  );

  router.get('/:userId', ...adminOnly, validateUserInput(userIdParamsSchema, 'params'), controller.getUser);
  router.patch('/:userId', ...adminOnly, validateUserInput(userIdParamsSchema, 'params'), validateUserInput(updateManagedUserSchema, 'body'), controller.updateUser);
  router.patch('/:userId/role', ...adminOnly, validateUserInput(userIdParamsSchema, 'params'), validateUserInput(updateManagedUserRoleSchema, 'body'), controller.changeRole);
  router.post('/:userId/deactivate', ...adminOnly, validateUserInput(userIdParamsSchema, 'params'), controller.deactivateUser);
  router.post('/:userId/reactivate', ...adminOnly, validateUserInput(userIdParamsSchema, 'params'), controller.reactivateUser);
  router.post('/:userId/password-reset', ...adminOnly, validateUserInput(userIdParamsSchema, 'params'), validateUserInput(managedUserPasswordResetSchema, 'body'), controller.resetPassword);

  return router;
}
