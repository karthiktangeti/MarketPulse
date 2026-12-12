import { configureStore } from '@reduxjs/toolkit';
import { fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, describe, expect, it, vi } from 'vitest';
import authReducer from '../auth/authSlice.js';
import { notificationsService } from './notificationsService.js';
import { NotificationPage } from './NotificationPage.jsx';

afterEach(() => vi.restoreAllMocks());
function renderPage() {
  const store = configureStore({ reducer: { auth: authReducer }, preloadedState: { auth: { accessToken: 'memory', user: { id: 'user-1', firstName: 'A', lastName: 'User', role: 'Admin' } } } });
  return render(<Provider store={store}><NotificationPage /></Provider>);
}
const result = { items: [{ id: 'n-1', title: 'Task assigned', message: 'A task was assigned to you.', isRead: false, createdAt: '2026-12-09T10:00:00Z' }], unreadCount: 1, pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1 } };

describe('Notification page', () => {
  it('loads notifications and marks one as read', async () => {
    vi.spyOn(notificationsService, 'list').mockResolvedValue(result);
    const mark = vi.spyOn(notificationsService, 'markRead').mockResolvedValue({ ...result.items[0], isRead: true });
    renderPage();
    expect(await screen.findByText('Task assigned')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mark read' }));
    await vi.waitFor(() => expect(mark).toHaveBeenCalledWith('n-1'));
  });

  it('marks all notifications read and renders an empty state', async () => {
    vi.spyOn(notificationsService, 'list').mockResolvedValueOnce(result).mockResolvedValueOnce({ ...result, items: [], unreadCount: 0 });
    const markAll = vi.spyOn(notificationsService, 'markAllRead').mockResolvedValue({ updatedCount: 1 });
    renderPage();
    expect(await screen.findByText('Task assigned')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
    expect(await screen.findByText('You’re all caught up')).toBeTruthy();
    expect(markAll).toHaveBeenCalledOnce();
  });

  it('shows a recoverable error when the API is unavailable', async () => {
    vi.spyOn(notificationsService, 'list').mockRejectedValue(new Error('server secret'));
    renderPage();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('server secret')).toBeNull();
  });

  it('adds a persisted socket notification to the visible list', async () => {
    vi.spyOn(notificationsService, 'list').mockResolvedValue({ items: [], unreadCount: 0, pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 } });
    renderPage();
    await screen.findByText('You’re all caught up');
    window.dispatchEvent(new CustomEvent('marketpulse:notification-received', { detail: { id: 'socket-n', type: 'task_completed', title: 'Task completed', message: 'A task assigned to you was completed.', isRead: false, createdAt: '2026-12-09T10:00:00Z' } }));
    expect(await screen.findByText('Task completed')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mark all read' }).disabled).toBe(false);
  });
});
