import { z } from 'zod';
import { AppError } from '../utils/appError.js';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');
const positiveIntegerParam = z.string().regex(/^[1-9]\d*$/).transform(Number)
  .refine(Number.isSafeInteger, 'Must be a safe integer');

function optionalText(max, { patch = false } = {}) {
  return z.string().trim().max(max)
    .transform((value) => value === '' ? (patch ? null : undefined) : value)
    .nullable()
    .optional();
}

function optionalEmail({ patch = false } = {}) {
  return z.string().trim().max(254)
    .transform((value) => value === '' ? (patch ? null : undefined) : value.toLowerCase())
    .refine((value) => value === undefined || value === null || z.email().safeParse(value).success, {
      message: 'Email must be valid',
    })
    .nullable()
    .optional();
}

export const contactIdParamsSchema = z.object({ contactId: objectId }).strict();

export const createContactSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  companyId: objectId,
  email: optionalEmail(),
  phone: optionalText(50),
  designation: optionalText(100),
}).strict();

export const updateContactSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional(),
  lastName: z.string().trim().min(1).max(100).optional(),
  email: optionalEmail({ patch: true }),
  phone: optionalText(50, { patch: true }),
  designation: optionalText(100, { patch: true }),
}).strict().superRefine((value, ctx) => {
  if (!Object.values(value).some((field) => field !== undefined)) {
    ctx.addIssue({ code: 'custom', message: 'At least one editable field is required' });
  }
});

const searchText = z.string().trim().max(100)
  .transform((value) => value === '' ? undefined : value)
  .optional();

export const listContactsQuerySchema = z.object({
  page: positiveIntegerParam.optional().default(1),
  limit: positiveIntegerParam.optional().default(25)
    .refine((value) => value <= 100, 'Maximum page size is 100'),
  companyId: objectId.optional(),
  search: searchText,
  sortBy: z.enum(['firstName', 'lastName', 'createdAt', 'updatedAt']).default('updatedAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
}).strict().superRefine(({ page, limit }, ctx) => {
  if (!Number.isSafeInteger((page - 1) * limit)) {
    ctx.addIssue({ code: 'custom', path: ['page'], message: 'Pagination offset is out of range' });
  }
});

export function validateContactInput(schema, source) {
  return (req, _res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) return next(new AppError(400, 'INVALID_INPUT', 'Request validation failed'));
    req.validated ??= {};
    req.validated[source] = result.data;
    return next();
  };
}
