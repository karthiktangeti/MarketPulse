import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import authReducer from '../features/auth/authSlice.js';
import companiesReducer from '../features/companies/companiesSlice.js';
import usersReducer from '../features/users/usersSlice.js';
import { usersService } from '../features/users/usersService.js';
import { companiesService } from '../features/companies/companiesService.js';
import { analyticsService } from '../features/analytics/analyticsService.js';
import * as authService from '../features/auth/authService.js';
import { AppRoutes } from './AppRoutes.jsx';

vi.mock('../features/notifications/notificationSocket.js', () => ({
  connectNotificationSocket: () => () => {},
}));

afterEach(() => vi.restoreAllMocks());

function renderRoutes(path, authenticated, role = 'Admin', passwordChangeRequired = false, status) {
  const store = configureStore({
    reducer: { auth: authReducer, companies: companiesReducer, users: usersReducer },
    preloadedState: {
      auth: authenticated
        ? { accessToken: 'memory-token', passwordChangeRequired, ...(status ? { status } : {}), user: { id: 'user-1', firstName: 'Morgan', lastName: 'User', role } }
        : { accessToken: null, ...(status ? { status } : {}), user: null },
    },
  });
  return render(<Provider store={store}><MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter></Provider>);
}

describe('Company lazy routes', () => {
  it('keeps a direct Company URL protected when unauthenticated', async () => {
    const list = vi.spyOn(companiesService, 'list');
    renderRoutes('/companies', false);
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeTruthy();
    expect(list).not.toHaveBeenCalled();
  });

  it('loads the Company route when a user visits it', async () => {
    const list = vi.spyOn(companiesService, 'list').mockResolvedValue({
      items: [{ id: 'company-1', name: 'Northstar', website: null, industry: null, location: null, companySize: null, status: 'Prospect', assignedTo: null }],
      pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1 },
    });
    vi.spyOn(companiesService, 'eligibleSalesRepresentatives').mockResolvedValue({
      items: [], pagination: { page: 1, limit: 100, totalItems: 0, totalPages: 0 },
    });
    renderRoutes('/companies', true);
    expect(await screen.findByRole('link', { name: 'Northstar' })).toBeTruthy();
    expect(list).toHaveBeenCalled();
  });

  it('loads the analytics dashboard without issuing Company requests', async () => {
    const list = vi.spyOn(companiesService, 'list');
    vi.spyOn(analyticsService, 'dashboard').mockResolvedValue({ totals: { companies: 0, contacts: 0, leads: 0, campaigns: 0 }, companiesByIntent: {}, campaignsByStatus: {}, leadsByStage: {}, tasksByStatus: {}, activityTrends: [], recentActivity: [] });
    renderRoutes('/dashboard', true);
    expect(await screen.findByRole('heading', { name: 'Analytics Dashboard' }, { timeout: 10000 })).toBeTruthy();
    expect(await screen.findByText('Companies by intent')).toBeTruthy();
    expect(list).not.toHaveBeenCalled();
  });
});

describe('Admin user routes and forced password changes', () => {
  it('redirects a non-Admin who directly opens /users', async () => {
    vi.spyOn(analyticsService, 'dashboard').mockResolvedValue({ totals: { companies: 0, contacts: 0, leads: 0, campaigns: 0 }, companiesByIntent: {}, campaignsByStatus: {}, leadsByStage: {}, tasksByStatus: {}, activityTrends: [], recentActivity: [] });
    renderRoutes('/users', true, 'Sales Representative');
    expect(await screen.findByRole('heading', { name: 'Analytics Dashboard' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Users' })).toBeNull();
  });

  it('loads the Admin Users page with server-backed users', async () => {
    vi.spyOn(usersService, 'list').mockResolvedValue({ items: [], pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 } });
    renderRoutes('/users', true, 'Admin');
    expect(await screen.findByRole('heading', { name: 'Users' })).toBeTruthy();
    expect(await screen.findByText('No users found')).toBeTruthy();
  });

  it('forces a restored temporary-password account out of the public demo route', async () => {
    renderRoutes('/demo', true, 'Admin', true);
    expect(await screen.findByRole('heading', { name: 'Change your password' }, { timeout: 10000 })).toBeTruthy();
    expect(screen.queryByText(/See every signal/)).toBeNull();
  });

  it('waits for cookie-session restoration before rendering public routes', () => {
    renderRoutes('/demo', false, 'Admin', false, 'restoring');
    expect(screen.getByRole('status').textContent).toContain('Restoring');
    expect(screen.queryByRole('heading', { name: /home/i })).toBeNull();
  });

  it('blocks public demo after a restoration error and allows anonymous demo access after Retry confirms 401', async () => {
    const currentUser = vi.spyOn(authService, 'getCurrentUser').mockRejectedValueOnce({ status: 401, code: 'UNAUTHORIZED' });
    renderRoutes('/demo', false, 'Admin', false, 'error');

    expect(screen.getByRole('heading', { name: 'Session could not be verified' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Bring your sales work into focus.' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry session check' }));

    expect(await screen.findByRole('heading', { name: 'Bring your sales work into focus.' })).toBeTruthy();
    expect(currentUser).toHaveBeenCalledOnce();
  });
});
