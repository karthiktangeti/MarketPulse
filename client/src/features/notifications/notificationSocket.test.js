import { describe, expect, it, vi } from 'vitest';
import { connectNotificationSocket } from './notificationSocket.js';

describe('notification Socket.IO client', () => {
  it('uses the configured API origin, forwards safe notifications, and cleans up its listener and connection', () => {
    const handlers = new Map();
    const socket = {
      on: vi.fn((event, handler) => handlers.set(event, handler)),
      off: vi.fn((event, handler) => { if (handlers.get(event) === handler) handlers.delete(event); }),
      disconnect: vi.fn(),
    };
    const factory = vi.fn(() => socket); const receive = vi.fn();
    const cleanup = connectNotificationSocket('memory-jwt', receive, { socketFactory: factory, apiBaseUrl: 'https://api.example.test/api/v1' });
    expect(factory).toHaveBeenCalledWith('https://api.example.test', { auth: { token: 'memory-jwt' }, withCredentials: true, autoConnect: true });
    const handler = handlers.get('notification:new');
    handler({ id: 'n-1', type: 'task_assigned', title: 'Assigned', message: 'A task was assigned.', recipientId: 'private', passwordHash: 'secret' });
    expect(receive).toHaveBeenCalledWith({ id: 'n-1', type: 'task_assigned', title: 'Assigned', message: 'A task was assigned.', isRead: false, readAt: null, createdAt: undefined });
    cleanup();
    expect(socket.off).toHaveBeenCalledWith('notification:new', handler);
    expect(socket.disconnect).toHaveBeenCalledOnce();
    expect(handlers.size).toBe(0);
  });

  it('supports cookie-restored sessions without a JavaScript token and fails closed for invalid API origins', () => {
    const factory = vi.fn();
    expect(() => connectNotificationSocket(null, vi.fn(), { socketFactory: factory, apiBaseUrl: 'http://localhost:4000/api/v1' })).not.toThrow();
    expect(() => connectNotificationSocket('token', vi.fn(), { socketFactory: factory, apiBaseUrl: 'bad url' })).not.toThrow();
    expect(factory).toHaveBeenCalledWith('http://localhost:4000', { withCredentials: true, autoConnect: true });
  });
});
