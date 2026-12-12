import { z } from 'zod';
import { AppError } from '../utils/appError.js';

export const dashboardQuerySchema = z.object({
  days: z.preprocess((value) => value === undefined ? '30' : value,
    z.string().regex(/^(7|30|90)$/).transform(Number)),
}).strict();

export function validateDashboardQuery(req, _res, next) {
  const result = dashboardQuerySchema.safeParse(req.query);
  if (!result.success) return next(new AppError(400, 'INVALID_INPUT', 'Request validation failed'));
  req.validated ??= {};
  req.validated.query = result.data;
  return next();
}
