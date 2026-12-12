import { configureStore } from '@reduxjs/toolkit';
import { fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import authReducer from '../features/auth/authSlice.js';
import * as authService from '../features/auth/authService.js';
import { AppLayout } from './AppLayout.jsx';
import { notificationsService } from '../features/notifications/notificationsService.js';
import { connectNotificationSocket } from '../features/notifications/notificationSocket.js';
import { clearCredentials } from '../features/auth/authSlice.js';

vi.mock('../features/notifications/notificationSocket.js', () => ({ connectNotificationSocket: vi.fn(() => vi.fn()) }));

afterEach(() => vi.restoreAllMocks());

function renderLayout(role = 'Admin') {
  const backgroundAction = vi.fn();
  const store = configureStore({
    reducer: { auth: authReducer },
    preloadedState: { auth: { accessToken: 'test-token', user: { firstName: 'Taylor', lastName: 'Example', role } } },
    devTools: false,
  });
  const view = render(
    <Provider store={store}>
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/dashboard" element={<><p>Dashboard content</p><button type="button" onClick={backgroundAction}>Background action</button></>} />
            <Route path="/companies" element={<p>Companies content</p>} />
            <Route path="/users" element={<p>Users content</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
  return { ...view, backgroundAction, store };
}

describe('mobile navigation drawer', () => {
  it('shows the Users navigation link only to Admin users', () => {
    const { unmount } = renderLayout('Admin');
    expect(screen.getByRole('link', { name: 'Users' })).toBeTruthy();
    unmount();
    renderLayout('Sales Manager');
    expect(screen.queryByRole('link', { name: 'Users' })).toBeNull();
  });

  it('opens, exposes state, closes with Escape, and restores focus', () => {
    renderLayout();
    const menuButton = screen.getByRole('button', { name: 'Open navigation' });
    const sidebar = document.getElementById('primary-navigation');

    expect(menuButton.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(menuButton);
    expect(menuButton.getAttribute('aria-expanded')).toBe('true');
    expect(sidebar.classList.contains('sidebar-open')).toBe(true);
    expect(sidebar.getAttribute('role')).toBe('dialog');
    expect(sidebar.getAttribute('aria-modal')).toBe('true');
    expect(sidebar.getAttribute('aria-label')).toBe('Workspace navigation');
    expect(document.querySelector('.main-column').hasAttribute('inert')).toBe(true);
    expect(document.activeElement).toBe(sidebar.querySelector('a'));

    const focusable = sidebar.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])');
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(focusable[focusable.length - 1]);
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(focusable[0]);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(menuButton.getAttribute('aria-expanded')).toBe('false');
    expect(sidebar.classList.contains('sidebar-open')).toBe(false);
    expect(document.activeElement).toBe(menuButton);
    expect(document.querySelector('.main-column').hasAttribute('inert')).toBe(false);
    expect(sidebar.hasAttribute('role')).toBe(false);
  });

  it('keeps keyboard focus and pointer handlers out of the background', () => {
    const { backgroundAction } = renderLayout();
    const menuButton = screen.getByRole('button', { name: 'Open navigation' });
    const backgroundButton = screen.getByRole('button', { name: 'Background action' });
    const sidebar = document.getElementById('primary-navigation');

    fireEvent.click(menuButton);
    fireEvent.click(backgroundButton);
    expect(backgroundAction).not.toHaveBeenCalled();

    backgroundButton.focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(sidebar.contains(document.activeElement)).toBe(true);
  });

  it('keeps Tab and Shift+Tab inside the dialog when no elements are focusable', () => {
    renderLayout();
    const menuButton = screen.getByRole('button', { name: 'Open navigation' });
    const backgroundButton = screen.getByRole('button', { name: 'Background action' });
    fireEvent.click(menuButton);

    const dialog = screen.getByRole('dialog', { name: 'Workspace navigation' });
    dialog.querySelectorAll('a').forEach((element) => element.removeAttribute('href'));
    dialog.querySelectorAll('button').forEach((element) => element.setAttribute('disabled', ''));
    dialog.querySelectorAll('[tabindex]').forEach((element) => element.setAttribute('tabindex', '-1'));
    backgroundButton.focus();

    expect(fireEvent.keyDown(window, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(dialog);
    backgroundButton.focus();
    expect(fireEvent.keyDown(window, { key: 'Tab', shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(dialog);
  });

  it('restores focus when closed with the drawer close button or backdrop', () => {
    const { unmount } = renderLayout();
    const menuButton = screen.getByRole('button', { name: 'Open navigation' });
    fireEvent.click(menuButton);
    fireEvent.click(screen.getByRole('button', { name: 'Close navigation' }));
    expect(document.activeElement).toBe(menuButton);

    fireEvent.click(menuButton);
    fireEvent.click(document.querySelector('.mobile-scrim'));
    expect(document.activeElement).toBe(menuButton);
    unmount();
  });

  it('cleans up listeners, inert content, and body scroll lock when unmounted open', () => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'auto';
    const addListener = vi.spyOn(window, 'addEventListener');
    const removeListener = vi.spyOn(window, 'removeEventListener');
    const { unmount } = renderLayout();
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));

    const keydownHandler = addListener.mock.calls.find(([type, handler]) => type === 'keydown' && handler.name === 'handleKeyDown')?.[1];
    const resizeHandler = addListener.mock.calls.find(([type, handler]) => type === 'resize' && handler.name === 'handleResize')?.[1];
    expect(document.querySelector('.main-column').hasAttribute('inert')).toBe(true);
    expect(document.body.style.overflow).toBe('hidden');
    expect(keydownHandler).toBeTypeOf('function');
    expect(resizeHandler).toBeTypeOf('function');

    unmount();

    expect(removeListener).toHaveBeenCalledWith('keydown', keydownHandler);
    expect(removeListener).toHaveBeenCalledWith('resize', resizeHandler);
    expect(document.querySelector('.main-column')).toBeNull();
    expect(document.body.style.overflow).toBe('auto');
    addListener.mockRestore();
    removeListener.mockRestore();
    document.body.style.overflow = previousOverflow;
  });

  it('closes after selecting a route and restores focus to the menu control', () => {
    renderLayout();
    const menuButton = screen.getByRole('button', { name: 'Open navigation' });
    fireEvent.click(menuButton);
    fireEvent.click(screen.getByRole('link', { name: 'Companies' }));

    expect(screen.getByText('Companies content')).toBeTruthy();
    expect(menuButton.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(menuButton);
  });
});

describe('notification navigation indicator', () => {
  it('shows the unread count returned by the authenticated notification API', async () => {
    vi.spyOn(notificationsService, 'unreadCount').mockResolvedValue(3);
    const store = configureStore({ reducer: { auth: authReducer }, preloadedState: { auth: { accessToken: 'test-token', user: { id: 'user-1', firstName: 'Taylor', lastName: 'Example', role: 'Admin' } } }, devTools: false });
    render(<Provider store={store}><MemoryRouter initialEntries={['/dashboard']}><Routes><Route element={<AppLayout />}><Route path="/dashboard" element={<p>Dashboard</p>} /></Route></Routes></MemoryRouter></Provider>);
    expect(await screen.findByText('3')).toBeTruthy();
    expect(screen.getByLabelText('3 unread notifications')).toBeTruthy();
  });

  it('disconnects the notification socket when credentials are cleared', async () => {
    const cleanup = vi.fn();
    vi.mocked(connectNotificationSocket).mockReturnValue(cleanup);
    vi.spyOn(notificationsService, 'unreadCount').mockResolvedValue(0);
    const store = configureStore({ reducer: { auth: authReducer }, preloadedState: { auth: { accessToken: 'memory-jwt', user: { id: 'user-2', firstName: 'Riley', lastName: 'User', role: 'Admin' } } }, devTools: false });
    const view = render(<Provider store={store}><MemoryRouter initialEntries={['/dashboard']}><Routes><Route element={<AppLayout />}><Route path="/dashboard" element={<p>Dashboard</p>} /></Route></Routes></MemoryRouter></Provider>);
    await vi.waitFor(() => expect(connectNotificationSocket).toHaveBeenCalledWith('memory-jwt', expect.any(Function)));
    store.dispatch(clearCredentials());
    await vi.waitFor(() => expect(cleanup).toHaveBeenCalledOnce());
    view.unmount();
  });

  it('clears local credentials only after the server confirms logout', async () => {
    vi.spyOn(authService, 'logout').mockResolvedValue({ data: { success: true } });
    const view = renderLayout();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await vi.waitFor(() => expect(view.store.getState().auth.status).toBe('anonymous'));
    expect(authService.logout).toHaveBeenCalledOnce();
  });
});
