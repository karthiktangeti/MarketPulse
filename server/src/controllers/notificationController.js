export function createNotificationController({ notificationService }) {
  return {
    async list(req, res) { return res.status(200).json({ success: true, data: await notificationService.list(req.auth, req.validated.query) }); },
    async unreadCount(req, res) { return res.status(200).json({ success: true, data: await notificationService.unreadCount(req.auth) }); },
    async markRead(req, res) { return res.status(200).json({ success: true, data: { notification: await notificationService.markRead(req.auth, req.validated.params.notificationId) } }); },
    async markAllRead(req, res) { return res.status(200).json({ success: true, data: await notificationService.markAllRead(req.auth) }); },
  };
}
