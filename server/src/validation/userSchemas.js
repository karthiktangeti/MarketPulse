import { z } from 'zod';
import { AppError } from '../utils/appError.js';
import { ROLES } from '../utils/roles.js';
import { isValidPasswordInput } from '../utils/password.js';

const positiveIntegerParam = z.string().regex(/^[1-9]\d*$/).transform(Number)
  .refine(Number.isSafeInteger, 'Must be a safe integer');

export const eligibleSalesRepresentativesQuerySchema = z.object({
  page: positiveIntegerParam.optional().default(1),
  limit: positiveIntegerParam.optional().default(25)
    .refine((value) => value <= 100, 'Maximum page size is 100'),
}).strict().superRefine(({ page, limit }, ctx) => {
  if (!Number.isSafeInteger((page - 1) * limit)) {
    ctx.addIssue({ code: 'custom', path: ['page'], message: 'Pagination offset is out of range' });
  }
});

const userRole = z.enum(Object.values(ROLES));
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid user ID');
const validEmail = z.string().trim().min(3).max(254)
  .email('Enter a valid email address')
  .transform((value) => value.toLowerCase());
const userName = z.string().trim().min(1).max(100);
const strongPassword = z.string().min(12).refine(isValidPasswordInput, 'Password must be no longer than 72 UTF-8 bytes');

export const managedUsersQuerySchema = z.object({
  page: positiveIntegerParam.optional().default(1),
  limit: positiveIntegerParam.optional().default(25).refine((value) => value <= 100, 'Maximum page size is 100'),
  search: z.string().trim().max(100).optional(),
  role: userRole.optional(),
  status: z.enum(['active', 'inactive']).optional(),
}).strict().superRefine(({ page, limit }, ctx) => {
  if (!Number.isSafeInteger((page - 1) * limit)) {
    ctx.addIssue({ code: 'custom', path: ['page'], message: 'Pagination offset is out of range' });
  }
});

export const userIdParamsSchema = z.object({ userId: objectId }).strict();

export const createManagedUserSchema = z.object({
  firstName: userName,
  lastName: userName,
  email: validEmail,
  role: userRole,
  temporaryPassword: strongPassword,
}).strict();

export const updateManagedUserSchema = z.object({
  firstName: userName.optional(),
  lastName: userName.optional(),
  email: validEmail.optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'At least one editable field is required');

export const updateManagedUserRoleSchema = z.object({ role: userRole }).strict();

export const managedUserPasswordResetSchema = z.object({ temporaryPassword: strongPassword }).strict();

export const changeOwnPasswordSchema = z.object({
  currentPassword: z.string().min(1).refine(isValidPasswordInput, 'Invalid current password'),
  newPassword: strongPassword,
}).strict().refine((value) => value.currentPassword !== value.newPassword, {
  path: ['newPassword'], message: 'Choose a password different from the current password',
});

export function validateUserInput(schema, source) {
  return (req, _res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) return next(new AppError(400, 'INVALID_INPUT', 'Request validation failed'));
    req.validated ??= {};
    req.validated[source] = result.data;
    return next();
  };
}
