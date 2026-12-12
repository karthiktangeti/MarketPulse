import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import authReducer from '../auth/authSlice.js';
import contactsReducer from '../contacts/contactsSlice.js';
import { contactService } from '../contacts/contactService.js';
import leadsReducer from '../leads/leadsSlice.js';
import { leadService } from '../leads/leadService.js';
import companiesReducer from './companiesSlice.js';
import { companiesService } from './companiesService.js';
import { companyDetailsService } from './companyDetailsService.js';
import { CompanyListPage } from './CompanyListPage.jsx';
import { CompanyCreatePage } from './CompanyCreatePage.jsx';
import { CompanyDetailPage } from './CompanyDetailPage.jsx';
import { CompanyEditPage } from './CompanyEditPage.jsx';
import { ROLES } from './roles.js';

const company = {
  id: 'company-1', name: 'Northstar Labs', website: 'https://northstar.test', industry: 'Technology',
  location: { city: 'Pune', country: 'India' }, companySize: 'Medium', status: 'Prospect',
  employeeCount: 42, annualRevenue: 200000, intentScore: 20, intentClassification: 'Low',
  assignedTo: { id: 'rep-1', firstName: 'Avery', lastName: 'Sales' }, createdBy: 'admin-1',
  isArchived: false, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z',
};
const page = (items = [company], pagination = {}) => ({
  items,
  pagination: { page: 1, limit: 25, totalItems: items.length, totalPages: 1, ...pagination },
});

let listSpy;
let getSpy;
let createSpy;
let updateSpy;
let assignSpy;
let archiveSpy;
let repsSpy;
let contactListSpy;
let contactCreateSpy;
let leadListSpy;
let activityListSpy;

function renderAt(path, { role = ROLES.ADMIN, initialState } = {}) {
  const store = configureStore({
    reducer: { auth: authReducer, companies: companiesReducer, contacts: contactsReducer, leads: leadsReducer },
    preloadedState: {
      auth: { accessToken: 'test-token', user: { id: 'user-1', firstName: 'Morgan', lastName: 'User', role } },
      ...initialState,
    },
  });
  return {
    store,
    ...render(
      <Provider store={store}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/companies" element={<CompanyListPage />} />
            <Route path="/companies/new" element={<CompanyCreatePage />} />
            <Route path="/companies/new-company" element={<p>Company detail route</p>} />
            <Route path="/companies/:companyId/edit" element={<CompanyEditPage />} />
            <Route path="/companies/:companyId" element={<CompanyDetailPage />} />
            <Route path="*" element={<p>Reached {window.location.pathname}</p>} />
          </Routes>
        </MemoryRouter>
      </Provider>,
    ),
  };
}

beforeEach(() => {
  listSpy = vi.spyOn(companiesService, 'list').mockResolvedValue(page());
  getSpy = vi.spyOn(companiesService, 'get').mockResolvedValue(company);
  createSpy = vi.spyOn(companiesService, 'create').mockResolvedValue(company);
  updateSpy = vi.spyOn(companiesService, 'update').mockResolvedValue(company);
  assignSpy = vi.spyOn(companiesService, 'assign').mockResolvedValue(company);
  archiveSpy = vi.spyOn(companiesService, 'archive').mockResolvedValue({ ...company, isArchived: true });
  repsSpy = vi.spyOn(companiesService, 'eligibleSalesRepresentatives').mockResolvedValue({
    items: [{ id: 'rep-1', firstName: 'Avery', lastName: 'Sales' }, { id: 'rep-2', firstName: 'Blair', lastName: 'Smith' }],
    pagination: { page: 1, limit: 100, totalItems: 2, totalPages: 1 },
  });
  contactListSpy = vi.spyOn(contactService, 'list').mockResolvedValue({ items: [], pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 } });
  contactCreateSpy = vi.spyOn(contactService, 'create').mockResolvedValue({ id: 'contact-new', firstName: 'Taylor', lastName: 'Ng', companyId: 'company-1' });
  leadListSpy = vi.spyOn(leadService, 'list').mockResolvedValue({ items: [], pagination: { page: 1, limit: 10, totalItems: 0, totalPages: 0 } });
  activityListSpy = vi.spyOn(companyDetailsService, 'listActivity').mockResolvedValue({ items: [], pagination: { page: 1, limit: 100, totalItems: 0, totalPages: 0 } });
});

afterEach(() => vi.restoreAllMocks());

