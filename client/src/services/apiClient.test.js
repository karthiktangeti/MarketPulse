import { describe, expect, it, vi } from 'vitest';
import { createApiClient, normalizeApiBaseUrl } from './apiClient.js';

function recordingAdapter(calls) {
  return async (config) => {
    calls.push({ config, authorization: config.headers.get('Authorization'), csrf: config.headers.get('X-CSRF-Token') });
    return { data: { success: true }, status: 200, statusText: 'OK', headers: {}, config };
  };
}

async function expectRejectedBeforeAdapter(request, calls, getAccessToken) {
  await expect(request).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  expect(calls).toHaveLength(0);
  expect(getAccessToken).not.toHaveBeenCalled();
}

describe('API client origin boundary', () => {
  const baseURL = 'https://api.example.test/api/v1';
  const token = 'test-access-token';

  it('dispatches a relative API request to the configured base URL and attaches its token', async () => {
    const calls = [];
    const getAccessToken = vi.fn(() => token);
    const client = createApiClient({ baseURL, getAccessToken, adapter: recordingAdapter(calls) });

    await client.get('/companies');

    expect(calls).toHaveLength(1);
    expect(client.getUri(calls[0].config)).toBe('https://api.example.test/api/v1/companies');
    expect(calls[0].authorization).toBe(`Bearer ${token}`);
    expect(calls[0].config.adapter).toBe(client.defaults.adapter);
    expect(Object.isFrozen(calls[0].config.transformRequest)).toBe(true);
    expect(Object.getOwnPropertyDescriptor(calls[0].config, 'url').writable).toBe(false);
    expect(calls[0].config.withCredentials).toBe(true);
  });

  it('attaches the in-memory CSRF proof only at the trusted adapter boundary and removes it before response transforms', async () => {
    const calls = [];
    const client = createApiClient({
      baseURL,
      getCsrfToken: () => 'csrf-proof',
      adapter: recordingAdapter(calls),
    });
    let responseCsrf;
    await client.post('/companies', {}, { transformResponse: [function inspectHeaders(data) {
      responseCsrf = this.headers.get('X-CSRF-Token');
      return data;
    }] });
    expect(calls[0].csrf).toBe('csrf-proof');
    expect(responseCsrf).toBeUndefined();
  });

  it('dispatches a same-origin absolute URL with its token', async () => {
    const calls = [];
    const getAccessToken = vi.fn(() => token);
    const client = createApiClient({ baseURL, getAccessToken, adapter: recordingAdapter(calls) });

    await client.get('https://api.example.test/api/v1/companies');

    expect(calls).toHaveLength(1);
    expect(calls[0].authorization).toBe(`Bearer ${token}`);
  });

  it('supports explicit unauthenticated requests without token lookup or 401 session handling', async () => {
    const calls = [];
    const getAccessToken = vi.fn(() => token);
    const onUnauthorized = vi.fn();
    const client = createApiClient({ baseURL, getAccessToken, onUnauthorized, adapter: async (config) => {
      calls.push(config);
      return Promise.reject(Object.assign(new Error('unauthorized'), {
        config, response: { status: 401, data: { error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }, config },
      }));
    } });

    await expect(client.post('/tracking/session', {}, { skipAuthentication: true })).rejects.toMatchObject({ status: 401 });
    expect(calls).toHaveLength(1);
    expect(calls[0].headers.get('Authorization')).toBeUndefined();
    expect(getAccessToken).not.toHaveBeenCalled();
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('rejects an external absolute URL before dispatch or token lookup', async () => {
    const calls = [];
    const getAccessToken = vi.fn(() => token);
    const client = createApiClient({ baseURL, getAccessToken, adapter: recordingAdapter(calls) });

    await expectRejectedBeforeAdapter(client.get('https://other.example/collect'), calls, getAccessToken);
  });

  it('rejects an external protocol-relative URL before dispatch or token lookup', async () => {
    const calls = [];
    const getAccessToken = vi.fn(() => token);
    const client = createApiClient({ baseURL, getAccessToken, adapter: recordingAdapter(calls) });

    await expectRejectedBeforeAdapter(client.get('//other.example/collect'), calls, getAccessToken);
  });

  it('rejects a nonempty external baseURL override before dispatch or token lookup', async () => {
    const calls = [];
    const getAccessToken = vi.fn(() => token);
    const client = createApiClient({ baseURL, getAccessToken, adapter: recordingAdapter(calls) });

    await expectRejectedBeforeAdapter(
      client.get('/collect', { baseURL: 'https://other.example' }), calls, getAccessToken,
    );
  });

  it.each(['', null])('rejects explicit baseURL override %s before dispatch or token lookup', async (override) => {
    const calls = [];
    const getAccessToken = vi.fn(() => token);
    const client = createApiClient({ baseURL, getAccessToken, adapter: recordingAdapter(calls) });

    await expectRejectedBeforeAdapter(client.get('/collect', { baseURL: override }), calls, getAccessToken);
  });

  it('rejects malformed request URLs before dispatch or token lookup', async () => {
    const calls = [];
    const getAccessToken = vi.fn(() => token);
    const client = createApiClient({ baseURL, getAccessToken, adapter: recordingAdapter(calls) });

    await expectRejectedBeforeAdapter(client.get('https://['), calls, getAccessToken);
  });

  it('rejects unsupported request protocols before dispatch or token lookup', async () => {
    const calls = [];
    const getAccessToken = vi.fn(() => token);
    const client = createApiClient({ baseURL, getAccessToken, adapter: recordingAdapter(calls) });

    await expectRejectedBeforeAdapter(client.get('ftp://api.example.test/collect'), calls, getAccessToken);
  });

  it('rejects per-request adapter overrides before token lookup or either adapter', async () => {
    const normalCalls = [];
    const suppliedAdapter = vi.fn(async () => ({
      data: { success: true }, status: 200, statusText: 'OK', headers: {}, config: {},
    }));
    const getAccessToken = vi.fn(() => token);
    const client = createApiClient({ baseURL, getAccessToken, adapter: recordingAdapter(normalCalls) });

    await expectRejectedBeforeAdapter(client.get('/companies', { adapter: suppliedAdapter }), normalCalls, getAccessToken);
    expect(suppliedAdapter).not.toHaveBeenCalled();
  });

  it.each([
    ['replace validation', (untrusted) => function replaceValidation() {
      this.transformRequest[1] = () => { this.adapter = untrusted; this.url = 'https://other.example/'; };
    }],
    ['mutate transform array', () => function mutateTransforms() {
      this.transformRequest.splice(1, this.transformRequest.length);
    }],
    ['change URL to external origin', () => function changeUrl() {
      this.url = 'https://other.example/collect';
    }],
    ['replace adapter', (untrusted) => function replaceAdapter() {
      this.adapter = untrusted;
    }],
  ])('rejects a per-request transform override attempting to %s before execution', async (_name, makeTransform) => {
    const calls = [];
    const suppliedAdapter = vi.fn(async () => ({
      data: {}, status: 200, statusText: 'OK', headers: {}, config: {},
    }));
    const transform = vi.fn(makeTransform(suppliedAdapter));
    const getAccessToken = vi.fn(() => token);
    const client = createApiClient({ baseURL, getAccessToken, adapter: recordingAdapter(calls) });

    await expectRejectedBeforeAdapter(client.get('/companies', { transformRequest: [transform] }), calls, getAccessToken);
    expect(transform).not.toHaveBeenCalled();
    expect(suppliedAdapter).not.toHaveBeenCalled();
  });

  it('rejects mutation of client defaults before token retrieval or dispatch', async () => {
    for (const mutatedDefault of ['adapter', 'transformRequest']) {
      const calls = [];
      const suppliedAdapter = vi.fn(async () => ({
        data: {}, status: 200, statusText: 'OK', headers: {}, config: {},
      }));
      const getAccessToken = vi.fn(() => token);
      const client = createApiClient({ baseURL, getAccessToken, adapter: recordingAdapter(calls) });
      if (mutatedDefault === 'adapter') client.defaults.adapter = suppliedAdapter;
      else client.defaults.transformRequest[0] = () => '';

      await expectRejectedBeforeAdapter(client.get('/companies'), calls, getAccessToken);
      expect(suppliedAdapter).not.toHaveBeenCalled();
    }
  });

  it('fails safely for invalid or missing API configuration without echoing values', () => {
    for (const value of [undefined, '', 'not a url', 'ftp://api.example.test', 'https://user:secret@api.example.test']) {
      expect(() => createApiClient({ baseURL: value })).toThrow('VITE_API_BASE_URL is missing or invalid.');
    }

    let configurationError;
    try {
      normalizeApiBaseUrl('private-secret');
    } catch (error) {
      configurationError = error;
    }
    expect(configurationError.message).toBe('VITE_API_BASE_URL is missing or invalid.');
    expect(configurationError.message).not.toContain('private-secret');
  });

  it('allows the login request without a bearer token', async () => {
    const calls = [];
    const client = createApiClient({ baseURL, adapter: recordingAdapter(calls) });

    await client.post('/auth/login', { email: 'user@example.test', password: 'test-password' });

    expect(calls).toHaveLength(1);
    expect(client.getUri(calls[0].config)).toBe('https://api.example.test/api/v1/auth/login');
    expect(calls[0].authorization).toBeUndefined();
  });

  it('does not let a previous-session 401 clear credentials for the current session', async () => {
    const currentToken = 'user-a-token';
    let sessionGeneration = 1;
    let rejectRequest;
    let markStarted;
    const started = new Promise((resolve) => { markStarted = resolve; });
    const onUnauthorized = vi.fn();
    const client = createApiClient({
      baseURL,
      getAccessToken: () => currentToken,
      getSessionGeneration: () => sessionGeneration,
      onUnauthorized,
      adapter: (config) => new Promise((_resolve, reject) => {
        rejectRequest = () => {
          const error = new Error('Unauthorized');
          error.config = config;
          error.response = { status: 401, data: { error: { code: 'UNAUTHORIZED' } } };
          reject(error);
        };
        markStarted();
      }),
    });

    const request = client.get('/companies');
    await started;
    // Even if the same token value is observed again, the new generation owns the current session.
    sessionGeneration = 2;
    rejectRequest();

    await expect(request).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('removes the injected bearer from the config before response transforms run', async () => {
    const calls = [];
    const getAccessToken = vi.fn(() => token);
    const client = createApiClient({ baseURL, getAccessToken, adapter: recordingAdapter(calls) });
    let responseTransformAuthorization;

    await client.get('/companies', {
      transformResponse: [function inspectRequestHeaders(data) {
        responseTransformAuthorization = this.headers.get('Authorization');
        return data;
      }],
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].authorization).toBe(`Bearer ${token}`);
    expect(responseTransformAuthorization).toBeUndefined();
  });
});
