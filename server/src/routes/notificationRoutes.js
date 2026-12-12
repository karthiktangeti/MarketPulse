import { Router } from 'express';
import Notification from '../models/Notification.js';
import { createNotificationController } from '../controllers/notificationController.js';
import { createNotificationService } from '../services/notificationService.js';
import { authorizeRoles } from '../middleware/authorizeRoles.js';
import { listNotificationsQuerySchema, notificationIdParamsSchema, validateTaskInput } from '../validation/taskSchemas.js';
import { ROLES } from '../utils/roles.js';

export function createNotificationRouter({ authenticate, NotificationModel = Notification, clock } = {}) {
  if (typeof authenticate !== 'function') throw new Error('Notification routes require authentication middleware');
  const router = Router();
  const controller = createNotificationController({ notificationService: createNotificationService({ NotificationModel, clock }) });
  const roles = Object.values(ROLES);
  router.get('/unread-count', authenticate, authorizeRoles(...roles), controller.unreadCount);
  router.post('/read-all', authenticate, authorizeRoles(...roles), controller.markAllRead);
  router.get('/', authenticate, authorizeRoles(...roles), validateTaskInput(listNotificationsQuerySchema, 'query'), controller.list);
  router.patch('/:notificationId/read', authenticate, authorizeRoles(...roles), validateTaskInput(notificationIdParamsSchema, 'params'), controller.markRead);
  return router;
}