describe('Company list', () => {
  it('renders companies, searches, filters, sorts, and moves between pages', async () => {
    listSpy.mockResolvedValue(page([company], { totalItems: 30, totalPages: 2 }));
    renderAt('/companies');
    expect(await screen.findByRole('link', { name: 'Northstar Labs' })).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search companies' }), { target: { value: 'north' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'north' })));
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter by status' }), { target: { value: 'Customer' } });
    await waitFor(() => expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'Customer', search: 'north' })));
    fireEvent.change(screen.getByRole('combobox', { name: 'Sort companies by' }), { target: { value: 'name' } });
    await waitFor(() => expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sortBy: 'name' })));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));
  });

  it('renders only the API-provided buying-intent score and band, with a safe missing-score state', async () => {
    listSpy.mockResolvedValue(page([{ ...company, intentScore: 70, intentClassification: 'High' }]));
    const view = renderAt('/companies');
    const score = await screen.findByText('70');
    expect(score.closest('.intent-score')?.textContent).toContain('High');

    listSpy.mockResolvedValue(page([{ ...company, intentScore: null, intentClassification: null }]));
    view.unmount();
    renderAt('/companies');
    expect(await screen.findByText('Not scored')).toBeTruthy();
  });

  it('paginates the representative filter so names beyond the first 100 can be selected', async () => {
    repsSpy.mockResolvedValueOnce({
      items: [{ id: 'rep-1', firstName: 'Avery', lastName: 'Sales' }],
      pagination: { page: 1, limit: 100, totalItems: 101, totalPages: 2 },
    }).mockResolvedValueOnce({
      items: [{ id: 'rep-101', firstName: 'Zuri', lastName: 'Sales' }],
      pagination: { page: 2, limit: 100, totalItems: 101, totalPages: 2 },
    });
    renderAt('/companies');
    const selector = await screen.findByRole('combobox', { name: 'Filter by representative' });
    fireEvent.click(await screen.findByRole('button', { name: 'Next representative page' }));
    expect(await screen.findByRole('option', { name: 'Zuri Sales' })).toBeTruthy();
    fireEvent.change(selector, { target: { value: 'rep-101' } });
    await waitFor(() => expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ assignedTo: 'rep-101' })));
    expect(repsSpy).toHaveBeenLastCalledWith({ page: 2, limit: 100 });
  });

  it('shows representative-filter loading errors, retry, and an empty directory state', async () => {
    repsSpy.mockRejectedValueOnce({ status: 503, code: 'DOWN', message: 'Representatives unavailable.' })
      .mockResolvedValueOnce({ items: [], pagination: { page: 1, limit: 100, totalItems: 0, totalPages: 0 } });
    renderAt('/companies');
    expect(await screen.findByText('Representatives unavailable.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('No active Sales Representatives are available.')).toBeTruthy();
  });

  it('shows loading, empty, and error/retry states', async () => {
    let resolveList;
    listSpy.mockReturnValueOnce(new Promise((resolve) => { resolveList = resolve; }));
    const loading = renderAt('/companies');
    expect(screen.getByText('Loading companies…')).toBeTruthy();
    await act(async () => { resolveList(page([])); });
    expect(await screen.findByText('No companies yet')).toBeTruthy();
    loading.unmount();

    listSpy.mockRejectedValueOnce({ status: 503, code: 'DOWN', message: 'Service unavailable.' }).mockResolvedValueOnce(page([]));
    renderAt('/companies');
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No companies yet')).toBeTruthy();
  });

  it.each([
    [ROLES.ADMIN, true, true, true],
    [ROLES.SALES_MANAGER, true, true, true],
    [ROLES.SALES_REPRESENTATIVE, true, false, true],
    [ROLES.MARKETING_MANAGER, false, false, false],
  ])('shows list controls for %s according to role', async (role, canCreate, canManage, showsOwnership) => {
    if (role === ROLES.MARKETING_MANAGER) {
      listSpy.mockResolvedValue(page([{ id: 'm1', name: 'Market Co', website: null, industry: null, location: null, companySize: null, status: 'Prospect' }]));
    }
    renderAt('/companies', { role });
    await screen.findByRole('heading', { name: 'Companies' });
    if (canCreate) expect(screen.getByRole('button', { name: /Add company/ })).toBeTruthy();
    else expect(screen.queryByRole('button', { name: /Add company/ })).toBeNull();
    expect(Boolean(screen.queryByRole('combobox', { name: 'Filter by archive status' }))).toBe(canManage);
    expect(Boolean(screen.queryByRole('combobox', { name: 'Filter by representative' }))).toBe(canManage);
    expect(Boolean(screen.queryByRole('columnheader', { name: 'Representative' }))).toBe(showsOwnership);
    if (role === ROLES.MARKETING_MANAGER) {
      await screen.findByRole('link', { name: 'Market Co' });
      expect(repsSpy).not.toHaveBeenCalled();
    }
  });
});

