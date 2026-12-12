import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { render, screen, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import authReducer from '../auth/authSlice.js';
import { analyticsService } from './analyticsService.js';
import { DashboardPage } from './DashboardPage.jsx';

afterEach(() => vi.restoreAllMocks());

function renderDashboard(role = 'Admin') {
  const store = configureStore({ reducer: { auth: authReducer }, preloadedState: { auth: { accessToken: 'memory-token', user: { id: 'user-1', firstName: 'A', lastName: 'User', role } } } });
  return render(<Provider store={store}><DashboardPage /></Provider>);
}

const sample = {
  totals: { companies: 12, contacts: 8, leads: 4, campaigns: 2 },
  companiesByIntent: { Low: 5, Medium: 4, High: 3 },
  campaignsByStatus: { Draft: 1, Active: 1, Completed: 0 },
  leadsByStage: { New: 2, Qualified: 2 },
  tasksByStatus: { Pending: 2, Completed: 1 },
  activityTrends: [{ date: '2026-12-08', count: 3 }, { date: '2026-12-09', count: 5 }],
  recentActivity: [{ eventType: 'pricing_page_visit', page: '/pricing', companyName: 'Northstar', occurredAt: '2026-12-09T10:00:00Z' }],
};

describe('Analytics dashboard', () => {
  it('shows loading then renders real dashboard metrics and Activity', async () => {
    let resolve;
    vi.spyOn(analyticsService, 'dashboard').mockReturnValue(new Promise((done) => { resolve = done; }));
    renderDashboard();
    expect(screen.getByRole('status').textContent).toMatch(/Loading analytics/);
    resolve(sample);
    expect(await screen.findByText('12')).toBeTruthy();
    expect(screen.getByText('Northstar')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Daily website Activity trend' })).toBeTruthy();
  });

  it('hides restricted Contact and Lead metrics from Marketing Manager', async () => {
    vi.spyOn(analyticsService, 'dashboard').mockResolvedValue(sample);
    renderDashboard('Marketing Manager');
    expect(await screen.findByText('12')).toBeTruthy();
    expect(screen.queryByText('Contacts')).toBeNull();
    expect(screen.queryByText('Leads')).toBeNull();
    expect(screen.queryByText('Leads by stage')).toBeNull();
    expect(screen.getByText('Campaigns by status')).toBeTruthy();
  });

  it('reports an error and retries with the selected date range', async () => {
    const request = vi.spyOn(analyticsService, 'dashboard').mockRejectedValueOnce(new Error('internal detail')).mockResolvedValueOnce(sample);
    renderDashboard();
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Northstar')).toBeTruthy();
    expect(request).toHaveBeenLastCalledWith(30);
    expect(screen.queryByText('internal detail')).toBeNull();
  });

  it('reloads with a changed date filter and shows empty states', async () => {
    const request = vi.spyOn(analyticsService, 'dashboard').mockResolvedValue({ ...sample, activityTrends: [{ date: '2026-12-09', count: 0 }], recentActivity: [] });
    renderDashboard();
    await screen.findByText('Companies by intent');
    fireEvent.change(screen.getByRole('combobox', { name: 'Activity period' }), { target: { value: '7' } });
    await screen.findByText('No recent Activity.');
    expect(request).toHaveBeenLastCalledWith(7);
  });
});
