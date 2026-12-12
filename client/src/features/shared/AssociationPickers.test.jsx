import { configureStore } from '@reduxjs/toolkit';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import authReducer, { setCredentials } from '../auth/authSlice.js';
import companiesReducer from '../companies/companiesSlice.js';
import { companiesService } from '../companies/companiesService.js';
import { contactService } from '../contacts/contactService.js';
import { AccessibleCompanyPicker, AssigneePicker, ContactPicker } from './AssociationPickers.jsx';

afterEach(() => vi.restoreAllMocks());
function makeStore() {
  const store = configureStore({ reducer: { auth: authReducer, companies: companiesReducer } });
  store.dispatch(setCredentials({ accessToken: 'first', user: { id: 'first-user', role: 'Admin' } }));
  return store;
}
function renderWithStore(node, store = makeStore()) { const view = render(<Provider store={store}>{node}</Provider>); return { ...view, store }; }
function ControlledPicker({ Component, ...props }) {
  const [value, setValue] = useState(props.initialValue || '');
  return <Component {...props} value={value} onChange={setValue}/>;
}
function deferred() { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; }
describe('bounded association selectors', () => {
  it('searches and pages accessible active Companies through the existing API', async () => {
    const list = vi.spyOn(companiesService, 'list').mockResolvedValue({ items: [{ id: 'co1', name: 'Active Co' }], pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1 } }); const change = vi.fn();
    renderWithStore(<AccessibleCompanyPicker value="" onChange={change} required/>); await screen.findByRole('option', { name: 'Active Co' });
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ page: 1, limit: 25, isArchived: false })); fireEvent.change(screen.getByLabelText('Company *'), { target: { value: 'co1' } }); expect(change).toHaveBeenCalledWith('co1');
  });
  it('constrains Contact choices to the selected Company and bounds page size', async () => {
    const list = vi.spyOn(contactService, 'list').mockResolvedValue({ items: [{ id: 'ct1', firstName: 'Ava', lastName: 'Ng' }], pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1 } }); const change = vi.fn();
    renderWithStore(<ContactPicker companyId="co1" value="" onChange={change}/>); await screen.findByRole('option', { name: 'Ava Ng' });
    expect(list).toHaveBeenCalledWith({ companyId: 'co1', page: 1, limit: 25, sortBy: 'firstName', sortOrder: 'asc' }); fireEvent.change(screen.getByLabelText('Contact (optional)'), { target: { value: 'ct1' } }); expect(change).toHaveBeenCalledWith('ct1');
  });
  it('uses only the eligible representative directory with bounded pagination', async () => {
    const list = vi.spyOn(companiesService, 'eligibleSalesRepresentatives').mockResolvedValue({ items: [{ id: 'rep1', firstName: 'Rae', lastName: 'One' }], pagination: { page: 1, limit: 100, totalItems: 1, totalPages: 1 } });
    renderWithStore(<AssigneePicker required value="" onChange={() => {}}/>); await screen.findByRole('option', { name: 'Rae One' }); await waitFor(() => expect(list).toHaveBeenCalledWith({ page: 1, limit: 100 }));
  });

  it('shows archived Companies to Admin/Manager filters but keeps representative filters active-only', async () => {
    const list = vi.spyOn(companiesService, 'list').mockResolvedValue({ items: [{ id: 'archived', name: 'Archived Co' }], pagination: { page: 1, totalPages: 1 } });
    const { rerender } = renderWithStore(<AccessibleCompanyPicker label="Filter by company" value="" onChange={() => {}} includeArchived/>);
    await screen.findByRole('option', { name: 'Archived Co' });
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ isArchived: undefined }));
    rerender(<Provider store={makeStore()}><AccessibleCompanyPicker label="Filter by company" value="" onChange={() => {}}/></Provider>);
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ isArchived: false })));
  });

  it('clears Company options, selection, query, and pending results on a credential change', async () => {
    const stale = deferred(); const replacement = deferred();
    const list = vi.spyOn(companiesService, 'list')
      .mockResolvedValueOnce({ items: [{ id: 'old-company', name: 'Old Company' }], pagination: { page: 1, totalPages: 2 } })
      .mockReturnValueOnce(stale.promise).mockReturnValueOnce(replacement.promise);
    const store = makeStore();
    renderWithStore(<ControlledPicker Component={AccessibleCompanyPicker} label="Company" initialValue=""/>, store);
    const select = await screen.findByLabelText('Company');
    fireEvent.change(select, { target: { value: 'old-company' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    act(() => store.dispatch(setCredentials({ accessToken: 'second', user: { id: 'second-user', role: 'Admin' } })));
    expect(screen.queryByRole('option', { name: 'Old Company' })).toBeNull();
    expect(select.value).toBe('');
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3));
    stale.resolve({ items: [{ id: 'stale-company', name: 'Stale Company' }], pagination: { page: 2, totalPages: 2 } });
    await waitFor(() => expect(screen.queryByRole('option', { name: 'Stale Company' })).toBeNull());
    replacement.resolve({ items: [{ id: 'new-company', name: 'New Company' }], pagination: { page: 1, totalPages: 1 } });
    expect(await screen.findByRole('option', { name: 'New Company' })).toBeTruthy();
  });

  it('clears Contact options and selection on a credential change and ignores the prior request', async () => {
    const stale = deferred(); const replacement = deferred();
    const list = vi.spyOn(contactService, 'list')
      .mockResolvedValueOnce({ items: [{ id: 'old-contact', firstName: 'Old', lastName: 'Contact' }], pagination: { page: 1, totalPages: 2 } })
      .mockReturnValueOnce(stale.promise).mockReturnValueOnce(replacement.promise);
    const store = makeStore();
    renderWithStore(<ControlledPicker Component={ContactPicker} companyId="company" initialValue=""/>, store);
    const select = await screen.findByLabelText('Contact (optional)');
    fireEvent.change(select, { target: { value: 'old-contact' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    act(() => store.dispatch(setCredentials({ accessToken: 'second', user: { id: 'second-user', role: 'Admin' } })));
    expect(screen.queryByRole('option', { name: 'Old Contact' })).toBeNull();
    expect(select.value).toBe('');
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3));
    stale.resolve({ items: [{ id: 'stale-contact', firstName: 'Stale', lastName: 'Contact' }], pagination: { page: 2, totalPages: 2 } });
    await waitFor(() => expect(screen.queryByRole('option', { name: 'Stale Contact' })).toBeNull());
    replacement.resolve({ items: [{ id: 'new-contact', firstName: 'New', lastName: 'Contact' }], pagination: { page: 1, totalPages: 1 } });
    expect(await screen.findByRole('option', { name: 'New Contact' })).toBeTruthy();
  });

  it('clears representative options and selection on a credential change and ignores the prior request', async () => {
    const stale = deferred(); const replacement = deferred();
    const list = vi.spyOn(companiesService, 'eligibleSalesRepresentatives')
      .mockResolvedValueOnce({ items: [{ id: 'old-rep', firstName: 'Old', lastName: 'Rep' }], pagination: { page: 1, totalPages: 2 } })
      .mockReturnValueOnce(stale.promise).mockReturnValueOnce(replacement.promise);
    const store = makeStore();
    renderWithStore(<ControlledPicker Component={AssigneePicker} initialValue=""/>, store);
    const select = await screen.findByLabelText('Primary sales representative');
    fireEvent.change(select, { target: { value: 'old-rep' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    act(() => store.dispatch(setCredentials({ accessToken: 'second', user: { id: 'second-user', role: 'Admin' } })));
    expect(screen.queryByRole('option', { name: 'Old Rep' })).toBeNull();
    expect(select.value).toBe('');
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3));
    stale.resolve({ items: [{ id: 'stale-rep', firstName: 'Stale', lastName: 'Rep' }], pagination: { page: 2, totalPages: 2 } });
    await waitFor(() => expect(screen.queryByRole('option', { name: 'Stale Rep' })).toBeNull());
    replacement.resolve({ items: [{ id: 'new-rep', firstName: 'New', lastName: 'Rep' }], pagination: { page: 1, totalPages: 1 } });
    expect(await screen.findByRole('option', { name: 'New Rep' })).toBeTruthy();
  });
});
