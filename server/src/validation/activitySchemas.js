import mongoose from 'mongoose';
import { z } from 'zod';
import { AppError } from '../utils/appError.js';

const EVENT_TYPES = [
  'homepage_visit',
  'product_page_visit',
  'pricing_page_visit',
  'brochure_download',
  'contact_form_submission',
  'repeated_visit',
];
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier')
  .transform((value) => new mongoose.Types.ObjectId(value));
const positiveInteger = z.string().regex(/^[1-9]\d*$/).transform(Number)
  .refine(Number.isSafeInteger, 'Must be a safe integer');
const dateTime = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

export const activityIdParamsSchema = z.object({ activityId: objectId }).strict();

export const listActivitiesQuerySchema = z.object({
  page: positiveInteger.optional().default(1),
  limit: positiveInteger.optional().default(25)
    .refine((value) => value <= 100, 'Maximum page size is 100'),
  eventType: z.enum(EVENT_TYPES).optional(),
  companyId: objectId.optional(),
  from: dateTime.optional(),
  to: dateTime.optional(),
  sortBy: z.enum(['occurredAt']).default('occurredAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
}).strict().superRefine(({ page, limit, from, to }, ctx) => {
  if (!Number.isSafeInteger((page - 1) * limit)) {
    ctx.addIssue({ code: 'custom', path: ['page'], message: 'Pagination offset is out of range' });
  }
  if (from && to && from > to) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'End date must not precede start date' });
  }
});

export function validateActivityInput(schema, source) {
  return (req, _res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) return next(new AppError(400, 'INVALID_INPUT', 'Request validation failed'));
    req.validated ??= {};
    req.validated[source] = result.data;
    return next();
  };
}
