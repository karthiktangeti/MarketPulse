import { configureStore } from '@reduxjs/toolkit';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import authReducer from './authSlice.js';

const changePassword = vi.hoisted(() => vi.fn());
const logout = vi.hoisted(() => vi.fn());
vi.mock('./authService.js', () => ({ changePassword, logout }));

import { PasswordChangePage } from './PasswordChangePage.jsx';

function renderPage() {
  const store = configureStore({ reducer: { auth: authReducer }, preloadedState: { auth: {
    accessToken: null, csrfToken: 'csrf-memory', user: { id: 'u1', firstName: 'Casey' }, passwordChangeRequired: true, status: 'authenticated',
  } } });
  const view = render(<Provider store={store}><MemoryRouter initialEntries={['/change-password']}><Routes>
    <Route path="/change-password" element={<PasswordChangePage />} />
    <Route path="/login" element={<p>Login route</p>} />
  </Routes></MemoryRouter></Provider>);
  return { store, ...view };
}

describe('mandatory password change workflow', () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it('validates locally and submits only current and new passwords', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Enter your temporary or current password.')).toBeTruthy();
    expect(changePassword).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Temporary or current password'), { target: { value: 'temporary-password' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'different-secure-password' } });
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'different-secure-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
    await waitFor(() => expect(changePassword).toHaveBeenCalledWith({ currentPassword: 'temporary-password', newPassword: 'different-secure-password' }));
  });

  it('clears the invalidated session and returns to login after success', async () => {
    changePassword.mockResolvedValueOnce({ passwordChanged: true, reauthenticationRequired: true });
    const { store } = renderPage();
    fireEvent.change(screen.getByLabelText('Temporary or current password'), { target: { value: 'temporary-password' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'different-secure-password' } });
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'different-secure-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Login route')).toBeTruthy();
    expect(store.getState().auth).toMatchObject({ user: null, csrfToken: null, passwordChangeRequired: false, status: 'anonymous' });
  });

  it('keeps the requirement active when password change fails', async () => {
    changePassword.mockRejectedValueOnce({ code: 'INVALID_INPUT' });
    const { store } = renderPage();
    fireEvent.change(screen.getByLabelText('Temporary or current password'), { target: { value: 'temporary-password' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'different-secure-password' } });
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'different-secure-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(store.getState().auth.passwordChangeRequired).toBe(true);
    expect(screen.getByLabelText('Temporary or current password').value).toBe('');
    expect(screen.getByLabelText('New password').value).toBe('');
    expect(screen.getByLabelText('Confirm new password').value).toBe('');
  });
});
