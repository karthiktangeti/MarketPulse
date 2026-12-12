import { configureStore } from '@reduxjs/toolkit';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import authReducer from '../auth/authSlice.js';
import usersReducer from './usersSlice.js';
import { usersService } from './usersService.js';
import { UsersPage } from './UsersPage.jsx';

vi.mock('./usersService.js', () => ({ usersService: {
  list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), changeRole: vi.fn(), deactivate: vi.fn(), reactivate: vi.fn(), resetPassword: vi.fn(),
} }));

const user = (id, role = 'Sales Representative') => ({ id, firstName: `User${id}`, lastName: 'Example', email: `${id}@example.test`, role, isActive: true });
const page = (items = [user('1')], pagination = {}) => ({ items, pagination: { page: 1, limit: 25, totalItems: items.length, totalPages: 1, ...pagination } });

function renderUsers(initialItems = [user('1')], pagination = {}) {
  usersService.list.mockResolvedValue(page(initialItems, pagination));
  const store = configureStore({ reducer: { auth: authReducer, users: usersReducer }, preloadedState: { auth: {
    accessToken: null, csrfToken: 'csrf', user: { id: 'admin-1', firstName: 'Admin', lastName: 'User', role: 'Admin' }, passwordChangeRequired: false, status: 'authenticated',
  } } });
  return { store, ...render(<Provider store={store}><MemoryRouter><UsersPage /></MemoryRouter></Provider>) };
}

describe('Admin Users page', () => {
  beforeEach(() => vi.clearAllMocks());

  it('loads users and applies search, role, status, and server pagination parameters', async () => {
    renderUsers([user('1')]);
    expect(await screen.findByText('1@example.test')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search users'), { target: { value: 'Taylor' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.change(screen.getByLabelText('Filter users by role'), { target: { value: 'Sales Manager' } });
    fireEvent.change(screen.getByLabelText('Filter users by status'), { target: { value: 'inactive' } });
    await waitFor(() => expect(usersService.list).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'Taylor', role: 'Sales Manager', status: 'inactive', page: 1, limit: 25 })));
  });

  it('requests the next server page instead of paginating only the loaded rows', async () => {
    renderUsers([user('1')], { totalItems: 26, totalPages: 2 });
    expect(await screen.findByText('1@example.test')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(usersService.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, limit: 25 })));
  });

  it('shows an API error and retries the list request', async () => {
    usersService.list.mockRejectedValueOnce({ status: 500, message: 'Unable to load users.' }).mockResolvedValueOnce(page([]));
    renderUsers([]);
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No users found')).toBeTruthy();
  });

  it('shows a loading state while the server list is pending', async () => {
    let resolve;
    usersService.list.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    renderUsers([]);
    expect(screen.getByRole('status').textContent).toContain('Loading users');
    resolve(page([]));
    expect(await screen.findByText('No users found')).toBeTruthy();
  });

  it('validates and creates a user without sending confirmation or retaining the temporary password', async () => {
    renderUsers([]);
    fireEvent.click(await screen.findByRole('button', { name: 'Create user' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Create user', exact: true })[1]);
    expect((await screen.findAllByText('This field is required.')).length).toBeGreaterThan(0);
    expect(usersService.create).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('First name'), { target: { value: 'Taylor' } });
    fireEvent.change(screen.getByLabelText('Last name'), { target: { value: 'Example' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'TAYLOR@example.test' } });
    fireEvent.change(screen.getByLabelText('Role', { selector: 'select#newUserRole' }), { target: { value: 'Marketing Manager' } });
    fireEvent.change(screen.getByLabelText('Temporary password'), { target: { value: 'temporary-password-1' } });
    fireEvent.change(screen.getByLabelText('Confirm temporary password'), { target: { value: 'temporary-password-1' } });
    usersService.create.mockResolvedValueOnce(user('created', 'Marketing Manager'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Create user', exact: true })[1]);
    await waitFor(() => expect(usersService.create).toHaveBeenCalledWith({ firstName: 'Taylor', lastName: 'Example', email: 'taylor@example.test', role: 'Marketing Manager', temporaryPassword: 'temporary-password-1' }));
    expect(await screen.findByText(/must change the temporary password/)).toBeTruthy();
    expect(screen.queryByDisplayValue('temporary-password-1')).toBeNull();
    expect(JSON.stringify(usersService.create.mock.calls)).not.toContain('confirmPassword');
  });

  it('submits profile edits separately from role changes', async () => {
    renderUsers([user('2')]);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('First name'), { target: { value: 'Updated' } });
    usersService.update.mockResolvedValueOnce({ ...user('2'), firstName: 'Updated' });
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));
    await waitFor(() => expect(usersService.update).toHaveBeenCalledWith('2', { firstName: 'Updated', lastName: 'Example', email: '2@example.test' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Change role' }));
    fireEvent.change(screen.getByLabelText('Role', { selector: 'select#userRoleChange' }), { target: { value: 'Sales Manager' } });
    usersService.changeRole.mockResolvedValueOnce({ ...user('2'), role: 'Sales Manager' });
    fireEvent.click(screen.getByRole('button', { name: 'Save role' }));
    await waitFor(() => expect(usersService.changeRole).toHaveBeenCalledWith('2', 'Sales Manager'));
  });

  it('supports deactivation, reactivation, and temporary password reset', async () => {
    renderUsers([user('2')]);
    expect(await screen.findByText('2@example.test')).toBeTruthy();
    usersService.deactivate.mockResolvedValueOnce({ ...user('2'), isActive: false });
    usersService.list.mockResolvedValueOnce(page([{ ...user('2'), isActive: false }]));
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(usersService.deactivate).toHaveBeenCalledWith('2'));
    await waitFor(() => expect(screen.getByText('User deactivated.')).toBeTruthy());

    usersService.reactivate.mockResolvedValueOnce(user('2'));
    usersService.list.mockResolvedValueOnce(page([user('2')]));
    fireEvent.click(await screen.findByRole('button', { name: 'Reactivate' }));
    await waitFor(() => expect(usersService.reactivate).toHaveBeenCalledWith('2'));
    await waitFor(() => expect(screen.getByText('User reactivated.')).toBeTruthy());

    fireEvent.click(await screen.findByRole('button', { name: 'Reset password' }));
    fireEvent.change(screen.getByLabelText('Temporary password'), { target: { value: 'temporary-password-2' } });
    fireEvent.change(screen.getByLabelText('Confirm temporary password'), { target: { value: 'temporary-password-2' } });
    usersService.resetPassword.mockResolvedValueOnce({ user: user('2'), passwordReset: true });
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Reset password', exact: true })[0].disabled).toBe(false));
    fireEvent.click(screen.getAllByRole('button', { name: 'Reset password', exact: true })[0]);
    await waitFor(() => expect(usersService.resetPassword).toHaveBeenCalledWith('2', 'temporary-password-2'));
    expect(await screen.findByText(/must change the temporary password at next login/)).toBeTruthy();
    expect(screen.queryByDisplayValue('temporary-password-2')).toBeNull();
  });

  it('hides self-demotion and self-deactivation controls', async () => {
    renderUsers([user('admin-1', 'Admin')]);
    expect(await screen.findByText('admin-1@example.test')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Change role' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Deactivate' })).toBeNull();
  });
});
