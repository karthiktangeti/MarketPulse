import axios from 'axios';
import { normalizeApiError } from '../utils/apiError.js';

export function normalizeApiBaseUrl(value) {
  if (typeof value !== 'string' || !value || value !== value.trim()) {
    throw new Error('VITE_API_BASE_URL is missing or invalid.');
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('VITE_API_BASE_URL is missing or invalid.');
  }

  if (!['http:', 'https:'].includes(parsed.protocol)
    || !parsed.hostname
    || parsed.username
    || parsed.password
    || parsed.search
    || parsed.hash) {
    throw new Error('VITE_API_BASE_URL is missing or invalid.');
  }

  return {
    baseURL: value.replace(/\/+$/, ''),
    origin: parsed.origin,
  };
}

function validateRequestDestination(config, client, apiBase, trustedAdapter) {
  try {
    if (config.adapter !== trustedAdapter) {
      throw new Error('Per-request adapters are not supported.');
    }
    if (config.baseURL === '' || config.baseURL === null) {
      throw new Error('Request base URL is invalid.');
    }

    const url = config.url;
    const baseURL = config.baseURL;
    const allowAbsoluteUrls = config.allowAbsoluteUrls;
    const effectiveUrl = client.getUri(config);
    if (config.adapter !== trustedAdapter
      || config.url !== url
      || config.baseURL !== baseURL
      || config.allowAbsoluteUrls !== allowAbsoluteUrls) {
      throw new Error('Request destination changed during URL resolution.');
    }
    const isAbsolute = /^[a-z][a-z\d+.-]*:/i.test(effectiveUrl);
    const isProtocolRelative = effectiveUrl.startsWith('//');
    if (!isAbsolute && !isProtocolRelative) {
      throw new Error('Request URL is not absolute.');
    }

    const resolvedUrl = new URL(effectiveUrl, apiBase.baseURL);
    if (!['http:', 'https:'].includes(resolvedUrl.protocol) || !resolvedUrl.hostname) {
      throw new Error('Request URL protocol is invalid.');
    }
    if (resolvedUrl.origin !== apiBase.origin) {
      throw new Error('Requests must target the configured API origin.');
    }
  } catch {
    throw new Error('Request URL is invalid or unsupported.');
  }
}

