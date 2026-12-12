import { configureStore } from '@reduxjs/toolkit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import authReducer, { clearCredentials, setCredentials } from '../auth/authSlice.js';
import { leadService } from './leadService.js';
import leadsReducer, { appendLeadNote, assignLead, fetchLead, fetchLeads, updateLead } from './leadsSlice.js';

afterEach(() => vi.restoreAllMocks());

const lead = (id, title = id) => ({ id, title, companyId: 'co', assignedTo: { id: 'rep', firstName: 'A', lastName: 'B' }, status: 'New', notes: [] });
const page = (items) => ({ items, pagination: { page: 1, limit: 25, totalItems: items.length, totalPages: 1 } });
const defer = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
function store() { return configureStore({ reducer: { auth: authReducer, leads: leadsReducer } }); }
describe('Lead session and stale response protections', () => {
  it('resets Lead data on logout and new credential issuance', async () => {
    const app = store(); vi.spyOn(leadService, 'list').mockResolvedValue(page([lead('l1')])); app.dispatch(setCredentials({ accessToken: 'a', user: { id: 'a' } })); await app.dispatch(fetchLeads({ params: {} }));
    app.dispatch(clearCredentials()); expect(app.getState().leads.list.items).toEqual([]); expect(app.getState().leads.selected).toBeNull();
    const generation = app.getState().leads.sessionGeneration; app.dispatch(setCredentials({ accessToken: 'b', user: { id: 'b' } })); expect(app.getState().leads.sessionGeneration).toBe(generation + 1);
  });
  it('ignores old-session requests and out-of-order detail completion/errors', async () => {
    const app = store(); const oldDetail = defer(); const current = defer(); vi.spyOn(leadService, 'get').mockReturnValueOnce(oldDetail.promise).mockReturnValueOnce(current.promise);
    app.dispatch(setCredentials({ accessToken: 'a', user: { id: 'a' } })); const old = app.dispatch(fetchLead({ id: 'l-old' })); app.dispatch(clearCredentials()); app.dispatch(setCredentials({ accessToken: 'b', user: { id: 'b' } })); const recent = app.dispatch(fetchLead({ id: 'l-new' }));
    current.resolve(lead('l-new')); await recent; oldDetail.reject({ status: 404, message: 'old' }); await old;
    expect(app.getState().leads.selected.id).toBe('l-new'); expect(app.getState().leads.detailError).toBeNull();
  });
  it('does not let a stale update or note response overwrite a newer mutation result', async () => {
    const app = store(); app.dispatch(setCredentials({ accessToken: 't', user: { id: 'u' } })); app.dispatch({ type: 'leads/fetchDetail/pending', meta: { requestId: 'seed', arg: { id: 'l1' }, generation: 1 } });
    // Load a selected record through the real thunk first.
    vi.spyOn(leadService, 'get').mockResolvedValue(lead('l1')); await app.dispatch(fetchLead({ id: 'l1' }));
    const oldUpdate = defer(); const newAssignment = defer(); vi.spyOn(leadService, 'update').mockReturnValue(oldUpdate.promise); vi.spyOn(leadService, 'assign').mockReturnValue(newAssignment.promise);
    const update = app.dispatch(updateLead({ id: 'l1', payload: { title: 'old' } })); const assign = app.dispatch(assignLead({ id: 'l1', assignedTo: 'rep2' }));
    newAssignment.resolve({ ...lead('l1'), title: 'new assignment state' }); await assign; oldUpdate.resolve({ ...lead('l1'), title: 'stale update state' }); await update;
    expect(app.getState().leads.selected.title).toBe('new assignment state');
  });
  it('uses request identity for out-of-order list data', async () => {
    const app = store(); const stale = defer(); vi.spyOn(leadService, 'list').mockReturnValueOnce(stale.promise).mockResolvedValueOnce(page([lead('latest')]));
    const first = app.dispatch(fetchLeads({ params: { search: 'old' } })); await app.dispatch(fetchLeads({ params: { search: 'new' } })); stale.resolve(page([lead('stale')])); await first; expect(app.getState().leads.list.items[0].id).toBe('latest');
  });
  it('appends successful note response without allowing note editing or removal actions', async () => {
    const app = store(); vi.spyOn(leadService, 'get').mockResolvedValue(lead('l1')); await app.dispatch(fetchLead({ id: 'l1' })); vi.spyOn(leadService, 'appendNote').mockResolvedValue({ note: { text: 'new note', author: { id: 'rep', firstName: 'A', lastName: 'B' }, createdAt: 'date' } });
    await app.dispatch(appendLeadNote({ id: 'l1', text: 'new note' })); expect(app.getState().leads.selected.notes).toHaveLength(1); expect(app.getState().leads.selected.notes[0].text).toBe('new note');
  });
  it('preserves a note-limit 409 for the detail page to explain and retry safely', async () => {
    const app = store(); vi.spyOn(leadService, 'get').mockResolvedValue(lead('l1')); await app.dispatch(fetchLead({ id: 'l1' }));
    vi.spyOn(leadService, 'appendNote').mockRejectedValue({ status: 409, code: 'LEAD_NOTE_LIMIT_REACHED', message: 'Lead has reached the 100-note limit' });
    await app.dispatch(appendLeadNote({ id: 'l1', text: 'one more' })); expect(app.getState().leads.noteError).toMatchObject({ status: 409, code: 'LEAD_NOTE_LIMIT_REACHED' });
  });
});
