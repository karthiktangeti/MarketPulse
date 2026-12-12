import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import authReducer from './authSlice.js';
import { ProtectedRoute } from './ProtectedRoute.jsx';

function renderProtectedRoute(accessToken, initialEntry = '/companies', status, passwordChangeRequired = false) {
  const store = configureStore({
    reducer: { auth: authReducer },
    preloadedState: { auth: { accessToken, user: null, passwordChangeRequired, ...(status ? { status } : {}) } },
    devTools: false,
  });
  return render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/login" element={<p>Login route</p>} />
          <Route path="/dashboard" element={<p>Dashboard route</p>} />
          <Route element={<ProtectedRoute />}>
            <Route path="/companies" element={<p>Protected companies route</p>} />
            <Route path="/change-password" element={<p>Password change route</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
}

describe('ProtectedRoute', () => {
  it('redirects unauthenticated direct navigation to login', () => {
    renderProtectedRoute(null);
    expect(screen.getByText('Login route')).toBeTruthy();
    expect(screen.queryByText('Protected companies route')).toBeNull();
  });

  it('renders the protected route when an access token is present', () => {
    renderProtectedRoute('in-memory-token');
    expect(screen.getByText('Protected companies route')).toBeTruthy();
  });

  it('does not redirect while cookie session restoration is loading', () => {
    renderProtectedRoute(null, '/companies', 'restoring');
    expect(screen.getByRole('status').textContent).toContain('Restoring');
    expect(screen.queryByText('Login route')).toBeNull();
    expect(screen.queryByText('Protected companies route')).toBeNull();
  });

  it('redirects forced-change accounts away from normal protected routes', () => {
    renderProtectedRoute(null, '/companies', 'authenticated', true);
    expect(screen.getByText('Password change route')).toBeTruthy();
    expect(screen.queryByText('Protected companies route')).toBeNull();
  });

  it('does not permit the password workflow when the backend has not required it', () => {
    renderProtectedRoute('in-memory-token', '/change-password', 'authenticated', false);
    expect(screen.getByText('Dashboard route')).toBeTruthy();
    expect(screen.queryByText('Password change route')).toBeNull();
  });
});
