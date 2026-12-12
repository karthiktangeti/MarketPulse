import { z } from 'zod';
import { AppError } from '../utils/appError.js';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');
const status = z.enum(['Pending', 'In Progress', 'Completed', 'Overdue']);
const priority = z.enum(['Low', 'Medium', 'High']);
const date = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const queryDate = date.optional();
const positive = z.string().regex(/^[1-9]\d*$/).transform(Number).refine(Number.isSafeInteger);

export const taskIdParamsSchema = z.object({ taskId: objectId }).strict();
export const createTaskSchema = z.object({
  title: z.string().trim().min(1).max(200), description: z.string().trim().max(5000).nullable().optional(),
  assignedTo: objectId.optional(), companyId: objectId.optional(), leadId: objectId.optional(), dueDate: date,
  status: z.enum(['Pending', 'In Progress', 'Completed']).optional().default('Pending'), priority,
}).strict().refine((value) => value.companyId || value.leadId, { message: 'A Company or Lead is required' });
export const updateTaskSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(), description: z.string().trim().max(5000).nullable().optional(),
  assignedTo: objectId.optional(), companyId: objectId.nullable().optional(), leadId: objectId.nullable().optional(),
  dueDate: date.optional(), status: z.enum(['Pending', 'In Progress', 'Completed']).optional(), priority: priority.optional(),
}).strict().refine((value) => Object.keys(value).length > 0, { message: 'At least one editable field is required' });
export const listTasksQuerySchema = z.object({
  page: positive.optional().default(1), limit: positive.optional().default(25).refine((value) => value <= 100),
  status: status.optional(), assignedTo: objectId.optional(), companyId: objectId.optional(),
  dueFrom: queryDate, dueTo: queryDate,
  sortBy: z.enum(['title', 'dueDate', 'status', 'priority', 'createdAt', 'updatedAt']).default('dueDate'),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
}).strict().superRefine(({ page, limit, dueFrom, dueTo }, ctx) => {
  if (!Number.isSafeInteger((page - 1) * limit)) ctx.addIssue({ code: 'custom', path: ['page'], message: 'Pagination offset is out of range' });
  if (dueFrom && dueTo && dueFrom > dueTo) ctx.addIssue({ code: 'custom', path: ['dueFrom'], message: 'Due date range is invalid' });
});

export const notificationIdParamsSchema = z.object({ notificationId: objectId }).strict();
export const listNotificationsQuerySchema = z.object({
  page: positive.optional().default(1), limit: positive.optional().default(25).refine((value) => value <= 100),
  unreadOnly: z.enum(['true', 'false']).transform((value) => value === 'true').optional().default(false),
}).strict().superRefine(({ page, limit }, ctx) => {
  if (!Number.isSafeInteger((page - 1) * limit)) ctx.addIssue({ code: 'custom', path: ['page'], message: 'Pagination offset is out of range' });
});

export function validateTaskInput(schema, source) {
  return (req, _res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) return next(new AppError(400, 'INVALID_INPUT', 'Request validation failed'));
    req.validated ??= {}; req.validated[source] = result.data; return next();
  };
}
