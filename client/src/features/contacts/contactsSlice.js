import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { clearCredentials, setCredentials } from '../auth/authSlice.js';
import { contactService } from './contactService.js';

const errorPayload = (error) => ({ status: Number.isFinite(error?.status) ? error.status : null, code: typeof error?.code === 'string' ? error.code : 'REQUEST_FAILED', message: typeof error?.message === 'string' ? error.message : 'The request could not be completed.' });
function makeThunk(name, call) {
  return createAsyncThunk(`contacts/${name}`, async (arg, { getState, fulfillWithValue, rejectWithValue }) => {
    const generation = getState().contacts.sessionGeneration;
    try {
      const value = await call(arg, getState);
      if (getState().contacts.sessionGeneration !== generation) return rejectWithValue({ status: null, code: 'AUTH_SESSION_CHANGED', message: 'The authentication session changed.' }, { generation });
      return fulfillWithValue(value, { generation });
    } catch (error) { return rejectWithValue(errorPayload(error), { generation }); }
  });
}
export const fetchContacts = makeThunk('list', ({ params }, getState) => contactService.list(params, getState().auth.user?.role));
export const fetchContact = makeThunk('detail', ({ id }, getState) => contactService.get(id, getState().auth.user?.role));
export const createContact = makeThunk('create', ({ payload }, getState) => contactService.create(payload, getState().auth.user?.role));
export const updateContact = makeThunk('update', ({ id, payload }, getState) => contactService.update(id, payload, getState().auth.user?.role));

function initial(sessionGeneration = 0) {
  return { sessionGeneration, list: { items: [], pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 }, status: 'idle', error: null, requestId: null }, selected: null, detailStatus: 'idle', detailError: null, detailRequestId: null, requestedId: null, operationStatus: 'idle', operationError: null, operationRequestId: null, operationTargetId: null };
}
const initialState = initial();
const valid = (state, action, id) => state.sessionGeneration === action.meta.generation && id === action.meta.requestId;
function reset(state) { return initial(state.sessionGeneration + 1); }
const slice = createSlice({
  name: 'contacts', initialState, reducers: {
    clearContactSelection(state) { state.selected = null; state.detailStatus = 'idle'; state.detailError = null; state.detailRequestId = null; state.requestedId = null; },
    clearContactOperationFeedback(state) { state.operationStatus = 'idle'; state.operationError = null; state.operationRequestId = null; state.operationTargetId = null; },
  }, extraReducers(builder) {
    builder.addCase(clearCredentials, reset).addCase(setCredentials, reset)
      .addCase(fetchContacts.pending, (s, a) => { s.list.status = 'loading'; s.list.error = null; s.list.requestId = a.meta.requestId; })
      .addCase(fetchContacts.fulfilled, (s, a) => { if (!valid(s, a, s.list.requestId)) return; s.list = { ...s.list, ...a.payload, status: 'succeeded', error: null }; })
      .addCase(fetchContacts.rejected, (s, a) => { if (!valid(s, a, s.list.requestId)) return; s.list.status = 'failed'; s.list.error = a.payload || errorPayload(a.error); })
      .addCase(fetchContact.pending, (s, a) => { s.detailStatus = 'loading'; s.detailError = null; s.detailRequestId = a.meta.requestId; s.requestedId = a.meta.arg.id; })
      .addCase(fetchContact.fulfilled, (s, a) => { if (!valid(s, a, s.detailRequestId) || s.requestedId !== a.meta.arg.id) return; s.selected = a.payload; s.detailStatus = 'succeeded'; })
      .addCase(fetchContact.rejected, (s, a) => { if (!valid(s, a, s.detailRequestId) || s.requestedId !== a.meta.arg.id) return; s.detailStatus = 'failed'; s.detailError = a.payload || errorPayload(a.error); })
      .addCase(createContact.pending, (s, a) => { s.operationStatus = 'loading'; s.operationError = null; s.operationRequestId = a.meta.requestId; s.operationTargetId = null; })
      .addCase(createContact.fulfilled, (s, a) => { if (!valid(s, a, s.operationRequestId)) return; s.operationStatus = 'succeeded'; })
      .addCase(createContact.rejected, (s, a) => { if (!valid(s, a, s.operationRequestId)) return; s.operationStatus = 'failed'; s.operationError = a.payload || errorPayload(a.error); })
      .addCase(updateContact.pending, (s, a) => { s.operationStatus = 'loading'; s.operationError = null; s.operationRequestId = a.meta.requestId; s.operationTargetId = a.meta.arg.id; })
      .addCase(updateContact.fulfilled, (s, a) => { if (!valid(s, a, s.operationRequestId)) return; s.operationStatus = 'succeeded'; if (s.selected?.id === a.payload.id && s.requestedId === a.payload.id) s.selected = a.payload; })
      .addCase(updateContact.rejected, (s, a) => { if (!valid(s, a, s.operationRequestId)) return; s.operationStatus = 'failed'; s.operationError = a.payload || errorPayload(a.error); });
  },
});
export const { clearContactSelection, clearContactOperationFeedback } = slice.actions;
export default slice.reducer;
