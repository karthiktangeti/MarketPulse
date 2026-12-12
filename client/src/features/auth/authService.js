import { apiClient } from '../../services/apiClient.js';

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;

export class LoginResponseError extends Error {
  constructor() {
    super('The server returned an unexpected sign-in response.');
    this.name = 'LoginResponseError';
    this.code = 'INVALID_LOGIN_RESPONSE';
  }
}

export function parseLoginResponse(response) {
  const envelope = response?.data;
  const data = envelope?.data;
  const profile = data?.user;

  if (!isRecord(response)
    || !isRecord(envelope)
    || envelope.success !== true
    || !isRecord(data)
    || !isNonEmptyString(data.csrfToken)
    || typeof data.passwordChangeRequired !== 'boolean'
    || !Number.isFinite(data.expiresIn)
    || data.expiresIn <= 0
    || !isRecord(profile)
    || !isNonEmptyString(profile.id)
    || !isNonEmptyString(profile.firstName)
    || !isNonEmptyString(profile.lastName)
    || !isNonEmptyString(profile.email)
    || !isNonEmptyString(profile.role)) {
    throw new LoginResponseError();
  }

  return {
    expiresIn: data.expiresIn,
    csrfToken: data.csrfToken,
    passwordChangeRequired: data.passwordChangeRequired,
    user: {
      id: profile.id,
      firstName: profile.firstName,
      lastName: profile.lastName,
      email: profile.email,
      role: profile.role,
    },
  };
}

export async function login(credentials) {
  const response = await apiClient.post('/auth/login', credentials, { skipAuthentication: true });
  return parseLoginResponse(response);
}

export function parseCurrentUserResponse(response) {
  const envelope = response?.data;
  const data = envelope?.data;
  const profile = data?.user;
  if (!isRecord(envelope) || envelope.success !== true || !isRecord(data)
    || !isRecord(profile) || !isNonEmptyString(data.csrfToken)
    || typeof data.passwordChangeRequired !== 'boolean'
    || !isNonEmptyString(profile.id) || !isNonEmptyString(profile.firstName)
    || !isNonEmptyString(profile.lastName) || !isNonEmptyString(profile.email)
    || !isNonEmptyString(profile.role)) {
    throw new LoginResponseError();
  }
  return {
    csrfToken: data.csrfToken,
    passwordChangeRequired: data.passwordChangeRequired,
    user: {
      id: profile.id,
      firstName: profile.firstName,
      lastName: profile.lastName,
      email: profile.email,
      role: profile.role,
    },
  };
}

export async function getCurrentUser() {
  return parseCurrentUserResponse(await apiClient.get('/auth/me', { skipAuthentication: true }));
}

export async function logout() {
  return apiClient.post('/auth/logout', {}, { skipAuthentication: true });
}

export async function changePassword(payload) {
  const response = await apiClient.post('/auth/password', payload, { skipAuthentication: true });
  const data = response?.data?.data;
  if (response?.data?.success !== true || data?.passwordChanged !== true || data?.reauthenticationRequired !== true) {
    throw new LoginResponseError();
  }
  return data;
}
