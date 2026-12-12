import Notification from '../models/Notification.js';
import { AppError } from '../utils/appError.js';

const notFound = () => new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
function run(query) { return query && typeof query.exec === 'function' ? query.exec() : Promise.resolve(query); }
function dto(row) {
  return {
    id: String(row._id), type: row.type, title: row.title, message: row.message,
    isRead: row.isRead === true, readAt: row.readAt ?? null,
    ...(row.relatedEntityType ? { relatedEntityType: row.relatedEntityType } : {}),
    ...(row.relatedEntityId ? { relatedEntityId: String(row.relatedEntityId) } : {}),
    createdAt: row.createdAt,
  };
}

export function createNotificationService({ NotificationModel = Notification, clock = () => new Date() } = {}) {
  return Object.freeze({
    async list(auth, query) {
      const filter = { recipientId: auth.userId, ...(query.unreadOnly ? { isRead: false } : {}) };
      const [rows, totalItems, unreadCount] = await Promise.all([
        run(NotificationModel.find(filter).sort({ createdAt: -1, _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean()),
        run(NotificationModel.countDocuments(filter)),
        run(NotificationModel.countDocuments({ recipientId: auth.userId, isRead: false })),
      ]);
      return { items: (rows || []).map(dto), unreadCount, pagination: { page: query.page, limit: query.limit, totalItems, totalPages: Math.ceil(totalItems / query.limit) } };
    },
    async unreadCount(auth) {
      return { unreadCount: await run(NotificationModel.countDocuments({ recipientId: auth.userId, isRead: false })) };
    },
    async markRead(auth, notificationId) {
      const row = await run(NotificationModel.findOneAndUpdate(
        { _id: notificationId, recipientId: auth.userId },
        [{ $set: { isRead: true, readAt: { $ifNull: ['$readAt', clock()] } } }],
        { new: true },
      ));
      if (!row) throw notFound();
      return dto(row);
    },
    async markAllRead(auth) {
      const now = clock();
      const result = await run(NotificationModel.updateMany(
        { recipientId: auth.userId, isRead: false },
        [{ $set: { isRead: true, readAt: { $ifNull: ['$readAt', now] } } }],
      ));
      return { updatedCount: result.modifiedCount ?? 0, readAt: now };
    },
  });
}
