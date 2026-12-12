import { configureStore } from '@reduxjs/toolkit';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import authReducer from '../features/auth/authSlice.js';
import { login } from '../features/auth/authService.js';
import { LoginPage } from './LoginPage.jsx';

vi.mock('../features/auth/authService.js', () => ({ login: vi.fn() }));

function renderLogin(initialEntry = '/login') {
  const store = configureStore({ reducer: { auth: authReducer }, preloadedState: { auth: { accessToken: null, csrfToken: null, user: null, status: 'anonymous' } }, devTools: false });
  const view = render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/dashboard" element={<p>Dashboard destination</p>} />
          <Route path="/companies" element={<p>Requested destination</p>} />
          <Route path="/change-password" element={<p>Password change workflow</p>} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
  return { ...view, store };
}

async function submitCredentials() {
  fireEvent.change(screen.getByLabelText('Work email'), { target: { value: 'person@example.com' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'valid-password' } });
  fireEvent.submit(screen.getByRole('button', { name: /sign in/i }).closest('form'));
}

describe('LoginPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('preserves the backend generic invalid-credentials message', async () => {
    login.mockRejectedValueOnce({ code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' });
    renderLogin();
    await submitCredentials();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Invalid email or password'));
  });

  it('does not show raw exception messages', async () => {
    login.mockRejectedValueOnce(new Error('mongodb://private-host/secret-database'));
    renderLogin();
    await submitCredentials();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Unable to sign in. Please check your connection and try again.'));
  });

  it('associates login validation errors with their controls', async () => {
    renderLogin();
    fireEvent.submit(screen.getByRole('button', { name: /sign in/i }).closest('form'));
    await waitFor(() => expect(screen.getByLabelText('Work email').getAttribute('aria-invalid')).toBe('true'));
    const email = screen.getByLabelText('Work email');
    const error = document.getElementById(email.getAttribute('aria-describedby'));
    expect(error?.textContent).toBe('Enter a valid email address.');
  });

  it('stores validated credentials and returns to the saved destination', async () => {
    login.mockResolvedValueOnce({
      csrfToken: 'csrf-memory', expiresIn: 900,
      passwordChangeRequired: false,
      user: { id: 'user-1', firstName: 'Taylor', lastName: 'Example', email: 'person@example.com', role: 'Admin' },
    });
    const { store } = renderLogin({ pathname: '/login', state: { from: { pathname: '/companies' } } });
    await submitCredentials();

    await waitFor(() => expect(screen.getByText('Requested destination')).toBeTruthy());
    expect(store.getState().auth).toEqual({
      accessToken: null,
      csrfToken: 'csrf-memory',
      passwordChangeRequired: false,
      status: 'authenticated',
      user: { id: 'user-1', firstName: 'Taylor', lastName: 'Example', email: 'person@example.com', role: 'Admin' },
    });
  });

  it('routes temporary-password users directly to the required password workflow', async () => {
    login.mockResolvedValueOnce({
      csrfToken: 'csrf-memory', expiresIn: 900, passwordChangeRequired: true,
      user: { id: 'user-1', firstName: 'Taylor', lastName: 'Example', email: 'person@example.com', role: 'Admin' },
    });
    renderLogin();
    await submitCredentials();
    expect(await screen.findByText('Password change workflow')).toBeTruthy();
  });
});
