import { describe, expect, it } from 'vitest';
import { LoginResponseError, parseLoginResponse } from './authService.js';

const validResponse = {
  data: {
    success: true,
    data: {
      expiresIn: 900,
      csrfToken: 'signed-csrf-token',
      passwordChangeRequired: true,
      user: {
        id: 'user-1', firstName: 'Taylor', lastName: 'Example',
        email: 'taylor@example.test', role: 'Sales Representative', passwordHash: 'must-not-copy',
      },
    },
  },
};

describe('login response validation', () => {
  it('validates the envelope and projects only allowlisted user fields', () => {
    const result = parseLoginResponse(validResponse);

    expect(result).toEqual({
      expiresIn: 900,
      csrfToken: 'signed-csrf-token',
      passwordChangeRequired: true,
      user: {
        id: 'user-1', firstName: 'Taylor', lastName: 'Example',
        email: 'taylor@example.test', role: 'Sales Representative',
      },
    });
    expect(result.user).not.toHaveProperty('passwordHash');
  });

  it.each([
    undefined,
    null,
    { data: [] },
    { data: { success: false, data: validResponse.data.data } },
    { data: { success: true, data: { ...validResponse.data.data, passwordChangeRequired: undefined } } },
    { data: { success: true, data: { ...validResponse.data.data, csrfToken: '' } } },
    { data: { success: true, data: { ...validResponse.data.data, user: { id: 'user-1' } } } },
  ])('rejects malformed response envelopes and profile data', (response) => {
    expect(() => parseLoginResponse(response)).toThrow(LoginResponseError);
    expect(() => parseLoginResponse(response)).toThrow('The server returned an unexpected sign-in response.');
  });
});

describe('session restoration response validation', () => {
  it('projects only the safe current user and the in-memory CSRF token', async () => {
    const { parseCurrentUserResponse } = await import('./authService.js');
    expect(parseCurrentUserResponse({ data: { success: true, data: {
      csrfToken: 'csrf-value',
      passwordChangeRequired: false,
      user: { id: 'u1', firstName: 'Taylor', lastName: 'Example', email: 't@example.test', role: 'Admin', passwordHash: 'secret' },
    } } })).toEqual({
      csrfToken: 'csrf-value',
      passwordChangeRequired: false,
      user: { id: 'u1', firstName: 'Taylor', lastName: 'Example', email: 't@example.test', role: 'Admin' },
    });
  });

  it('rejects malformed restoration responses', async () => {
    const { parseCurrentUserResponse } = await import('./authService.js');
    expect(() => parseCurrentUserResponse({ data: { success: true, data: { user: {} } } })).toThrow(LoginResponseError);
  });
});
