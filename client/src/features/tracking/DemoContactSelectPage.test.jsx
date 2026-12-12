import { configureStore } from '@reduxjs/toolkit';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const dependencies = vi.hoisted(() => ({
  contactList: vi.fn(),
  companyGet: vi.fn(),
  prepare: vi.fn(),
}));

vi.mock('../contacts/contactService.js', () => ({ contactService: { list: dependencies.contactList } }));
vi.mock('../companies/companiesService.js', () => ({ companiesService: { get: dependencies.companyGet } }));
vi.mock('./trackingClient.js', () => ({ trackingClient: { prepareContactDemo: dependencies.prepare } }));

import authReducer from '../auth/authSlice.js';
import contactsReducer from '../contacts/contactsSlice.js';
import { DemoContactSelectPage } from './DemoContactSelectPage.jsx';

function renderAt(role = 'Admin') {
  const store = configureStore({ reducer: { auth: authReducer, contacts: contactsReducer }, preloadedState: { auth: { accessToken: 'memory-token', user: { id: 'user-1', firstName: 'Morgan', lastName: 'User', role } } } });
  return render(<Provider store={store}><MemoryRouter initialEntries={['/website-demo']}><Routes><Route path="/website-demo" element={<DemoContactSelectPage />} /><Route path="/demo" element={<DemoDestination />} /><Route path="/dashboard" element={<p>Dashboard</p>} /></Routes></MemoryRouter></Provider>);
}

function DemoDestination() {
  const location = useLocation();
  return <p>Demo for {location.state?.contactName || 'selected contact'}</p>;
}

beforeEach(() => {
  dependencies.contactList.mockResolvedValue({ items: [{ id: 'contact-1', firstName: 'Ari', lastName: 'Chen', email: 'ari@example.test', companyId: 'company-1' }], pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1 } });
  dependencies.companyGet.mockResolvedValue({ id: 'company-1', name: 'Northstar Labs', isArchived: false });
  dependencies.prepare.mockResolvedValue(true);
});

afterEach(() => vi.clearAllMocks());

describe('Website Demo contact selection', () => {
  it('searches accessible existing contacts and shows their email and resolved Company', async () => {
    renderAt();
    expect(await screen.findByText('ari@example.test')).toBeTruthy();
    expect(screen.getByText('Northstar Labs')).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search contacts' }), { target: { value: 'ari@' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(dependencies.contactList).toHaveBeenLastCalledWith({ page: 1, limit: 25, sortBy: 'firstName', sortOrder: 'asc', search: 'ari@' }, 'Admin'));
  });

  it('starts the demo with selected Contact identity state and requires a stored email', async () => {
    const view = renderAt();
    fireEvent.click(await screen.findByRole('button', { name: 'Start demo' }));
    expect(dependencies.prepare).toHaveBeenCalledWith('contact-1');
    expect(await screen.findByText('Demo for Ari Chen')).toBeTruthy();
    view.unmount();

    dependencies.contactList.mockResolvedValue({ items: [{ id: 'contact-no-email', firstName: 'No', lastName: 'Email', companyId: 'company-1' }], pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1 } });
    renderAt();
    expect((await screen.findByRole('button', { name: 'Start demo' })).disabled).toBe(true);
  });

  it('does not allow Marketing Managers to use the demo contact selector', async () => {
    renderAt('Marketing Manager');
    expect(await screen.findByText('Dashboard')).toBeTruthy();
    await waitFor(() => expect(dependencies.contactList).not.toHaveBeenCalled());
  });

  it('keeps archived Companies out of the start action', async () => {
    dependencies.companyGet.mockResolvedValue({ id: 'company-1', name: 'Northstar Labs', isArchived: true });
    renderAt();
    expect(await screen.findByText('Northstar Labs')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start demo' }).disabled).toBe(true);
  });
});
