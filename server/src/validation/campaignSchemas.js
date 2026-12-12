import { z } from 'zod';
import { AppError } from '../utils/appError.js';

const id = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');
const statuses = ['Draft', 'Active', 'Completed'];
const sizes = ['Small', 'Medium', 'Large', 'Enterprise'];
const date = z.string().datetime({ offset: true }).transform((value) => new Date(value));
const location = z.object({
  city: z.string().trim().max(100).optional(),
  state: z.string().trim().max(100).optional(),
  country: z.string().trim().max(100).optional(),
}).strict();
const criteria = z.object({
  industry: z.string().trim().max(100).optional(),
  location: location.optional(),
  minimumIntentScore: z.number().int().min(0).max(100).optional(),
  companySize: z.enum(sizes).optional(),
}).strict();

function dateRange(value, ctx) {
  if (value.startDate && value.endDate && value.endDate < value.startDate) {
    ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'End date must be on or after start date' });
  }
}

export const campaignIdParamsSchema = z.object({ campaignId: id }).strict();
export const campaignCompanyParamsSchema = z.object({ campaignId: id, companyId: id }).strict();
export const createCampaignSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(4000).nullable().optional(),
  targetCriteria: criteria.nullable().optional(),
  startDate: date.nullable().optional(),
  endDate: date.nullable().optional(),
  status: z.enum(statuses),
}).strict().superRefine(dateRange);
export const updateCampaignSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(4000).nullable().optional(),
  targetCriteria: criteria.nullable().optional(),
  startDate: date.nullable().optional(),
  endDate: date.nullable().optional(),
  status: z.enum(statuses).optional(),
}).strict().superRefine((value, ctx) => {
  if (!Object.values(value).some((field) => field !== undefined)) {
    ctx.addIssue({ code: 'custom', message: 'At least one campaign field is required' });
  }
  dateRange(value, ctx);
});
export const listCampaignsQuerySchema = z.object({
  page: z.preprocess((value) => value === undefined ? '1' : value, z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().safe())),
  limit: z.preprocess((value) => value === undefined ? '25' : value, z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int().min(1).max(100))),
  search: z.string().trim().max(100).optional(),
  status: z.enum(statuses).optional(),
  includeArchived: z.enum(['true', 'false']).optional().transform((value) => value === 'true'),
  sortBy: z.enum(['name', 'status', 'startDate', 'createdAt', 'updatedAt']).default('updatedAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
}).strict().superRefine(({ page, limit }, ctx) => {
  if (!Number.isSafeInteger((page - 1) * limit)) ctx.addIssue({ code: 'custom', path: ['page'], message: 'Pagination offset is out of range' });
});
export const campaignCompaniesQuerySchema = z.object({
  page: z.preprocess((value) => value === undefined ? '1' : value, z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().safe())),
  limit: z.preprocess((value) => value === undefined ? '25' : value, z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int().min(1).max(100))),
}).strict().superRefine(({ page, limit }, ctx) => {
  if (!Number.isSafeInteger((page - 1) * limit)) ctx.addIssue({ code: 'custom', path: ['page'], message: 'Pagination offset is out of range' });
});
export const campaignCompanyBodySchema = z.object({ companyId: id }).strict();
export const archiveCampaignSchema = z.preprocess((value) => value === undefined ? {} : value, z.object({}).strict());

export function validateCampaignInput(schema, source) {
  return (req, _res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) return next(new AppError(400, 'INVALID_INPUT', 'Request validation failed'));
    req.validated ??= {};
    req.validated[source] = result.data;
    return next();
  };
}
