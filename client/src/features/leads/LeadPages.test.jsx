import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import authReducer, { setCredentials } from '../auth/authSlice.js';
import companiesReducer from '../companies/companiesSlice.js';
import { companiesService } from '../companies/companiesService.js';
import leadsReducer from './leadsSlice.js';
import { leadService } from './leadService.js';
import { LeadDetailPage, LeadListPage } from './LeadPages.jsx';

afterEach(() => vi.restoreAllMocks());
function renderPage(Page, role = 'Sales Representative', path = '/', userId = 'u1') {
  const store = configureStore({ reducer: { auth: authReducer, companies: companiesReducer, leads: leadsReducer } });
  store.dispatch(setCredentials({ accessToken: 'memory-token', user: { id: userId, role, firstName: 'Taylor' } }));
  const route = path.includes(':') ? path : path === '/' ? '/' : '/leads/:leadId';
  const entry = path === '/' ? '/' : path;
  return render(<Provider store={store}><MemoryRouter initialEntries={[entry]}><Routes><Route path={route} element={<Page />} /></Routes></MemoryRouter></Provider>);
}
const page = { items: [{ id: 'l1', title: 'Renewal', companyId: 'co1', assignedTo: { id: 'rep1', firstName: 'Rae', lastName: 'S' }, status: 'Qualified', notes: [], estimatedValue: 1500 }], pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1 } };
const lead = { ...page.items[0], createdAt: '2026-01-01T00:00:00Z' };
describe('Lead list and detail behavior', () => {
  it('shows server-filtered Lead rows and role-appropriate create action', async () => {
    const list = vi.spyOn(leadService, 'list').mockResolvedValue(page); vi.spyOn(companiesService, 'list').mockResolvedValue({ items: [], pagination: { page: 1, totalPages: 0 } });
    renderPage(LeadListPage); await screen.findByText('Renewal'); expect(screen.getByRole('button', { name: /add lead/i })).toBeTruthy(); expect(list).toHaveBeenCalledWith(expect.objectContaining({ page: 1, limit: 25 }));
  });
  it('includes archived Companies in Admin and Sales Manager list filters', async () => {
    const companyList = vi.spyOn(companiesService, 'list').mockResolvedValue({ items: [{ id: 'archived', name: 'Archived Co', isArchived: true }], pagination: { page: 1, totalPages: 1 } });
    vi.spyOn(leadService, 'list').mockResolvedValue({ items: [], pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 } });
    renderPage(LeadListPage, 'Admin');
    await screen.findByRole('option', { name: 'Archived Co' });
    expect(companyList).toHaveBeenLastCalledWith(expect.objectContaining({ isArchived: undefined }));
  });
  it('includes archived Companies in the Sales Manager Lead filter', async () => {
    const companyList = vi.spyOn(companiesService, 'list').mockResolvedValue({ items: [{ id: 'archived', name: 'Archived Co' }], pagination: { page: 1, totalPages: 1 } });
    vi.spyOn(leadService, 'list').mockResolvedValue({ items: [], pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 } });
    renderPage(LeadListPage, 'Sales Manager');
    await screen.findByRole('option', { name: 'Archived Co' });
    expect(companyList).toHaveBeenLastCalledWith(expect.objectContaining({ isArchived: undefined }));
  });
  it('keeps the Sales Representative Company filter active-only', async () => {
    const companyList = vi.spyOn(companiesService, 'list').mockResolvedValue({ items: [], pagination: { page: 1, totalPages: 0 } });
    vi.spyOn(leadService, 'list').mockResolvedValue({ items: [], pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 } });
    renderPage(LeadListPage);
    await screen.findByText('No Leads found');
    await waitFor(() => expect(companyList).toHaveBeenCalledWith(expect.objectContaining({ isArchived: false })));
  });
  it('hides edits and note creation for an archived Company', async () => {
    vi.spyOn(leadService, 'get').mockResolvedValue(lead); vi.spyOn(companiesService, 'get').mockResolvedValue({ id: 'co1', name: 'Archived Co', isArchived: true });
    renderPage(LeadDetailPage, 'Sales Manager', '/leads/l1'); await screen.findByText('Archived Company · Lead is read-only while its Company is archived.');
    expect(screen.queryByRole('button', { name: 'Edit Lead' })).toBeNull(); expect(screen.queryByLabelText('Add a note')).toBeNull(); expect(screen.getByText('Archived Co')).toBeTruthy();
  });
  it('appends a note through the approved endpoint and enforces the 100-note UI limit', async () => {
    vi.spyOn(leadService, 'get').mockResolvedValue(lead); vi.spyOn(companiesService, 'get').mockResolvedValue({ id: 'co1', name: 'Active Co', isArchived: false });
    const append = vi.spyOn(leadService, 'appendNote').mockResolvedValue({ note: { text: 'Call scheduled', author: { id: 'u1', firstName: 'Taylor', lastName: '' }, createdAt: '2026-01-02T00:00:00Z' } });
    renderPage(LeadDetailPage, 'Sales Representative', '/leads/l1', 'rep1'); const input = await screen.findByLabelText('Add a note'); fireEvent.change(input, { target: { value: 'Call scheduled' } }); fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(append).toHaveBeenCalledWith('l1', 'Call scheduled')); expect(await screen.findByText('Call scheduled')).toBeTruthy(); expect(screen.getByText((content, element) => element?.tagName === 'P' && element.textContent.includes('1 of 100 notes'))).toBeTruthy();
  });
  it('does not show edit or note controls to a Sales Representative who is not the assignee', async () => {
    vi.spyOn(leadService, 'get').mockResolvedValue(lead); vi.spyOn(companiesService, 'get').mockResolvedValue({ id: 'co1', name: 'Active Co', isArchived: false });
    renderPage(LeadDetailPage, 'Sales Representative', '/leads/l1', 'another-user'); await screen.findByText('Renewal');
    expect(screen.queryByRole('button', { name: 'Edit Lead' })).toBeNull(); expect(screen.queryByLabelText('Add a note')).toBeNull();
  });
  it('allows a manager to assign only from the eligible representative directory', async () => {
    vi.spyOn(leadService, 'get').mockResolvedValue(lead); vi.spyOn(companiesService, 'get').mockResolvedValue({ id: 'co1', name: 'Active Co', isArchived: false });
    vi.spyOn(companiesService, 'eligibleSalesRepresentatives').mockResolvedValue({ items: [{ id: 'rep2', firstName: 'Sam', lastName: 'New' }], pagination: { page: 1, limit: 100, totalItems: 1, totalPages: 1 } });
    const assign = vi.spyOn(leadService, 'assign').mockResolvedValue({ ...lead, assignedTo: { id: 'rep2', firstName: 'Sam', lastName: 'New' } });
    renderPage(LeadDetailPage, 'Sales Manager', '/leads/l1'); const picker = await screen.findByLabelText('Primary sales representative'); await screen.findByRole('option', { name: 'Sam New' }); fireEvent.change(picker, { target: { value: 'rep2' } }); const save = screen.getByRole('button', { name: 'Save assignment' }); await waitFor(() => expect(picker.value).toBe('rep2')); await waitFor(() => expect(save.disabled).toBe(false)); fireEvent.click(save);
    await waitFor(() => expect(assign).toHaveBeenCalledWith('l1', 'rep2'));
  });
  it('shows a conflict response for a Lead note cap without treating it as success', async () => {
    vi.spyOn(leadService, 'get').mockResolvedValue(lead); vi.spyOn(companiesService, 'get').mockResolvedValue({ id: 'co1', name: 'Active Co', isArchived: false });
    vi.spyOn(leadService, 'appendNote').mockRejectedValue({ status: 409, code: 'LEAD_NOTE_LIMIT_REACHED', message: 'Lead has reached the 100-note limit' });
    renderPage(LeadDetailPage, 'Sales Representative', '/leads/l1', 'rep1'); const input = await screen.findByLabelText('Add a note'); fireEvent.change(input, { target: { value: 'overflow' } }); fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    expect(await screen.findByText('This Lead has reached the 100-note limit.')).toBeTruthy(); expect(lead.notes).toHaveLength(0);
  });
});
