import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { clearCredentials, setCredentials } from '../auth/authSlice.js';
import { usersService } from './usersService.js';

function safeError(error) {
  return {
    status: Number.isFinite(error?.status) ? error.status : null,
    code: typeof error?.code === 'string' ? error.code : 'REQUEST_FAILED',
    message: typeof error?.message === 'string' ? error.message : 'Users could not be loaded.',
  };
}

export const fetchUsers = createAsyncThunk('users/fetchList', async (params, { getState, rejectWithValue, fulfillWithValue }) => {
  const sessionGeneration = getState().users.sessionGeneration;
  try {
    const result = await usersService.list(params);
    if (getState().users.sessionGeneration !== sessionGeneration) {
      return rejectWithValue({ status: null, code: 'AUTH_SESSION_CHANGED', message: 'The session changed before the request completed.' }, { sessionGeneration });
    }
    return fulfillWithValue(result, { sessionGeneration });
  } catch (error) {
    return rejectWithValue(safeError(error), { sessionGeneration });
  }
});

function initialState(sessionGeneration = 0) {
  return {
    sessionGeneration,
    items: [],
    pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 },
    status: 'idle',
    error: null,
    requestId: null,
  };
}

function resetForSession(state) { return initialState(state.sessionGeneration + 1); }

const usersSlice = createSlice({
  name: 'users',
  initialState: initialState(),
  reducers: {},
  extraReducers(builder) {
    builder
      .addCase(clearCredentials, resetForSession)
      .addCase(setCredentials, resetForSession)
      .addCase(fetchUsers.pending, (state, action) => {
        state.status = 'loading';
        state.error = null;
        state.requestId = action.meta.requestId;
      })
      .addCase(fetchUsers.fulfilled, (state, action) => {
        if (state.requestId !== action.meta.requestId || state.sessionGeneration !== action.meta.sessionGeneration) return;
        state.items = action.payload.items;
        state.pagination = action.payload.pagination;
        state.status = 'succeeded';
        state.error = null;
      })
      .addCase(fetchUsers.rejected, (state, action) => {
        if (state.requestId !== action.meta.requestId || state.sessionGeneration !== action.meta.sessionGeneration) return;
        state.status = 'failed';
        state.error = action.payload || safeError(action.error);
      });
  },
});

export default usersSlice.reducer;
