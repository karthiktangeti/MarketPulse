import { configureStore } from '@reduxjs/toolkit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import authReducer, { clearCredentials, setCredentials } from '../auth/authSlice.js';
import { createApiClient } from '../../services/apiClient.js';
import { companiesService } from './companiesService.js';
import companiesReducer, {
  archiveCompany, assignCompany, createCompany, fetchCompanies, fetchCompany,
  fetchEligibleRepresentatives, updateCompany,
} from './companiesSlice.js';

const page = (items, pageNumber = 1) => ({
  items,
  pagination: { page: pageNumber, limit: 25, totalItems: items.length, totalPages: 1 },
});

afterEach(() => vi.restoreAllMocks());

function createStore() {
  return configureStore({ reducer: { auth: authReducer, companies: companiesReducer }, devTools: false });
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe('Companies session and request ownership', () => {
  it('clears every Company state field when credentials are cleared', async () => {
    const store = createStore();
    vi.spyOn(companiesService, 'list').mockResolvedValue(page([{ id: 'company-a', name: 'A' }], 2));
    vi.spyOn(companiesService, 'get').mockResolvedValue({ id: 'company-a', name: 'A' });
    vi.spyOn(companiesService, 'eligibleSalesRepresentatives').mockResolvedValue({
      items: [{ id: 'rep-a', firstName: 'Alex', lastName: 'Rep' }],
      pagination: { page: 1, limit: 100, totalItems: 1, totalPages: 1 },
    });
    vi.spyOn(companiesService, 'update').mockResolvedValue({ id: 'company-a', name: 'Updated A' });

    store.dispatch(setCredentials({ accessToken: 'token-a', user: { id: 'user-a' } }));
    await store.dispatch(fetchCompanies({ params: { page: 2 } }));
    await store.dispatch(fetchCompany('company-a'));
    await store.dispatch(fetchEligibleRepresentatives({ page: 1, limit: 100 }));
    await store.dispatch(updateCompany({ id: 'company-a', payload: { name: 'Updated A' } }));
    const generation = store.getState().companies.sessionGeneration;

    store.dispatch(clearCredentials());

    expect(store.getState().auth).toMatchObject({ accessToken: null, csrfToken: null, user: null, status: 'anonymous' });
    expect(store.getState().companies).toEqual({
      sessionGeneration: generation + 1,
      list: { items: [], pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 }, status: 'idle', error: null },
      selected: null,
      detailStatus: 'idle',
      detailError: null,
      operationStatus: 'idle',
      operationError: null,
      representatives: { items: [], pagination: { page: 1, limit: 100, totalItems: 0, totalPages: 0 }, status: 'idle', error: null },
    });
  });

  it('invalidates all User A requests across logout and User B sign-in while allowing User B data', async () => {
    const store = createStore();
    const pending = {
      list: deferred(), detail: deferred(), reps: deferred(), create: deferred(),
      update: deferred(), assign: deferred(), archive: deferred(),
    };
    vi.spyOn(companiesService, 'list').mockImplementation(({ search }) => search === 'User A'
      ? pending.list.promise : Promise.resolve(page([{ id: 'company-b', name: 'User B company' }])));
    vi.spyOn(companiesService, 'get').mockImplementation((id) => id === 'company-a'
      ? pending.detail.promise : Promise.resolve({ id: 'company-b', name: 'User B company' }));
    vi.spyOn(companiesService, 'eligibleSalesRepresentatives').mockImplementation(({ page: pageNumber }) => pageNumber === 9
      ? pending.reps.promise : Promise.resolve({ items: [], pagination: { page: 1, limit: 100, totalItems: 0, totalPages: 0 } }));
    vi.spyOn(companiesService, 'create').mockReturnValue(pending.create.promise);
    vi.spyOn(companiesService, 'update').mockReturnValue(pending.update.promise);
    vi.spyOn(companiesService, 'assign').mockReturnValue(pending.assign.promise);
    vi.spyOn(companiesService, 'archive').mockReturnValue(pending.archive.promise);

    store.dispatch(setCredentials({ accessToken: 'token-a', user: { id: 'user-a' } }));
    const oldRequests = [
      store.dispatch(fetchCompanies({ params: { search: 'User A' } })),
      store.dispatch(fetchCompany('company-a')),
      store.dispatch(fetchEligibleRepresentatives({ page: 9, limit: 100 })),
      store.dispatch(createCompany({ name: 'User A create' })),
      store.dispatch(updateCompany({ id: 'company-a', payload: { name: 'User A edit' } })),
      store.dispatch(assignCompany({ id: 'company-a', assignedTo: 'rep-a' })),
      store.dispatch(archiveCompany('company-a')),
    ];

    store.dispatch(clearCredentials());
    store.dispatch(setCredentials({ accessToken: 'token-b', user: { id: 'user-b' } }));
    await store.dispatch(fetchCompanies({ params: { search: 'User B' } }));
    await store.dispatch(fetchCompany('company-b'));

    pending.list.resolve(page([{ id: 'company-a', name: 'User A company' }]));
    pending.detail.resolve({ id: 'company-a', name: 'User A company' });
    pending.reps.resolve({ items: [{ id: 'rep-a', firstName: 'A', lastName: 'Rep' }], pagination: { page: 9, limit: 100, totalItems: 1, totalPages: 9 } });
    pending.create.resolve({ id: 'created-a', name: 'User A create' });
    pending.update.resolve({ id: 'company-a', name: 'User A edit' });
    pending.assign.resolve({ id: 'company-a', name: 'User A assignment' });
    pending.archive.resolve({ id: 'company-a', name: 'User A archived', isArchived: true });
    await Promise.all(oldRequests);

    expect(store.getState().auth.user.id).toBe('user-b');
    expect(store.getState().companies.list.items).toEqual([{ id: 'company-b', name: 'User B company' }]);
    expect(store.getState().companies.selected).toEqual({ id: 'company-b', name: 'User B company' });
    expect(store.getState().companies.representatives.items).toEqual([]);
    expect(store.getState().companies.operationStatus).toBe('idle');
  });

  it('clears Company state when the existing Axios 401 callback dispatches clearCredentials', async () => {
    const store = createStore();
    store.dispatch(setCredentials({ accessToken: 'token-a', user: { id: 'user-a' } }));
    vi.spyOn(companiesService, 'list').mockResolvedValue(page([{ id: 'company-a', name: 'A' }]));
    await store.dispatch(fetchCompanies({ params: {} }));

    const client = createApiClient({
      baseURL: 'https://api.example.test/api/v1',
      getAccessToken: () => store.getState().auth.accessToken,
      onUnauthorized: () => store.dispatch(clearCredentials()),
      adapter: async (config) => {
        const error = new Error('Unauthorized');
        error.config = config;
        error.response = { status: 401, data: { error: { code: 'UNAUTHORIZED', message: 'Sign in again.' } } };
        throw error;
      },
    });

    await expect(client.get('/companies')).rejects.toMatchObject({ status: 401 });
    expect(store.getState().auth).toMatchObject({ accessToken: null, csrfToken: null, user: null, status: 'anonymous' });
    expect(store.getState().companies.list.items).toEqual([]);
    expect(store.getState().companies.list.status).toBe('idle');
  });

  it('keeps the latest detail request when responses and stale errors arrive out of order', async () => {
    const store = createStore();
    const companyA = deferred();
    const companyB = deferred();
    vi.spyOn(companiesService, 'get').mockImplementation((id) => id === 'company-a' ? companyA.promise : companyB.promise);

    const requestA = store.dispatch(fetchCompany('company-a'));
    const requestB = store.dispatch(fetchCompany('company-b'));
    companyB.resolve({ id: 'company-b', name: 'B' });
    await requestB;
    companyA.reject({ status: 404, code: 'NOT_FOUND', message: 'A unavailable' });
    await requestA;

    expect(store.getState().companies.selected).toEqual({ id: 'company-b', name: 'B' });
    expect(store.getState().companies.detailStatus).toBe('succeeded');
    expect(store.getState().companies.detailError).toBeNull();
  });

  it('moves the current detail request to a failed state when it rejects', async () => {
    const store = createStore();
    vi.spyOn(companiesService, 'get').mockRejectedValue({ status: 503, code: 'UNAVAILABLE', message: 'Try again.' });

    await store.dispatch(fetchCompany('company-a'));

    expect(store.getState().companies.detailStatus).toBe('failed');
    expect(store.getState().companies.detailError).toMatchObject({ status: 503, message: 'Try again.' });
    expect(store.getState().companies.selected).toBeNull();
  });

  it('does not let a stale mutation response replace another selected company', async () => {
    const store = createStore();
    const assignment = deferred();
    vi.spyOn(companiesService, 'get').mockResolvedValue({ id: 'company-b', name: 'B' });
    vi.spyOn(companiesService, 'assign').mockReturnValue(assignment.promise);

    const mutation = store.dispatch(assignCompany({ id: 'company-a', assignedTo: 'rep-a' }));
    await store.dispatch(fetchCompany('company-b'));
    assignment.resolve({ id: 'company-a', name: 'A assigned' });
    await mutation;

    expect(store.getState().companies.selected).toEqual({ id: 'company-b', name: 'B' });
  });
});