export function createApiClient({ baseURL, getAccessToken = () => null, getCsrfToken = () => null, getSessionGeneration = () => null, onUnauthorized = () => {}, adapter } = {}) {
  const apiBase = normalizeApiBaseUrl(baseURL);
  const client = axios.create({
    baseURL: apiBase.baseURL,
    headers: { 'Content-Type': 'application/json' },
    timeout: 10000,
    withCredentials: true,
    ...(adapter ? { adapter } : {}),
  });
  const underlyingAdapter = axios.getAdapter(client.defaults.adapter);
  const requestTokens = new WeakMap();
  const trustedTransforms = Array.isArray(client.defaults.transformRequest)
    ? [...client.defaults.transformRequest]
    : [client.defaults.transformRequest];
  const trustedAdapter = async (config) => {
    validateRequestDestination(config, client, apiBase, trustedAdapter);
    const previousAuthorization = config.headers.get('Authorization');
    const previousCsrf = config.headers.get('X-CSRF-Token');
    const skipAuthentication = config.skipAuthentication === true;
    delete config.skipAuthentication;
    const token = skipAuthentication ? null : getAccessToken();
    requestTokens.set(config, {
      token: token || null,
      sessionGeneration: skipAuthentication ? null : getSessionGeneration(),
      skipAuthentication,
    });
    const injectedAuthorization = token ? `Bearer ${token}` : undefined;
    const csrfToken = getCsrfToken();
    const injectedCsrf = csrfToken || undefined;
    if (skipAuthentication) config.headers.delete('Authorization');
    else if (injectedAuthorization) config.headers.set('Authorization', injectedAuthorization);
    if (injectedCsrf) config.headers.set('X-CSRF-Token', injectedCsrf);

    function restoreAuthorization(targetConfig) {
      const targetHeaders = targetConfig?.headers;
      if (injectedAuthorization && targetHeaders?.get('Authorization') === injectedAuthorization) {
        if (previousAuthorization === undefined) targetHeaders.delete('Authorization');
        else targetHeaders.set('Authorization', previousAuthorization);
      }
      if (injectedCsrf && targetHeaders?.get('X-CSRF-Token') === injectedCsrf) {
        if (previousCsrf === undefined) targetHeaders.delete('X-CSRF-Token');
        else targetHeaders.set('X-CSRF-Token', previousCsrf);
      }
    }

    try {
      const response = await underlyingAdapter(config);
      restoreAuthorization(response?.config);
      return response;
    } catch (error) {
      restoreAuthorization(error?.config);
      throw error;
    } finally {
      restoreAuthorization(config);
    }
  };
  client.defaults.adapter = trustedAdapter;

  client.interceptors.request.use((config) => {
    const requestedTransforms = Array.isArray(config.transformRequest)
      ? config.transformRequest
      : config.transformRequest ? [config.transformRequest] : [];
    if (requestedTransforms.length !== trustedTransforms.length
      || requestedTransforms.some((transform, index) => transform !== trustedTransforms[index])) {
      throw new Error('Per-request request transforms are not supported.');
    }

    // Axios getUri applies the same baseURL, absolute-URL and parameter rules
    // that Axios uses for dispatch. Do not treat a relative result as safe.
    validateRequestDestination(config, client, apiBase, trustedAdapter);

    // Axios flattens config and runs transforms before selecting the adapter.
    // Lock the dispatch target and transform pipeline before any transform;
    // the installed adapter wrapper performs the final validation afterward.
    const transforms = trustedTransforms.map((transform) => function validateTransformedRequest(data, headers, status) {
      const transformedData = transform.call(this, data, headers, status);
      validateRequestDestination(this, client, apiBase, trustedAdapter);
      return transformedData;
    });
    config.transformRequest = [function lockDispatchBoundary(data) {
      validateRequestDestination(this, client, apiBase, trustedAdapter);
      Object.defineProperties(this, {
        url: { value: this.url, writable: false, configurable: false },
        baseURL: { value: this.baseURL, writable: false, configurable: false },
        allowAbsoluteUrls: { value: this.allowAbsoluteUrls, writable: false, configurable: false },
        adapter: { value: trustedAdapter, writable: false, configurable: false },
        transformRequest: { value: this.transformRequest, writable: false, configurable: false },
      });
      Object.freeze(this.transformRequest);
      return data;
    }, ...transforms];
    return config;
  });

  client.interceptors.response.use(
    (response) => response,
    (error) => {
      const normalized = normalizeApiError(error);
      const failedConfig = error?.config || error?.response?.config;
      const requestSession = failedConfig && requestTokens.get(failedConfig);
      if (normalized.status === 401 && requestSession && !requestSession.skipAuthentication
        && requestSession.token === (getAccessToken() || null)
        && requestSession.sessionGeneration === getSessionGeneration()) {
        onUnauthorized();
      }
      return Promise.reject(normalized);
    },
  );

  return client;
}

let getAccessToken = () => null;
let getCsrfToken = () => null;
let getSessionGeneration = () => null;
let onUnauthorized = () => {};

export function configureApiClient(handlers = {}) {
  getAccessToken = handlers.getAccessToken || getAccessToken;
  getCsrfToken = handlers.getCsrfToken || getCsrfToken;
  getSessionGeneration = handlers.getSessionGeneration || getSessionGeneration;
  onUnauthorized = handlers.onUnauthorized || onUnauthorized;
}

export const apiClient = createApiClient({
  baseURL: import.meta.env.VITE_API_BASE_URL,
  getAccessToken: () => getAccessToken(),
  getCsrfToken: () => getCsrfToken(),
  getSessionGeneration: () => getSessionGeneration(),
  onUnauthorized: () => onUnauthorized(),
});
