import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import authReducer, { setCredentials } from '../auth/authSlice.js';
import companiesReducer from '../companies/companiesSlice.js';
import { companiesService } from '../companies/companiesService.js';
import { contactService } from './contactService.js';
import contactsReducer from './contactsSlice.js';
import { ContactDetailPage, ContactListPage } from './ContactPages.jsx';

afterEach(() => vi.restoreAllMocks());
function renderList(role) {
  const store = configureStore({ reducer: { auth: authReducer, companies: companiesReducer, contacts: contactsReducer } });
  store.dispatch(setCredentials({ accessToken: 'memory-token', user: { id: 'u1', role, firstName: 'Taylor' } }));
  return render(<Provider store={store}><MemoryRouter><ContactListPage /></MemoryRouter></Provider>);
}
function renderDetail(role) {
  const store = configureStore({ reducer: { auth: authReducer, companies: companiesReducer, contacts: contactsReducer } });
  store.dispatch(setCredentials({ accessToken: 'memory-token', user: { id: 'u1', role } }));
  return render(<Provider store={store}><MemoryRouter initialEntries={['/contacts/c1']}><Routes><Route path="/contacts/:contactId" element={<ContactDetailPage/>}/></Routes></MemoryRouter></Provider>);
}
const page = { items: [{ id: 'c1', firstName: 'Ava', lastName: 'Ng', email: 'ava@example.test', phone: '555-secret', designation: 'VP', companyId: 'co1' }], pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1 } };
describe('Contact list role behavior', () => {
  it('shows the restricted Marketing Manager list and no create/phone control', async () => {
    vi.spyOn(contactService, 'list').mockResolvedValue(page); vi.spyOn(companiesService, 'list').mockResolvedValue({ items: [], pagination: { page: 1, totalPages: 0 } });
    renderList('Marketing Manager'); await screen.findByText('Ava Ng');
    expect(companiesService.list).toHaveBeenCalledWith(expect.objectContaining({ isArchived: false }));
    expect(screen.queryByRole('button', { name: /add contact/i })).toBeNull(); expect(screen.queryByText('555-secret')).toBeNull(); expect(screen.getByText('ava@example.test')).toBeTruthy();
  });
  it('lets a Sales Representative start creation and sends server search and pagination filters', async () => {
    const list = vi.spyOn(contactService, 'list').mockResolvedValue({ items: [], pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 } }); vi.spyOn(companiesService, 'list').mockResolvedValue({ items: [], pagination: { page: 1, totalPages: 0 } });
    renderList('Sales Representative'); await screen.findByText('No contacts found'); expect(screen.getByRole('button', { name: /add contact/i })).toBeTruthy();
    const searchInput = screen.getByLabelText('Search contacts'); fireEvent.change(searchInput, { target: { value: 'Nia' } }); fireEvent.submit(searchInput.closest('form'));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(list.mock.calls[1][0]).toMatchObject({ search: 'Nia', page: 1, limit: 25 });
  });
  it('includes archived Companies in manager list filters but not representative filters', async () => {
    const companyList = vi.spyOn(companiesService, 'list').mockResolvedValue({ items: [{ id: 'archived', name: 'Archived Co', isArchived: true }], pagination: { page: 1, totalPages: 1 } });
    vi.spyOn(contactService, 'list').mockResolvedValue({ items: [], pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 } });
    renderList('Sales Manager');
    await screen.findByRole('option', { name: 'Archived Co' });
    expect(companyList).toHaveBeenLastCalledWith(expect.objectContaining({ isArchived: undefined }));
  });
  it('includes archived Companies in the Admin Contact filter', async () => {
    const companyList = vi.spyOn(companiesService, 'list').mockResolvedValue({ items: [{ id: 'archived', name: 'Archived Co' }], pagination: { page: 1, totalPages: 1 } });
    vi.spyOn(contactService, 'list').mockResolvedValue({ items: [], pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 } });
    renderList('Admin');
    await screen.findByRole('option', { name: 'Archived Co' });
    expect(companyList).toHaveBeenLastCalledWith(expect.objectContaining({ isArchived: undefined }));
  });
  it('keeps the Sales Representative Company filter active-only', async () => {
    const companyList = vi.spyOn(companiesService, 'list').mockResolvedValue({ items: [], pagination: { page: 1, totalPages: 0 } });
    vi.spyOn(contactService, 'list').mockResolvedValue({ items: [], pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 } });
    renderList('Sales Representative');
    await screen.findByText('No contacts found');
    await waitFor(() => expect(companyList).toHaveBeenCalledWith(expect.objectContaining({ isArchived: false })));
  });
  it('keeps Contacts for archived Companies read-only for managers', async () => {
    vi.spyOn(contactService, 'get').mockResolvedValue(page.items[0]); vi.spyOn(companiesService, 'get').mockResolvedValue({ id: 'co1', name: 'Archived Co', isArchived: true });
    renderDetail('Sales Manager'); await screen.findByText(/Archived Company/); expect(screen.queryByRole('button', { name: 'Edit contact' })).toBeNull(); expect(screen.getByText('Archived Co')).toBeTruthy();
  });
});
