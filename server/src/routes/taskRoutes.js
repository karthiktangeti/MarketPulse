import { Router } from 'express';
import Task from '../models/Task.js';
import Company from '../models/Company.js';
import Lead from '../models/Lead.js';
import User from '../models/User.js';
import Notification from '../models/Notification.js';
import { authorizeRoles } from '../middleware/authorizeRoles.js';
import { createTaskController } from '../controllers/taskController.js';
import { createTaskService } from '../services/taskService.js';
import { createNotificationService } from '../services/notificationService.js';
import { createTaskSchema, listTasksQuerySchema, taskIdParamsSchema, updateTaskSchema, validateTaskInput } from '../validation/taskSchemas.js';
import { ROLES } from '../utils/roles.js';

const TASK_ROLES = [ROLES.ADMIN, ROLES.SALES_MANAGER, ROLES.SALES_REPRESENTATIVE];

export function createTaskRouter({ authenticate, TaskModel = Task, CompanyModel = Company, LeadModel = Lead, UserModel = User, NotificationModel = Notification, notificationEmitter, clock } = {}) {
  if (typeof authenticate !== 'function') throw new Error('Task routes require authentication middleware');
  const router = Router();
  const taskService = createTaskService({ TaskModel, CompanyModel, LeadModel, UserModel, NotificationModel, notificationEmitter, clock });
  const controller = createTaskController({ taskService });
  router.get('/', authenticate, authorizeRoles(...TASK_ROLES), validateTaskInput(listTasksQuerySchema, 'query'), controller.list);
  router.post('/', authenticate, authorizeRoles(...TASK_ROLES), validateTaskInput(createTaskSchema, 'body'), controller.create);
  router.post('/:taskId/complete', authenticate, authorizeRoles(...TASK_ROLES), validateTaskInput(taskIdParamsSchema, 'params'), controller.complete);
  router.get('/:taskId', authenticate, authorizeRoles(...TASK_ROLES), validateTaskInput(taskIdParamsSchema, 'params'), controller.getById);
  router.patch('/:taskId', authenticate, authorizeRoles(...TASK_ROLES), validateTaskInput(taskIdParamsSchema, 'params'), validateTaskInput(updateTaskSchema, 'body'), controller.update);
  return router;
}
