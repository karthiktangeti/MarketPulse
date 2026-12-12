import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { clearCredentials, setCredentials } from '../auth/authSlice.js';
import { leadService } from './leadService.js';

const errorPayload = (error) => ({ status: Number.isFinite(error?.status) ? error.status : null, code: typeof error?.code === 'string' ? error.code : 'REQUEST_FAILED', message: typeof error?.message === 'string' ? error.message : 'The request could not be completed.' });
function makeThunk(name, call) {
  return createAsyncThunk(`leads/${name}`, async (arg, { getState, fulfillWithValue, rejectWithValue }) => {
    const generation = getState().leads.sessionGeneration;
    try {
      const value = await call(arg);
      if (getState().leads.sessionGeneration !== generation) return rejectWithValue({ status: null, code: 'AUTH_SESSION_CHANGED', message: 'The authentication session changed.' }, { generation });
      return fulfillWithValue(value, { generation });
    } catch (error) { return rejectWithValue(errorPayload(error), { generation }); }
  });
}
export const fetchLeads = makeThunk('list', ({ params }) => leadService.list(params));
export const fetchLead = makeThunk('detail', ({ id }) => leadService.get(id));
export const createLead = makeThunk('create', ({ payload }) => leadService.create(payload));
export const updateLead = makeThunk('update', ({ id, payload }) => leadService.update(id, payload));
export const assignLead = makeThunk('assign', ({ id, assignedTo }) => leadService.assign(id, assignedTo));
export const appendLeadNote = makeThunk('appendNote', ({ id, text }) => leadService.appendNote(id, text));

function initial(sessionGeneration = 0) {
  return { sessionGeneration, list: { items: [], pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 }, status: 'idle', error: null, requestId: null }, selected: null, detailStatus: 'idle', detailError: null, detailRequestId: null, requestedId: null, operationStatus: 'idle', operationError: null, operationRequestId: null, operationTargetId: null, assignmentStatus: 'idle', assignmentError: null, assignmentRequestId: null, noteStatus: 'idle', noteError: null, noteRequestId: null, mutationRequestId: null };
}
const initialState = initial();
const valid = (state, action, id) => state.sessionGeneration === action.meta.generation && id === action.meta.requestId;
const targeted = (state, action) => state.selected?.id === action.meta.arg.id && state.requestedId === action.meta.arg.id;
function reset(state) { return initial(state.sessionGeneration + 1); }
const slice = createSlice({
  name: 'leads', initialState, reducers: {
    clearLeadSelection(state) { state.selected = null; state.detailStatus = 'idle'; state.detailError = null; state.detailRequestId = null; state.requestedId = null; },
    clearLeadOperationFeedback(state) { state.operationStatus = 'idle'; state.operationError = null; state.operationRequestId = null; state.assignmentStatus = 'idle'; state.assignmentError = null; state.assignmentRequestId = null; state.noteStatus = 'idle'; state.noteError = null; state.noteRequestId = null; },
  }, extraReducers(builder) {
    builder.addCase(clearCredentials, reset).addCase(setCredentials, reset)
      .addCase(fetchLeads.pending, (s, a) => { s.list.status = 'loading'; s.list.error = null; s.list.requestId = a.meta.requestId; })
      .addCase(fetchLeads.fulfilled, (s, a) => { if (!valid(s, a, s.list.requestId)) return; s.list = { ...s.list, ...a.payload, status: 'succeeded', error: null }; })
      .addCase(fetchLeads.rejected, (s, a) => { if (!valid(s, a, s.list.requestId)) return; s.list.status = 'failed'; s.list.error = a.payload || errorPayload(a.error); })
      .addCase(fetchLead.pending, (s, a) => { s.detailStatus = 'loading'; s.detailError = null; s.detailRequestId = a.meta.requestId; s.requestedId = a.meta.arg.id; })
      .addCase(fetchLead.fulfilled, (s, a) => { if (!valid(s, a, s.detailRequestId) || s.requestedId !== a.meta.arg.id) return; s.selected = a.payload; s.detailStatus = 'succeeded'; })
      .addCase(fetchLead.rejected, (s, a) => { if (!valid(s, a, s.detailRequestId) || s.requestedId !== a.meta.arg.id) return; s.detailStatus = 'failed'; s.detailError = a.payload || errorPayload(a.error); })
      .addCase(createLead.pending, (s, a) => { s.operationStatus = 'loading'; s.operationError = null; s.operationRequestId = a.meta.requestId; s.operationTargetId = null; })
      .addCase(createLead.fulfilled, (s, a) => { if (valid(s, a, s.operationRequestId)) s.operationStatus = 'succeeded'; })
      .addCase(createLead.rejected, (s, a) => { if (!valid(s, a, s.operationRequestId)) return; s.operationStatus = 'failed'; s.operationError = a.payload || errorPayload(a.error); })
      .addCase(updateLead.pending, (s, a) => { s.operationStatus = 'loading'; s.operationError = null; s.operationRequestId = a.meta.requestId; s.mutationRequestId = a.meta.requestId; s.operationTargetId = a.meta.arg.id; })
      .addCase(updateLead.fulfilled, (s, a) => { if (!valid(s, a, s.operationRequestId)) return; s.operationStatus = 'succeeded'; if (s.mutationRequestId === a.meta.requestId && targeted(s, a)) s.selected = a.payload; })
      .addCase(updateLead.rejected, (s, a) => { if (!valid(s, a, s.operationRequestId)) return; s.operationStatus = 'failed'; s.operationError = a.payload || errorPayload(a.error); })
      .addCase(assignLead.pending, (s, a) => { s.assignmentStatus = 'loading'; s.assignmentError = null; s.assignmentRequestId = a.meta.requestId; s.mutationRequestId = a.meta.requestId; })
      .addCase(assignLead.fulfilled, (s, a) => { if (!valid(s, a, s.assignmentRequestId)) return; s.assignmentStatus = 'succeeded'; if (s.mutationRequestId === a.meta.requestId && targeted(s, a)) s.selected = a.payload; })
      .addCase(assignLead.rejected, (s, a) => { if (!valid(s, a, s.assignmentRequestId)) return; s.assignmentStatus = 'failed'; s.assignmentError = a.payload || errorPayload(a.error); })
      .addCase(appendLeadNote.pending, (s, a) => { s.noteStatus = 'loading'; s.noteError = null; s.noteRequestId = a.meta.requestId; s.mutationRequestId = a.meta.requestId; })
      .addCase(appendLeadNote.fulfilled, (s, a) => { if (!valid(s, a, s.noteRequestId)) return; s.noteStatus = 'succeeded'; if (s.mutationRequestId === a.meta.requestId && targeted(s, a) && s.selected.notes.length < 100) s.selected.notes.push(a.payload.note); })
      .addCase(appendLeadNote.rejected, (s, a) => { if (!valid(s, a, s.noteRequestId)) return; s.noteStatus = 'failed'; s.noteError = a.payload || errorPayload(a.error); });
  },
});
export const { clearLeadSelection, clearLeadOperationFeedback } = slice.actions;
export default slice.reducer;
