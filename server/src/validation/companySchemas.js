import { z } from 'zod';
import { AppError } from '../utils/appError.js';

const MAX = Object.freeze({ name: 200, website: 2048, industry: 100, location: 100, search: 100 });
const companySizes = ['Small', 'Medium', 'Large', 'Enterprise'];
const companyStatuses = ['Prospect', 'Customer', 'Inactive'];
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');

function optionalText(max, { patch = false } = {}) {
  return z.string().trim().max(max)
    .transform((value) => value === '' ? (patch ? null : undefined) : value)
    .nullable()
    .optional();
}

function websiteValue({ patch = false } = {}) {
  return z.string().trim().max(MAX.website).transform((value, ctx) => {
    if (!value) return patch ? null : undefined;
    let parsed;
    try {
      parsed = new URL(value);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Website must be a valid absolute URL' });
      return z.NEVER;
    }
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) {
      ctx.addIssue({ code: 'custom', message: 'Website must use HTTP or HTTPS and cannot contain credentials' });
      return z.NEVER;
    }
    parsed.hash = '';
    const normalized = parsed.href;
    if (normalized.length > MAX.website) {
      ctx.addIssue({ code: 'custom', message: 'Website must be at most 2048 characters' });
      return z.NEVER;
    }
    return normalized;
  }).nullable().optional();
}

function locationSchema({ patch = false } = {}) {
  const field = () => optionalText(MAX.location, { patch });
  return z.object({ city: field(), state: field(), country: field() }).strict().nullable().optional()
    .superRefine((location, ctx) => {
      if (patch && location && Object.values(location).every((value) => value === undefined)) {
        ctx.addIssue({ code: 'custom', message: 'Location patch must include at least one field' });
      }
    });
}

const optionalCount = z.number().finite().int().safe().nonnegative().nullable().optional();
const optionalRevenue = z.number().finite().nonnegative().nullable().optional();

export const companyIdParamsSchema = z.object({ companyId: objectId }).strict();
export const createCompanySchema = z.object({
  name: z.string().trim().min(1).max(MAX.name),
  website: websiteValue(),
  industry: optionalText(MAX.industry),
  location: locationSchema(),
  employeeCount: optionalCount,
  annualRevenue: optionalRevenue,
  companySize: z.enum(companySizes).nullable().optional(),
  status: z.enum(companyStatuses).optional(),
  assignedTo: objectId.nullable().optional(),
}).strict();

export const updateCompanySchema = z.object({
  name: z.string().trim().min(1).max(MAX.name).optional(),
  website: websiteValue({ patch: true }),
  industry: optionalText(MAX.industry, { patch: true }),
  location: locationSchema({ patch: true }),
  employeeCount: optionalCount,
  annualRevenue: optionalRevenue,
  companySize: z.enum(companySizes).nullable().optional(),
  status: z.enum(companyStatuses).optional(),
}).strict().superRefine((value, ctx) => {
  if (!Object.values(value).some((field) => field !== undefined)) {
    ctx.addIssue({ code: 'custom', message: 'At least one editable field is required' });
  }
});

const positiveIntegerParam = z.string().regex(/^[1-9]\d*$/).transform(Number)
  .refine(Number.isSafeInteger, 'Must be a safe integer');
const queryText = z.string().max(MAX.search).trim().optional();

export const listCompaniesQuerySchema = z.object({
  page: positiveIntegerParam.optional().default(1),
  limit: positiveIntegerParam.optional().default(25).refine((value) => value <= 100, 'Maximum page size is 100'),
  search: queryText,
  status: z.enum(companyStatuses).optional(),
  industry: z.string().trim().max(MAX.industry).optional(),
  companySize: z.enum(companySizes).optional(),
  assignedTo: z.union([objectId, z.literal('unassigned')]).optional(),
  isArchived: z.enum(['true', 'false']).optional().transform((value) => value === undefined ? false : value === 'true'),
  sortBy: z.enum(['name', 'industry', 'status', 'createdAt', 'updatedAt']).default('updatedAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
}).strict().superRefine(({ page, limit }, ctx) => {
  if (!Number.isSafeInteger((page - 1) * limit)) {
    ctx.addIssue({ code: 'custom', path: ['page'], message: 'Pagination offset is out of range' });
  }
});

export const assignCompanySchema = z.object({ assignedTo: objectId.nullable() }).strict();
export const archiveCompanySchema = z.preprocess(
  (value) => value === undefined ? {} : value,
  z.object({}).strict(),
);

export function validateCompanyInput(schema, source) {
  return (req, _res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) return next(new AppError(400, 'INVALID_INPUT', 'Request validation failed'));
    req.validated ??= {};
    req.validated[source] = result.data;
    return next();
  };
}

export { MAX as COMPANY_FIELD_LIMITS };
