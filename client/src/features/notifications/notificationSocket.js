function safeNotification(value) {
  if (!value || typeof value !== 'object' || typeof value.id !== 'string' || typeof value.title !== 'string' || typeof value.message !== 'string') return null;
  return {
    id: value.id, type: typeof value.type === 'string' ? value.type : '', title: value.title, message: value.message,
    isRead: value.isRead === true, readAt: value.readAt ?? null,
    ...(typeof value.relatedEntityType === 'string' ? { relatedEntityType: value.relatedEntityType } : {}),
    ...(typeof value.relatedEntityId === 'string' ? { relatedEntityId: value.relatedEntityId } : {}),
    createdAt: value.createdAt,
  };
}

export function connectNotificationSocket(accessToken, onNotification, { socketFactory, apiBaseUrl = import.meta.env.VITE_API_BASE_URL } = {}) {
  if ((accessToken != null && (typeof accessToken !== 'string' || !accessToken)) || typeof onNotification !== 'function') return () => {};
  let origin;
  try { origin = new URL(apiBaseUrl).origin; }
  catch { return () => {}; }
  let active = true;
  let socket = null;
  const handleNotification = (value) => {
    const notification = safeNotification(value);
    if (notification) onNotification(notification);
  };
  const attach = (factory) => {
    if (!active) return;
    try {
      socket = factory(origin, {
        ...(accessToken ? { auth: { token: accessToken } } : {}),
        withCredentials: true,
        autoConnect: true,
      });
      socket.on('notification:new', handleNotification);
    } catch { /* REST refresh remains the fallback if socket setup fails. */ }
  };
  if (socketFactory) attach(socketFactory);
  else import('socket.io-client').then(({ io }) => attach(io)).catch(() => {});
  return () => {
    active = false;
    if (socket) {
      socket.off('notification:new', handleNotification);
      socket.disconnect();
    }
  };
}
