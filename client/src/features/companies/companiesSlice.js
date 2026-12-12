import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { clearCredentials, setCredentials } from '../auth/authSlice.js';
import { companiesService } from './companiesService.js';

function errorPayload(error) {
  return {
    status: Number.isFinite(error?.status) ? error.status : null,
    code: typeof error?.code === 'string' ? error.code : 'REQUEST_FAILED',
    message: typeof error?.message === 'string' ? error.message : 'The request could not be completed.',
  };
}

function thunk(name, action) {
  return createAsyncThunk(`companies/${name}`, async (arg, { rejectWithValue, fulfillWithValue, getState }) => {
    const sessionGeneration = getState().companies.sessionGeneration;
    try {
      const result = await action(arg);
      if (getState().companies.sessionGeneration !== sessionGeneration) {
        return rejectWithValue({
          status: null,
          code: 'AUTH_SESSION_CHANGED',
          message: 'The authentication session changed before the request completed.',
        }, { sessionGeneration });
      }
      return fulfillWithValue(result, { sessionGeneration });
    } catch (error) {
      return rejectWithValue(errorPayload(error), { sessionGeneration });
    }
  });
}

export const fetchCompanies = thunk('fetchList', ({ params }) => companiesService.list(params));
export const fetchCompany = thunk('fetchOne', (id) => companiesService.get(id));
export const createCompany = thunk('create', (payload) => companiesService.create(payload));
export const updateCompany = thunk('update', ({ id, payload }) => companiesService.update(id, payload));
export const assignCompany = thunk('assign', ({ id, assignedTo }) => companiesService.assign(id, assignedTo));
export const archiveCompany = thunk('archive', (id) => companiesService.archive(id));
export const fetchEligibleRepresentatives = thunk('fetchRepresentatives', (params) => companiesService.eligibleSalesRepresentatives(params));

function createInitialState(sessionGeneration = 0) {
  return {
    sessionGeneration,
    list: { items: [], pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 }, status: 'idle', error: null },
    selected: null,
    detailStatus: 'idle',
    detailError: null,
    operationStatus: 'idle',
    operationError: null,
    representatives: { items: [], pagination: { page: 1, limit: 100, totalItems: 0, totalPages: 0 }, status: 'idle', error: null },
  };
}

const initialState = createInitialState();

function resetForSession(state) {
  return createInitialState(state.sessionGeneration + 1);
}

function isCurrentRequest(requestId, state, action) {
  return requestId === action.meta.requestId
    && action.meta.sessionGeneration === state.sessionGeneration;
}

const companiesSlice = createSlice({
  name: 'companies',
  initialState,
  reducers: {
    clearOperationFeedback(state) {
      state.operationStatus = 'idle';
      state.operationError = null;
      state.operationRequestId = null;
      state.operationCompanyId = null;
    },
    clearCompanySelection(state) {
      state.selected = null;
      state.detailStatus = 'idle';
      state.detailError = null;
      state.detailRequestId = null;
    },
  },
  extraReducers(builder) {
    builder
      .addCase(clearCredentials, resetForSession)
      .addCase(setCredentials, resetForSession)
      .addCase(fetchCompanies.pending, (state, action) => {
        state.list.status = 'loading';
        state.list.error = null;
        state.list.requestId = action.meta.requestId;
        state.list.sessionGeneration = state.sessionGeneration;
      })
      .addCase(fetchCompanies.fulfilled, (state, action) => {
        if (!isCurrentRequest(state.list.requestId, state, action)) return;
        state.list.items = action.payload.items;
        state.list.pagination = action.payload.pagination;
        state.list.status = 'succeeded';
        state.list.error = null;
      })
      .addCase(fetchCompanies.rejected, (state, action) => {
        if (!isCurrentRequest(state.list.requestId, state, action)) return;
        state.list.status = 'failed';
        state.list.error = action.payload || errorPayload(action.error);
      })
      .addCase(fetchCompany.pending, (state, action) => {
        state.detailStatus = 'loading';
        state.detailError = null;
        state.detailRequestId = action.meta.requestId;
      })
      .addCase(fetchCompany.fulfilled, (state, action) => {
        if (!isCurrentRequest(state.detailRequestId, state, action)) return;
        state.selected = action.payload;
        state.detailStatus = 'succeeded';
        if (state.operationCompanyId && state.operationCompanyId !== action.payload.id) {
          state.operationStatus = 'idle';
          state.operationError = null;
          state.operationRequestId = null;
          state.operationCompanyId = null;
        }
      })
      .addCase(fetchCompany.rejected, (state, action) => {
        if (!isCurrentRequest(state.detailRequestId, state, action)) return;
        state.detailStatus = 'failed';
        state.detailError = action.payload || errorPayload(action.error);
      })
      .addCase(fetchEligibleRepresentatives.pending, (state, action) => {
        state.representatives.status = 'loading';
        state.representatives.error = null;
        state.representatives.requestId = action.meta.requestId;
      })
      .addCase(fetchEligibleRepresentatives.fulfilled, (state, action) => {
        if (!isCurrentRequest(state.representatives.requestId, state, action)) return;
        state.representatives.items = action.payload.items;
        state.representatives.pagination = action.payload.pagination;
        state.representatives.status = 'succeeded';
      })
      .addCase(fetchEligibleRepresentatives.rejected, (state, action) => {
        if (!isCurrentRequest(state.representatives.requestId, state, action)) return;
        state.representatives.status = 'failed';
        state.representatives.error = action.payload || errorPayload(action.error);
      });

    for (const asyncAction of [createCompany, updateCompany, assignCompany, archiveCompany]) {
      builder
        .addCase(asyncAction.pending, (state, action) => {
          state.operationStatus = 'loading';
          state.operationError = null;
          state.operationRequestId = action.meta.requestId;
          state.operationCompanyId = action.meta.arg?.id ?? null;
        })
        .addCase(asyncAction.fulfilled, (state, action) => {
          if (!isCurrentRequest(state.operationRequestId, state, action)) return;
          state.operationStatus = 'succeeded';
          state.operationError = null;
          if (action.payload?.id && state.selected?.id === action.payload.id) state.selected = action.payload;
        })
        .addCase(asyncAction.rejected, (state, action) => {
          if (!isCurrentRequest(state.operationRequestId, state, action)) return;
          state.operationStatus = 'failed';
          state.operationError = action.payload || errorPayload(action.error);
        });
    }
  },
});

export const { clearOperationFeedback, clearCompanySelection } = companiesSlice.actions;
export default companiesSlice.reducer;
