import { configureStore } from '@reduxjs/toolkit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import authReducer, { clearCredentials, setCredentials } from '../auth/authSlice.js';
import { contactService } from './contactService.js';
import contactsReducer, { fetchContact, fetchContacts } from './contactsSlice.js';

afterEach(() => vi.restoreAllMocks());

const page = (items) => ({ items, pagination: { page: 1, limit: 25, totalItems: items.length, totalPages: 1 } });
const defer = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
function store() { return configureStore({ reducer: { auth: authReducer, contacts: contactsReducer } }); }
describe('Contact session and request protection', () => {
  it('clears list and detail on logout and credentials issuance without persisting state', async () => {
    const app = store(); vi.spyOn(contactService, 'list').mockResolvedValue(page([{ id: 'a', firstName: 'A' }]));
    app.dispatch(setCredentials({ accessToken: 't', user: { id: 'u' } })); await app.dispatch(fetchContacts({ params: {} }));
    app.dispatch(clearCredentials()); expect(app.getState().contacts.list.items).toEqual([]); expect(app.getState().contacts.selected).toBeNull();
    const first = app.getState().contacts.sessionGeneration; app.dispatch(setCredentials({ accessToken: 't2', user: { id: 'u2' } }));
    expect(app.getState().contacts.sessionGeneration).toBe(first + 1); expect(app.getState()).not.toHaveProperty('persist');
  });
  it('ignores old-session detail completions and out-of-order detail errors', async () => {
    const app = store(); const a = defer(); const b = defer(); const get = vi.spyOn(contactService, 'get').mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
    app.dispatch(setCredentials({ accessToken: 'A', user: { id: 'a' } })); const old = app.dispatch(fetchContact({ id: 'old' }));
    app.dispatch(clearCredentials()); app.dispatch(setCredentials({ accessToken: 'B', user: { id: 'b' } }));
    const current = app.dispatch(fetchContact({ id: 'new' })); b.resolve({ id: 'new', firstName: 'B' }); await current;
    a.reject({ status: 404, message: 'old' }); await old;
    expect(app.getState().contacts.selected).toMatchObject({ id: 'new' }); expect(app.getState().contacts.detailError).toBeNull(); expect(get).toHaveBeenCalledTimes(2);
  });
  it('keeps the latest list request when earlier requests complete last', async () => {
    const app = store(); const first = defer(); vi.spyOn(contactService, 'list').mockReturnValueOnce(first.promise).mockResolvedValueOnce(page([{ id: 'latest' }]));
    const stale = app.dispatch(fetchContacts({ params: { search: 'old' } })); await app.dispatch(fetchContacts({ params: { search: 'new' } }));
    first.resolve(page([{ id: 'stale' }])); await stale; expect(app.getState().contacts.list.items).toEqual([{ id: 'latest' }]);
  });
  it('preserves the normalized 404 status for inaccessible Contacts', async () => {
    const app = store(); vi.spyOn(contactService, 'get').mockRejectedValue({ status: 404, code: 'CONTACT_NOT_FOUND', message: 'Contact not found' });
    await app.dispatch(fetchContact({ id: 'missing' })); expect(app.getState().contacts.detailError).toMatchObject({ status: 404, code: 'CONTACT_NOT_FOUND' });
  });
});
