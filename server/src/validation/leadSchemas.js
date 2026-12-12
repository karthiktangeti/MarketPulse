import { z } from 'zod';
import Lead from '../models/Lead.js';
import { AppError } from '../utils/appError.js';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');
const status = z.enum(Lead.schema.path('status').enumValues);
const positiveIntegerParam = z.string().regex(/^[1-9]\d*$/).transform(Number)
  .refine(Number.isSafeInteger, 'Must be a safe integer');
const optionalDate = z.iso.datetime({ offset: true }).transform((value) => new Date(value)).nullable().optional();

export const leadIdParamsSchema = z.object({ leadId: objectId }).strict();

export const createLeadSchema = z.object({
  title: z.string().trim().min(1).max(200),
  companyId: objectId,
  status,
  contactId: objectId.nullable().optional(),
  estimatedValue: z.number().finite().nonnegative().nullable().optional(),
  nextFollowUpAt: optionalDate,
  assignedTo: objectId.optional(),
}).strict();

export const updateLeadSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  contactId: objectId.nullable().optional(),
  status: status.optional(),
  estimatedValue: z.number().finite().nonnegative().nullable().optional(),
  nextFollowUpAt: optionalDate,
}).strict().superRefine((value, ctx) => {
  if (!Object.values(value).some((field) => field !== undefined)) {
    ctx.addIssue({ code: 'custom', message: 'At least one editable field is required' });
  }
});

export const assignLeadSchema = z.object({ assignedTo: objectId }).strict();
export const appendLeadNoteSchema = z.object({ text: z.string().trim().min(1).max(5000) }).strict();

const searchText = z.string().trim().max(100)
  .transform((value) => value === '' ? undefined : value).optional();
const dateQuery = z.iso.datetime({ offset: true }).transform((value) => new Date(value)).optional();

export const listLeadsQuerySchema = z.object({
  page: positiveIntegerParam.optional().default(1),
  limit: positiveIntegerParam.optional().default(25)
    .refine((value) => value <= 100, 'Maximum page size is 100'),
  companyId: objectId.optional(),
  contactId: objectId.optional(),
  assignedTo: objectId.optional(),
  status: status.optional(),
  nextFollowUpFrom: dateQuery,
  nextFollowUpTo: dateQuery,
  search: searchText,
  sortBy: z.enum(['title', 'status', 'estimatedValue', 'nextFollowUpAt', 'createdAt', 'updatedAt']).default('updatedAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
}).strict().superRefine(({ page, limit, nextFollowUpFrom, nextFollowUpTo }, ctx) => {
  if (!Number.isSafeInteger((page - 1) * limit)) {
    ctx.addIssue({ code: 'custom', path: ['page'], message: 'Pagination offset is out of range' });
  }
  if (nextFollowUpFrom && nextFollowUpTo && nextFollowUpFrom > nextFollowUpTo) {
    ctx.addIssue({ code: 'custom', path: ['nextFollowUpFrom'], message: 'Follow-up range is invalid' });
  }
});

export function validateLeadInput(schema, source) {
  return (req, _res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) return next(new AppError(400, 'INVALID_INPUT', 'Request validation failed'));
    req.validated ??= {};
    req.validated[source] = result.data;
    return next();
  };
}
