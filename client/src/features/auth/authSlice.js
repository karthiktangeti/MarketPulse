import { createAction, createSlice } from '@reduxjs/toolkit';

export const retrySessionRestore = createAction('auth/retrySessionRestore');

const authSlice = createSlice({
  name: 'auth',
  initialState: { accessToken: null, csrfToken: null, user: null, passwordChangeRequired: false, status: 'idle' },
  reducers: {
    setCredentials(state, action) {
      state.accessToken = action.payload.accessToken;
      state.csrfToken = action.payload.csrfToken || null;
      state.user = action.payload.user;
      state.passwordChangeRequired = action.payload.passwordChangeRequired === true;
      state.status = 'authenticated';
    },
    clearCredentials(state) {
      state.accessToken = null;
      state.csrfToken = null;
      state.user = null;
      state.passwordChangeRequired = false;
      state.status = 'anonymous';
    },
  },
  extraReducers(builder) {
    builder
      .addCase(retrySessionRestore, (state) => { state.status = 'idle'; })
      .addCase('auth/restoreSession/pending', (state) => { state.status = 'restoring'; })
      .addCase('auth/restoreSession/fulfilled', (state) => { state.status = 'authenticated'; })
      .addCase('auth/restoreSession/rejected', (state, action) => {
        if (action.payload?.status === 401) {
          state.accessToken = null;
          state.csrfToken = null;
          state.user = null;
          state.passwordChangeRequired = false;
          state.status = 'anonymous';
        } else state.status = 'error';
      });
  },
});

export const { setCredentials, clearCredentials } = authSlice.actions;
export default authSlice.reducer;
