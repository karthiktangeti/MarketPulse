import { createAsyncThunk } from '@reduxjs/toolkit';
import { getCurrentUser } from './authService.js';
import { setCredentials } from './authSlice.js';

export const restoreSession = createAsyncThunk('auth/restoreSession', async (_, { dispatch, rejectWithValue }) => {
  try {
    const session = await getCurrentUser();
    dispatch(setCredentials({ accessToken: null, csrfToken: session.csrfToken, user: session.user, passwordChangeRequired: session.passwordChangeRequired }));
    return session;
  } catch (error) {
    return rejectWithValue({ status: error?.status || null, code: error?.code || 'SESSION_RESTORE_FAILED' });
  }
}, {
  condition: (_, { getState }) => ['idle', 'error'].includes(getState().auth.status),
});