describe('Company forms', () => {
  it('validates required name and website protocol before create', async () => {
    renderAt('/companies/new');
    fireEvent.click(screen.getByRole('button', { name: 'Create company' }));
    expect(await screen.findByText('Company name is required.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Company name *'), { target: { value: 'Northstar' } });
    fireEvent.change(screen.getByLabelText('Website'), { target: { value: 'ftp://invalid.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create company' }));
    expect(await screen.findByText('Enter an absolute HTTP or HTTPS URL without credentials.')).toBeTruthy();
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('creates a company using only allowed fields and navigates to its detail', async () => {
    createSpy.mockResolvedValue({ ...company, id: 'new-company' });
    renderAt('/companies/new', { role: ROLES.SALES_REPRESENTATIVE });
    fireEvent.change(screen.getByLabelText('Company name *'), { target: { value: '  New Account  ' } });
    fireEvent.change(screen.getByLabelText('Website'), { target: { value: 'https://new.example/path?q=1#section' } });
    fireEvent.change(screen.getByLabelText('Industry'), { target: { value: ' Software ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create company' }));
    await waitFor(() => expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({ name: 'New Account', website: 'https://new.example/path?q=1#section', industry: 'Software' })));
    expect(createSpy.mock.calls[0][0]).not.toHaveProperty('assignedTo');
    expect(createSpy.mock.calls[0][0]).not.toHaveProperty('createdBy');
    expect(await screen.findByText('Company detail route')).toBeTruthy();
  });

  it('edits with a partial PATCH payload and preserves untouched values', async () => {
    renderAt('/companies/company-1/edit');
    fireEvent.change(await screen.findByLabelText('Company name *'), { target: { value: 'Northstar Updated' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateSpy).toHaveBeenCalledWith('company-1', { name: 'Northstar Updated' }));
  });
});

describe('Company detail and management actions', () => {
  it('renders detail fields from the API DTO', async () => {
    renderAt('/companies/company-1');
    expect(await screen.findByRole('heading', { name: 'Northstar Labs' })).toBeTruthy();
    expect(screen.getByText('Technology')).toBeTruthy();
    expect(screen.getByText('20').closest('.intent-detail-number')?.textContent).toContain('/ 100');
    expect(screen.getByRole('progressbar', { name: 'Buying intent score' }).getAttribute('aria-valuenow')).toBe('20');
    expect(screen.getAllByText('Avery Sales').length).toBeGreaterThan(0);
    expect(getSpy).toHaveBeenCalledWith('company-1');
  });

  it('loads only selected-company contacts and renders available fields and contact actions', async () => {
    contactListSpy.mockResolvedValue({
      items: [
        { id: 'contact-1', companyId: 'company-1', firstName: 'Ari', lastName: 'Chen', email: 'ari@example.test', phone: '+1-555-0100', designation: 'Buyer' },
        { id: 'contact-other', companyId: 'company-2', firstName: 'Other', lastName: 'Account', email: 'other@example.test' },
      ],
      pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1 },
    });
    renderAt('/companies/company-1');
    expect(await screen.findByRole('link', { name: 'Ari Chen' })).toBeTruthy();
    expect(screen.queryByText('Other Account')).toBeNull();
    expect(screen.getByRole('link', { name: 'ari@example.test' }).getAttribute('href')).toBe('mailto:ari@example.test');
    expect(screen.getByRole('link', { name: '+1-555-0100' }).getAttribute('href')).toBe('tel:+1-555-0100');
    expect(contactListSpy).toHaveBeenCalledWith({ companyId: 'company-1', page: 1, limit: 25, sortBy: 'firstName', sortOrder: 'asc' }, ROLES.ADMIN);
  });

  it('loads related Leads with a Company filter and omits results for another Company', async () => {
    leadListSpy.mockResolvedValue({
      items: [
        { id: 'lead-1', companyId: 'company-1', title: 'Renewal opportunity', status: 'Qualified', estimatedValue: 12000, assignedTo: { id: 'rep-1', firstName: 'Avery', lastName: 'Sales' }, notes: [] },
        { id: 'lead-other', companyId: 'company-2', title: 'Unrelated opportunity', status: 'New', notes: [] },
      ],
      pagination: { page: 1, limit: 10, totalItems: 1, totalPages: 1 },
    });
    renderAt('/companies/company-1');
    expect(await screen.findByRole('link', { name: 'Renewal opportunity' })).toBeTruthy();
    expect(screen.queryByText('Unrelated opportunity')).toBeNull();
    expect(leadListSpy).toHaveBeenCalledWith({ companyId: 'company-1', page: 1, limit: 10, sortBy: 'updatedAt', sortOrder: 'desc' });
  });

  it('keeps Marketing Manager contact and Company response restrictions visible in the detail page', async () => {
    const restrictedCompany = { id: 'company-1', name: 'Northstar Labs', website: 'https://northstar.test', industry: 'Technology', location: null, companySize: 'Medium', status: 'Prospect' };
    getSpy.mockResolvedValue(restrictedCompany);
    contactListSpy.mockResolvedValue({ items: [{ id: 'contact-1', companyId: 'company-1', firstName: 'Ari', lastName: 'Chen', email: 'ari@example.test', designation: 'Buyer' }], pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1 } });
    renderAt('/companies/company-1', { role: ROLES.MARKETING_MANAGER });
    expect(await screen.findByRole('link', { name: 'Ari Chen' })).toBeTruthy();
    expect(screen.queryByText('Buying intent')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add contact +' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Phone' })).toBeNull();
    expect(leadListSpy).not.toHaveBeenCalled();
  });

  it('does not offer contact creation for an archived Company', async () => {
    getSpy.mockResolvedValue({ ...company, isArchived: true });
    renderAt('/companies/company-1');
    expect(await screen.findByText(/Archived company/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add contact +' })).toBeNull();
  });

  it('adds a contact through the existing workflow with the selected Company fixed', async () => {
    renderAt('/companies/company-1');
    fireEvent.click(await screen.findByRole('button', { name: 'Add contact +' }));
    expect(screen.getByText('This contact will be added to the selected company.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('First name *'), { target: { value: 'Taylor' } });
    fireEvent.change(screen.getByLabelText('Last name *'), { target: { value: 'Ng' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'taylor@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create contact' }));
    await waitFor(() => expect(contactCreateSpy).toHaveBeenCalledWith(expect.objectContaining({
      firstName: 'Taylor', lastName: 'Ng', email: 'taylor@example.test', companyId: 'company-1',
    }), ROLES.ADMIN));
    expect(await screen.findByText('Contact added to this company.')).toBeTruthy();
  });

  it('builds activity contribution bars from returned Company events, not score history', async () => {
    activityListSpy.mockResolvedValue({
      items: [
        { companyId: 'company-1', eventType: 'pricing_page_visit', page: '/pricing', occurredAt: '2026-12-09T10:00:00.000Z' },
        { companyId: 'company-1', eventType: 'pricing_page_visit', page: '/pricing', occurredAt: '2026-12-09T10:01:00.000Z' },
        { companyId: 'company-1', eventType: 'homepage_visit', page: '/', occurredAt: '2026-12-09T10:02:00.000Z' },
        { companyId: 'company-2', eventType: 'contact_form_submission', page: '/contact', occurredAt: '2026-12-09T10:03:00.000Z' },
      ], pagination: { page: 1, limit: 100, totalItems: 3, totalPages: 1 },
    });
    renderAt('/companies/company-1');
    expect(await screen.findByText('Activity contribution by event type')).toBeTruthy();
    const pricingRow = screen.getByText('Pricing page visit').closest('.activity-contribution-row');
    expect(pricingRow.textContent).toContain('2 events × 20');
    expect(pricingRow.textContent).toContain('40');
    const homeRow = screen.getByText('Homepage visit').closest('.activity-contribution-row');
    expect(homeRow.textContent).toContain('1 event × 5');
    expect(homeRow.textContent).toContain('5');
    expect(screen.getByText('Contact form submission').closest('.activity-contribution-row').textContent).toContain('0 events × 30');
    expect(activityListSpy).toHaveBeenCalledWith({ companyId: 'company-1', page: 1, limit: 100, sortBy: 'occurredAt', sortOrder: 'desc' });
  });

  it('shows activity loading and empty states when no Company activity exists', async () => {
    let resolveActivity;
    activityListSpy.mockReturnValueOnce(new Promise((resolve) => { resolveActivity = resolve; }));
    renderAt('/companies/company-1');
    expect(await screen.findByText('Loading website activity…')).toBeTruthy();
    await act(async () => resolveActivity({ items: [], pagination: { page: 1, limit: 100, totalItems: 0, totalPages: 0 } }));
    expect(await screen.findByText('No website activity yet')).toBeTruthy();
    expect(screen.getByText('No contacts for this company')).toBeTruthy();
    expect(screen.getByText('No Leads for this company')).toBeTruthy();
  });

  it('renders a graceful unscored state when the Company DTO omits intent values', async () => {
    getSpy.mockResolvedValue({ ...company, intentScore: undefined, intentClassification: undefined });
    renderAt('/companies/company-1');
    expect(await screen.findByText('Not scored')).toBeTruthy();
  });

  it('supports assignment, reassignment, and explicit unassignment', async () => {
    renderAt('/companies/company-1');
    const selector = await screen.findByLabelText('Primary sales representative');
    fireEvent.change(selector, { target: { value: 'rep-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save assignment' }));
    await waitFor(() => expect(assignSpy).toHaveBeenCalledWith('company-1', 'rep-2'));
    fireEvent.change(selector, { target: { value: '__unassigned__' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save assignment' }));
    await waitFor(() => expect(assignSpy).toHaveBeenLastCalledWith('company-1', null));
    expect(repsSpy).toHaveBeenCalledWith({ page: 1, limit: 100 });
  });

  it('supports paginating eligible representatives in the assignment selector', async () => {
    repsSpy.mockResolvedValueOnce({
      items: [{ id: 'rep-1', firstName: 'Avery', lastName: 'Sales' }],
      pagination: { page: 1, limit: 100, totalItems: 101, totalPages: 2 },
    }).mockResolvedValueOnce({
      items: [{ id: 'rep-101', firstName: 'Zuri', lastName: 'Sales' }],
      pagination: { page: 2, limit: 100, totalItems: 101, totalPages: 2 },
    });
    renderAt('/companies/company-1');
    await screen.findByLabelText('Primary sales representative');
    fireEvent.click(await screen.findByRole('button', { name: 'More names' }));
    await waitFor(() => expect(repsSpy).toHaveBeenLastCalledWith({ page: 2, limit: 100 }));
    expect(await screen.findByRole('option', { name: 'Zuri Sales' })).toBeTruthy();
  });

  it('confirms archive and only calls the archive API after approval', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderAt('/companies/company-1');
    fireEvent.click(await screen.findByRole('button', { name: 'Archive' }));
    expect(confirm).toHaveBeenCalled();
    expect(archiveSpy).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(archiveSpy).toHaveBeenCalledWith('company-1'));
    expect(await screen.findByRole('heading', { name: 'Companies' })).toBeTruthy();
  });

  it('renders only the Marketing Manager DTO and hides all mutation and ownership controls', async () => {
    const restricted = { id: 'm1', name: 'Market Co', website: 'https://market.test', industry: 'Retail', location: { country: 'US' }, companySize: 'Small', status: 'Customer' };
    getSpy.mockResolvedValue(restricted);
    renderAt('/companies/m1', { role: ROLES.MARKETING_MANAGER });
    expect(await screen.findByRole('heading', { name: 'Market Co' })).toBeTruthy();
    expect(screen.getByText('Retail')).toBeTruthy();
    expect(screen.queryByText('Primary representative')).toBeNull();
    expect(screen.queryByText('Intent score')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Edit company' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Archive' })).toBeNull();
    expect(repsSpy).not.toHaveBeenCalled();
  });

  it.each([
    [ROLES.ADMIN, true, true],
    [ROLES.SALES_MANAGER, true, true],
    [ROLES.SALES_REPRESENTATIVE, true, false],
    [ROLES.MARKETING_MANAGER, false, false],
  ])('shows detail actions for %s', async (role, canEdit, canAssign) => {
    const response = role === ROLES.MARKETING_MANAGER
      ? { id: 'company-1', name: 'Northstar Labs', website: null, industry: null, location: null, companySize: null, status: 'Prospect' }
      : company;
    getSpy.mockResolvedValue(response);
    renderAt('/companies/company-1', { role });
    await screen.findByRole('heading', { name: 'Northstar Labs' });
    expect(Boolean(screen.queryByRole('link', { name: 'Edit company' }))).toBe(canEdit);
    expect(Boolean(screen.queryByLabelText('Primary sales representative'))).toBe(canAssign);
    expect(Boolean(screen.queryByRole('button', { name: 'Archive' }))).toBe(canAssign);
  });
});
