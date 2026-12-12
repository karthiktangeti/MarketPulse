import { configureStore } from '@reduxjs/toolkit';
import { act, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCurrentUser = vi.hoisted(() => vi.fn());
vi.mock('./authService.js', () => ({ getCurrentUser }));

import authReducer, { setCredentials } from './authSlice.js';
import { AuthSessionInitializer } from './AuthSessionInitializer.jsx';
import { ProtectedRoute } from './ProtectedRoute.jsx';

function renderWorkspace(store = configureStore({ reducer: { auth: authReducer } })) {
  return { store, ...render(<Provider store={store}><MemoryRouter initialEntries={['/companies']}>
    <AuthSessionInitializer />
    <Routes>
      <Route path="/login" element={<p>Login route</p>} />
      <Route element={<ProtectedRoute />}><Route path="/companies" element={<p>Protected companies route</p>} /><Route path="/change-password" element={<p>Password change route</p>} /></Route>
    </Routes>
  </MemoryRouter></Provider>) };
}

const restored = { csrfToken: 'csrf-memory', passwordChangeRequired: false, user: { id: 'u1', firstName: 'Taylor', lastName: 'Example', email: 't@example.test', role: 'Admin' } };

describe('cookie session restoration', () => {
  beforeEach(() => vi.resetAllMocks());

  it('waits during restoration and restores a protected route after a browser refresh without a Redux token', async () => {
    let resolveSession;
    getCurrentUser.mockReturnValue(new Promise((resolve) => { resolveSession = resolve; }));
    const { store } = renderWorkspace();
    expect(screen.getByRole('status').textContent).toContain('Restoring');
    expect(screen.queryByText('Login route')).toBeNull();
    await act(async () => resolveSession(restored));
    expect(await screen.findByText('Protected companies route')).toBeTruthy();
    expect(store.getState().auth).toMatchObject({ accessToken: null, csrfToken: 'csrf-memory', status: 'authenticated', user: { id: 'u1' } });
  });

  it('redirects after an expired or invalid cookie session is rejected', async () => {
    getCurrentUser.mockRejectedValue({ status: 401, code: 'UNAUTHORIZED' });
    renderWorkspace();
    expect(await screen.findByText('Login route')).toBeTruthy();
    expect(screen.queryByText('Protected companies route')).toBeNull();
  });

  it('preserves a password-change requirement restored from the session endpoint', async () => {
    getCurrentUser.mockResolvedValue({ ...restored, passwordChangeRequired: true });
    const { store } = renderWorkspace();
    await waitFor(() => expect(store.getState().auth.passwordChangeRequired).toBe(true));
    expect(await screen.findByText('Password change route')).toBeTruthy();
    expect(screen.queryByText('Protected companies route')).toBeNull();
  });

  it('does not treat a network failure as a confirmed anonymous session and supports retry', async () => {
    getCurrentUser.mockRejectedValueOnce({ status: null, code: 'NETWORK_ERROR' }).mockResolvedValueOnce(restored);
    renderWorkspace();
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.queryByText('Login route')).toBeNull();
    await act(async () => screen.getByRole('button', { name: 'Retry session check' }).click());
    expect(await screen.findByText('Protected companies route')).toBeTruthy();
  });

  it('restoration after logout does not revive the previous user without a valid cookie', async () => {
    getCurrentUser.mockRejectedValue({ status: 401, code: 'UNAUTHORIZED' });
    const store = configureStore({ reducer: { auth: authReducer } });
    store.dispatch(setCredentials({ accessToken: 'memory-only-token', csrfToken: 'csrf', user: restored.user }));
    store.dispatch({ type: 'auth/clearCredentials' });
    renderWorkspace(store);
    expect(await screen.findByText('Login route')).toBeTruthy();
    expect(store.getState().auth).toMatchObject({ accessToken: null, user: null, status: 'anonymous' });
  });
});
