import { configureStore } from '@reduxjs/toolkit';
import { describe, expect, it, vi } from 'vitest';
import authReducer, { clearCredentials, setCredentials } from '../auth/authSlice.js';
import usersReducer, { fetchUsers } from './usersSlice.js';
import { usersService } from './usersService.js';

vi.mock('./usersService.js', () => ({ usersService: { list: vi.fn() } }));

const result = { items: [{ id: '1', firstName: 'A', lastName: 'User', email: 'a@example.test', role: 'Admin', isActive: true }], pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1 } };

describe('Users Redux session isolation', () => {
  it('clears user records and advances session generation on logout and account change', () => {
    const store = configureStore({ reducer: { auth: authReducer, users: usersReducer } });
    store.dispatch(setCredentials({ accessToken: null, user: { id: 'admin-a' } }));
    const generationA = store.getState().users.sessionGeneration;
    usersService.list.mockResolvedValueOnce(result);
    return store.dispatch(fetchUsers({ page: 1, limit: 25 })).then(() => {
      expect(store.getState().users.items).toHaveLength(1);
      store.dispatch(clearCredentials());
      expect(store.getState().users.items).toEqual([]);
      expect(store.getState().users.sessionGeneration).toBe(generationA + 1);
      store.dispatch(setCredentials({ accessToken: null, user: { id: 'admin-b' } }));
      expect(store.getState().users.items).toEqual([]);
      expect(store.getState().users.sessionGeneration).toBe(generationA + 2);
    });
  });

  it('ignores a user-list response that finishes after session change', async () => {
    const store = configureStore({ reducer: { auth: authReducer, users: usersReducer } });
    store.dispatch(setCredentials({ accessToken: null, user: { id: 'admin-a' } }));
    let resolveList;
    usersService.list.mockReturnValueOnce(new Promise((resolve) => { resolveList = resolve; }));
    const pending = store.dispatch(fetchUsers({ page: 1, limit: 25 }));
    store.dispatch(clearCredentials());
    resolveList(result);
    await pending;
    expect(store.getState().users.items).toEqual([]);
    expect(store.getState().users.status).toBe('idle');
  });
});
