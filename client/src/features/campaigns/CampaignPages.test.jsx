import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import authReducer from '../auth/authSlice.js';
import { campaignsService } from './campaignsService.js';
import { CampaignCreatePage, CampaignDetailPage, CampaignListPage } from './CampaignPages.jsx';

vi.mock('./campaignsService.js', () => ({ campaignsService: {
  list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), archive: vi.fn(),
  listCompanies: vi.fn(), addCompany: vi.fn(), removeCompany: vi.fn(),
} }));
vi.mock('../companies/companiesService.js', () => ({ companiesService: { list: vi.fn() } }));
import { companiesService } from '../companies/companiesService.js';

const campaign = { id: 'campaign-1', name: 'Launch', description: 'Intro', status: 'Active', startDate: '2026-10-01T00:00:00.000Z', endDate: null, isArchived: false };
const pagination = { page: 1, limit: 25, totalItems: 1, totalPages: 1 };

function renderPage(path, element, role = 'Admin') {
  const store = configureStore({ reducer: { auth: authReducer }, preloadedState: { auth: { accessToken: 'test', user: { id: 'user-1', role } } } });
  return render(<Provider store={store}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/campaigns" element={<CampaignListPage />} />
    <Route path="/campaigns/new" element={<CampaignCreatePage />} />
    <Route path="/campaigns/:campaignId" element={<CampaignDetailPage />} />
    <Route path="/done" element={<p>Saved</p>} />
    <Route path="*" element={element} />
  </Routes></MemoryRouter></Provider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  campaignsService.list.mockResolvedValue({ items: [campaign], pagination });
  campaignsService.get.mockResolvedValue(campaign);
  campaignsService.listCompanies.mockResolvedValue({ items: [{ id: 'company-1', name: 'Acme', industry: 'Software', status: 'Prospect', addedAt: '2026-10-01T00:00:00.000Z' }], pagination });
  companiesService.list.mockResolvedValue({ items: [{ id: 'company-1', name: 'Acme' }, { id: 'company-2', name: 'Other Co' }] });
});

describe('Campaign frontend', () => {
  it('loads real campaigns and displays status and pagination; representative sees read-only view', async () => {
    renderPage('/campaigns', null, 'Sales Representative');
    expect(await screen.findByRole('link', { name: 'Launch' })).toBeTruthy();
    expect(screen.getByText('Active', { selector: '.campaign-status' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Create campaign' })).toBeNull();
    expect(campaignsService.list).toHaveBeenCalledWith({ page: 1, limit: 25 });
  });

  it('validates and submits campaign creation fields', async () => {
    campaignsService.create.mockResolvedValue(campaign);
    renderPage('/campaigns/new', <p>Fallback</p>, 'Marketing Manager');
    fireEvent.click(screen.getByRole('button', { name: 'Create campaign' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Campaign name *'), { target: { value: 'Spring Push' } });
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'Draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create campaign' }));
    await waitFor(() => expect(campaignsService.create).toHaveBeenCalledWith(expect.objectContaining({ name: 'Spring Push', status: 'Draft' })));
  });

  it('shows companies and manages an association for a Marketing Manager', async () => {
    campaignsService.addCompany.mockResolvedValue({ id: 'company-2' });
    renderPage('/campaigns/campaign-1', <p>Fallback</p>, 'Marketing Manager');
    expect(await screen.findByRole('link', { name: 'Acme' })).toBeTruthy();
    fireEvent.change(await screen.findByLabelText('Add company'), { target: { value: 'company-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add company' }));
    await waitFor(() => expect(campaignsService.addCompany).toHaveBeenCalledWith('campaign-1', 'company-2'));
    expect(await screen.findByText('Company added to campaign.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
  });
});
